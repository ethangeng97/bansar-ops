// BanSar OPS 登录后壳层（视觉草稿 v5c）
// 50px 白顶栏 + 左侧白底面板（看板 / 模块 / 待办）+ #F5F5F5 工作区。
// 门户、官网询盘和订单工作区共用。

import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase.js";
import { SOP_NODES } from "../lib/constants.js";
import { canAccessPage } from "../lib/permissions.js";
import { MODULES, rememberPortalNav } from "../lib/portal-nav.js";

const ICONS = {
  ship: <><path d="M2 20a2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1 2.4 2.4 0 0 1 2-1 2.4 2.4 0 0 1 2 1 2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1 2.4 2.4 0 0 1 2-1 2.4 2.4 0 0 1 2 1 2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1"/><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-9-4-9 4c0 2.9.94 5.34 2.81 7.76"/><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"/><path d="M12 10v4"/></>,
  plane: <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>,
  dollar: <><line x1="12" y1="2" x2="12" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
  database: <><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></>,
  gear: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></>,
  chevron: <polyline points="6 9 12 15 18 9"/>,
};

function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name] || null}
    </svg>
  );
}

function initials(name) {
  const text = String(name || "").trim();
  if (!text) return "";
  const parts = text.split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && /^[A-Za-z]/.test(parts[0]) && /^[A-Za-z]/.test(parts[1])) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return text.slice(0, 1).toUpperCase();
}

