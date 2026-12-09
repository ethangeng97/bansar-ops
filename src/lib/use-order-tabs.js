import { useCallback, useEffect, useState } from "react";

export const ORDER_LIST = "#/sea_export";

export function orderHref(id) {
  return ORDER_LIST + "?id=" + encodeURIComponent(id);
}

function readRoute() {
  const hash = window.location.hash;
  const params = new URLSearchParams(hash.split("?")[1]);
  const id = params.get("id");
  const creating = params.get("action") === "new";
  const type = params.get("type");
  let tab = null;
  if (id) {
    tab = { key: "order:" + id, id, href: orderHref(id) };
  } else if (creating && type) {
    const createMode = ["FCL", "LCL", "Console"].includes(type) ? type : "FCL";
    tab = { key: "draft:" + createMode + ":" + (params.get("draft") || ""), createMode, href: hash };
  }
  return { tab, sop: params.get("sop"), pickType: creating && !type };
}

function visit(state, { tab, sop, pickType }) {
  let tabs = state.tabs;
  if (tab && !tabs.some(item => item.key === tab.key)) {
    const sequence = tab.createMode
      ? 1 + Math.max(0, ...tabs.filter(item => item.createMode === tab.createMode).map(item => item.sequence))
      : 0;
    tabs = [...tabs, { ...tab, sequence }];
  }
  return { tabs, active: tab?.key || null, sop: tab ? state.sop : sop, pickType };
}

export function useOrderTabs() {
  const [state, setState] = useState(() => visit({ tabs: [], sop: null }, readRoute()));
  useEffect(() => {
    const onHashChange = () => {
      if (window.location.hash.split("?")[0] !== ORDER_LIST) return;
      const route = readRoute();
      setState(prev => visit(prev, route));
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const listHref = state.sop ? ORDER_LIST + "?sop=" + encodeURIComponent(state.sop) : ORDER_LIST;

  const updateOrder = useCallback((row, full = false) => {
    if (!row?.id) return;
    setState(prev => ({
      ...prev,
      tabs: prev.tabs.map(tab => tab.id === row.id && (full || tab.order)
        ? { ...tab, order: { ...tab.order, ...row } } : tab),
    }));
  }, []);

  function close(tab) {
    if (readRoute().tab?.key === tab.key) {
      const index = state.tabs.findIndex(item => item.key === tab.key);
      const next = state.tabs[index + 1] || state.tabs[index - 1];
      window.location.replace(next?.href || listHref);
    }
    const route = readRoute();
    setState(prev => visit({ ...prev, tabs: prev.tabs.filter(item => item.key !== tab.key) }, route));
  }

  function created(draftKey, id, order) {
    const saved = { key: "order:" + id, id, href: orderHref(id), order };
    if (readRoute().tab?.key === draftKey) window.location.replace(saved.href);
    const route = readRoute();
    setState(prev => {
      const tabs = prev.tabs.filter(tab => tab.key !== saved.key)
        .map(tab => tab.key === draftKey ? saved : tab);
      return visit({ ...prev, tabs }, route);
    });
  }

  return { ...state, listHref, updateOrder, close, created };
}