function NotifBell() {
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  const load = async () => {
    const { data } = await supabase
      .from("shipment_notifications")
      .select("id, shipment_id, kind, summary, created_at")
      .eq("is_resolved", false)
      .order("created_at", { ascending: false })
      .limit(50);
    const rows = data || [];
    const ids = [...new Set(rows.map(r => r.shipment_id).filter(Boolean))];
    let shpById = {};
    if (ids.length) {
      const { data: shp } = await supabase
        .from("shipments")
        .select("id, order_no, mbl_no")
        .in("id", ids);
      shpById = Object.fromEntries((shp || []).map(s => [s.id, s]));
    }
    setList(rows.map(r => ({ ...r, _shp: shpById[r.shipment_id] })));
  };
  useEffect(() => {
    let cancelled = false;
    const run = () => { if (!cancelled) load(); };
    const kick = setTimeout(run, 0);
    const t = setInterval(run, 60000);
    return () => { cancelled = true; clearTimeout(kick); clearInterval(t); };
  }, []);
  useEffect(() => {
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const resolve = async (id, e) => {
    e.stopPropagation();
    await supabase.from("shipment_notifications")
      .update({ is_resolved: true, resolved_at: new Date().toISOString() }).eq("id", id);
    setList(l => l.filter(n => n.id !== id));
  };
  const resolveAll = async () => {
    const ids = list.map(n => n.id);
    if (!ids.length) return;
    await supabase.from("shipment_notifications")
      .update({ is_resolved: true, resolved_at: new Date().toISOString() }).in("id", ids);
    setList([]);
  };

  const n = list.length;
  return (
    <span className="icon-btn" ref={ref} onClick={() => setOpen(o => !o)} title="船司 ETA/开船 异动通知">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/>
        <path d="M10 20a2 2 0 0 0 4 0"/>
      </svg>
      {n > 0 && <span className="dot"/>}
      {open && (
        <div onClick={e => e.stopPropagation()} style={{
          position: "absolute", top: "100%", right: 0, marginTop: 6, width: 340, maxHeight: 420,
          overflowY: "auto", background: "#fff", color: "#333", border: "1px solid #e5e5e5",
          borderRadius: 8, boxShadow: "0 4px 16px rgba(20,36,58,.12)", zIndex: 1000, textAlign: "left",
          cursor: "default",
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center",
                        padding: "8px 12px", borderBottom: "1px solid #eee", fontSize: 13, fontWeight: 600 }}>
            <span>船司轨迹异动（{n}）</span>
            {n > 0 && <span style={{ fontSize: 12, color: "#173284", cursor: "pointer", fontWeight: 400 }}
                            onClick={resolveAll}>全部已处理</span>}
          </div>
          {n === 0 && <div style={{ padding: "18px 12px", fontSize: 12, color: "#999", textAlign: "center" }}>暂无未处理异动</div>}
          {list.map(item => (
            <div key={item.id} onClick={() => { setOpen(false); window.location.assign(`#/sea_export?id=${encodeURIComponent(item.shipment_id)}`); }} style={{
              padding: "8px 12px", borderBottom: "1px solid #f5f5f5", fontSize: 12, cursor: "pointer" }}>
              <div style={{ color: "#333" }}>{item.summary}</div>
              {item._shp?.mbl_no && (
                <div style={{ color: "#888", fontSize: 11, marginTop: 2 }}>主单号 {item._shp.mbl_no}</div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
                <span style={{ color: "#999", fontSize: 11 }}>{new Date(item.created_at).toLocaleString()}</span>
                <span style={{ color: "#173284", fontSize: 11 }} onClick={(e) => resolve(item.id, e)}>已处理</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

export default function OpsShell({
  user,
  onLogout,
  tab = "模块",
  activeModule,
  onTab,
  onSelectModule,
  todoCounts,
  sopCollapsed,
  onToggleSop,
  onOpenSop,
  canLeave = () => true,
  children,
}) {
  const [collapsed, setCollapsed] = useState(true);
  const menuButton = useRef(null);
  const closeMenu = () => {
    setCollapsed(true);
    menuButton.current?.focus();
  };
  useEffect(() => {
    if (collapsed) return;
    const escape = e => { if (e.key === "Escape") closeMenu(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [collapsed]);
  const goToPortal = (nextTab, moduleKey) => {
    if (!canLeave()) return;
    rememberPortalNav(nextTab, moduleKey);
    window.location.assign("#/");
  };

  const role = user?.profile?.role || "operator";
  const userName = user?.profile?.name || user?.email?.split("@")[0] || "用户";

  return (
    <div className={"ops" + (collapsed ? " is-collapsed" : "")}>
      <header className="ops-top">
        <button
          type="button"
          className="toggle"
          title="收起 / 展开左侧面板"
          aria-expanded={!collapsed}
          aria-label="收起 / 展开左侧面板"
          ref={menuButton}
          aria-controls="ops-navigation"
          onClick={() => setCollapsed(v => !v)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 7h16M4 12h16M4 17h16"/>
          </svg>
        </button>
        <div className="brand">
          <img src="/assets/bansar-logo.png" alt="BanSar" width="768" height="253"/>
          <span className="sep"/>
          <span className="co">班萨（宁波）国际货运代理有限公司</span>
          <span className="ops-tag">OPS</span>
        </div>
        <div className="ri">
          <NotifBell/>
          <span className="mi account-user"><span className="avatar">{initials(userName)}</span>{userName}<span className="ar"/></span>
          <span className="mi account-org">BS（NB）GJ<span className="ar"/></span>
          {role === "admin"
            ? <a className="mi account-dept" href="#/user-admin" onClick={e => { if (!canLeave()) e.preventDefault(); }} title="用户角色管理">管理部</a>
            : <span className="mi account-dept">操作部<span className="ar"/></span>}
          {canAccessPage(user, "website_enquiries") && (
            <a className="mi" href="#/website-enquiries" onClick={e => { if (!canLeave()) e.preventDefault(); }}>官网询盘</a>
          )}
          <span className="grp"/>
          <span className="mi account-lang">简体中文<span className="ar"/></span>
          <button className="mi out" type="button" onClick={() => { if (canLeave()) onLogout(); }}>退出</button>
        </div>
      </header>

      <div className="ops-body">
        <aside className="ops-side" id="ops-navigation" aria-label="业务导航">
          <div className="tabs">
            {["看板", "模块", "待办"].map(t => (
              <button type="button" key={t} className={"tb2" + (tab === t ? " act" : "")} onClick={() => onTab ? onTab(t) : goToPortal(t)}>
                {t}
              </button>
            ))}
          </div>
          <div className="list">
            {tab === "看板" && canAccessPage(user, "orders") && (
              <a className="it" href="#/sea_export"><Icon name="ship"/>作业列表</a>
            )}
            {tab === "模块" && MODULES.map(m => (
              <button type="button" disabled={!m.active}
                key={m.key}
                className={"it" + (activeModule === m.key ? " act" : "") + (!m.active ? " off" : "")}
                onClick={() => { closeMenu(); if (onSelectModule) onSelectModule(m); else goToPortal("模块", m.key); }}
                title={!m.active ? "该模块开发中" : ""}
              >
                <Icon name={m.icon}/>
                {m.zh}
                {!m.active && <span className="soon">开发中</span>}
              </button>
            ))}

            {tab === "待办" && (
              <div className="todo-grp">
                <div className={"grp-h" + (sopCollapsed ? " collapsed" : "")} onClick={() => onToggleSop?.()}>
                  <Icon name="chevron"/>
                  SOP
                </div>
                {!sopCollapsed && SOP_NODES.map(n => {
                  const c = todoCounts?.[n.code] || { untouched: 0, inProgress: 0, total: 0 };
                  const tip = `进行中 ${c.inProgress}・未维护 ${c.untouched}`;
                  return (
                    <div key={n.code} className="todo-it" onClick={() => { closeMenu(); onOpenSop?.(n.code); }} title={tip}>
                      <span>{n.zh}</span>
                      <span className={"todo-cnt" + (c.total === 0 ? " zero" : "")}>
                        {c.inProgress > 0 && <b className="p">{c.inProgress}</b>}
                        {c.inProgress > 0 && c.untouched > 0 && <span className="plus">+</span>}
                        {c.untouched > 0 && <span className="u">{c.untouched}</span>}
                        {c.total === 0 && <span>0</span>}
                      </span>
                    </div>
                  );
                })}
                <div className="add-node" onClick={() => alert("自定义 SOP 节点功能开发中")}>
                  + 添加节点
                </div>
              </div>
            )}
          </div>
        </aside>
        {!collapsed && <button type="button" className="ops-side-backdrop" onClick={closeMenu} aria-label="收起导航" />}
        <main className="ops-main">{children}</main>
      </div>
    </div>
  );
}
