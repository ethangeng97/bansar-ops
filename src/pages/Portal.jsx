// ═══════════════════════════════════════════════════════════════
// Bansar OPS - 门户首页
// - v5c 壳层：白顶栏 + 左侧 看板/模块/待办 + 工作区
// - "模块" tab：流程图，点击节点进入相应页面
// - "待办" tab：SOP 节点列表 + 未完成数量（实时查 Supabase），点击 → 列表过滤页
// ═══════════════════════════════════════════════════════════════

import { useState, useEffect, useRef, Fragment } from "react";
import { supabase } from "../supabase.js";
import { SOP_NODES, isNodeDone } from "../lib/constants.js";
import { canAccessPage } from "../lib/permissions.js";
import { MODULES, consumePortalNav } from "../lib/portal-nav.js";
import OpsShell from "../components/OpsShell.jsx";

// 节点 href → 权限页面 key（用于按角色隐藏首页卡片；未列出的 href 默认可见）
const HREF_PAGE = {
  "#/charges": "charges", "#/bills": "billing", "#/statements": "billing",
  "#/import-statement": "billing", "#/settlements": "billing",
  "#/invoices": "invoices", "#/invoice-requests": "invoice_requests", "#/payments": "payments",
  "#/website-enquiries": "website_enquiries", "#/partners": "partners",
};

// ── 流程图（"模块" tab 用） ──
// 海运出口模块的流程图（4 阶段）
const STAGES_SEA = [
  { num: 1, name: "基础数据维护", active: false },
  { num: 2, name: "业务操作",     active: true  },
  { num: 3, name: "费用结算",     active: false },
  { num: 4, name: "统计报表",     active: false },
];

const NODES_SEA = {
  1: [
    { name: "客商录入维护", icon: "users",    href: "#/partners" },
    { name: "官网询盘",     icon: "filelist", href: "#/website-enquiries" },
    { name: "业务类型设置", icon: "tag",      href: null, todo: "开发中" },
    { name: "费用项维护",   icon: "circle",   href: "#/charge_types" },
    { name: "汇率设置",     icon: "refresh",  href: "#/exchange_rates" },
  ],
  2: [
    { name: "新建作业", icon: "fileplus", submenu: [
      { name: "整箱", desc: "FCL", href: "#/sea_export?action=new&type=FCL" },
      { name: "拼箱", desc: "LCL", href: "#/sea_export?action=new&type=LCL" },
      { name: "自拼柜", desc: "Console", href: "#/sea_export?action=new&type=Console" },
    ] },
    { name: "作业列表",     icon: "filelist", href: "#/sea_export" },
    { name: "现舱",         icon: "box",      href: "#/spot_export" },
    { name: "订舱确认",     icon: "check",    href: "#/sea_export" },
    { name: "装箱确认",     icon: "box",      href: "#/sea_export" },
    { name: "提单确认",     icon: "file",     href: "#/sea_export" },
  ],
  3: [
    { name: "费用录入",     icon: "dollar",   href: "#/charges" },
    { name: "账单管理",     icon: "fileline", href: "#/bills" },
    { name: "对账单管理",   icon: "filelist", href: "#/statements" },
    { name: "导入对账单",   icon: "filelist", href: "#/import-statement" },
    { name: "开票/收票",    icon: "ticket",   href: "#/invoices" },
    // 与财务模块菜单和页面标题保持一致（页面标题是"收付款记录"）
    { name: "收付款记录",   icon: "rotate",   href: "#/payments" },
  ],
  4: [
    { name: "业务综合查询", icon: "search",   href: null, todo: "开发中" },
    { name: "箱量统计",     icon: "bar",      href: null, todo: "开发中" },
    { name: "利润分析",     icon: "line",     href: "#/profit-analysis" },
    { name: "对账明细",     icon: "filelist", href: null, todo: "开发中" },
  ],
};

// 财务管理模块的流程图（2 阶段）
const STAGES_FINANCE = [
  { num: 1, name: "日常作业", active: true  },
  { num: 2, name: "结算核销", active: false },
];

const NODES_FINANCE = {
  1: [
    { name: "费用记录",     icon: "dollar",   href: "#/charges" },
    { name: "账单管理",     icon: "fileline", href: "#/bills" },
    { name: "对账单管理",   icon: "filelist", href: "#/statements" },
    { name: "导入对账单",   icon: "filelist", href: "#/import-statement" },
  ],
  2: [
    { name: "开票申请",     icon: "ticket",   href: "#/invoice-requests" },
    { name: "开票记录",     icon: "ticket",   href: "#/invoices" },
    { name: "收付款记录",   icon: "dollar",   href: "#/payments" },
    { name: "核销管理",     icon: "rotate",   href: "#/settlements" },
  ],
};

// 模块 → 流程图数据映射
const FLOW_BY_MODULE = {
  sea_export: { stages: STAGES_SEA,     nodes: NODES_SEA     },
  finance:    { stages: STAGES_FINANCE, nodes: NODES_FINANCE },
};

// ── Lucide-style SVG icons ──
const ICONS = {
  ship: <><path d="M2 20a2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1 2.4 2.4 0 0 1 2-1 2.4 2.4 0 0 1 2 1 2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1 2.4 2.4 0 0 1 2-1 2.4 2.4 0 0 1 2 1 2.4 2.4 0 0 0 2 1 2.4 2.4 0 0 0 2-1"/><path d="M19.38 20A11.6 11.6 0 0 0 21 14l-9-4-9 4c0 2.9.94 5.34 2.81 7.76"/><path d="M19 13V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6"/><path d="M12 10v4"/></>,
  plane: <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>,
  dollar: <><line x1="12" y1="2" x2="12" y2="22"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></>,
  users: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></>,
  database: <><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></>,
  gear: <><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></>,
  fileplus: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></>,
  check: <><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></>,
  box: <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>,
  filelist: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></>,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></>,
  fileline: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="13" x2="15" y2="13"/></>,
  ticket: <><polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/></>,
  rotate: <><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></>,
  search: <><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></>,
  bar: <><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></>,
  line: <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>,
  tag: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>,
  circle: <><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></>,
  refresh: <><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></>,
  chevron: <polyline points="6 9 12 15 18 9"/>,
};

function Icon({ name, ...rest }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...rest}>
      {ICONS[name] || null}
    </svg>
  );
}

// ═══════════════════════════════════════════════════════════════
// 主组件
// ═══════════════════════════════════════════════════════════════

export default function Portal({ user, onLogout }) {
  const [remembered] = useState(() => consumePortalNav());
  const [activeModule, setActiveModule] = useState(remembered?.mod || "sea_export");
  const [tab, setTab] = useState(remembered?.tab || "看板");
  const [todoCounts, setTodoCounts] = useState({});
  const [sopCollapsed, setSopCollapsed] = useState(false);

  // ── 加载待办数量（每次进入"待办" tab 时刷新） ──
  // status 字段为 NULL 视作"未维护"——历史订单常常完全没填过这些字段，
  // 旧版把 NULL 和"进行中"混算一起，导致 4 个节点全显示同样的总订单数，迷惑用户
  useEffect(() => {
    if (tab !== "待办") return;
    let cancelled = false;

    (async () => {
      const { data, error } = await supabase
        .from("shipments")
        .select("id, has_hbl, lifecycle, qc_status, space_status, hbl_status, mbl_status, finance_status");

      if (error || cancelled) return;

      const all = (data || []).filter(o => o.lifecycle !== "已关闭" && o.lifecycle !== "已完结");
      const counts = {};
      for (const node of SOP_NODES) {
        const pool = node.requiresHbl ? all.filter(o => o.has_hbl) : all;
        const untouched = pool.filter(o => !o[node.field]).length;
        const inProgress = pool.filter(o => o[node.field] && !isNodeDone(node, o[node.field])).length;
        counts[node.code] = { untouched, inProgress, total: untouched + inProgress };
      }
      setTodoCounts(counts);
    })();

    return () => { cancelled = true; };
  }, [tab]);

  // 子菜单浮层：当前展开节点（带 submenu 的节点点击时显示），及其按钮的位置
  const [submenuFor, setSubmenuFor] = useState(null);  // { stage, idx, rect }
  const submenuRef = useRef(null);

  const openNode = (node, stage, idx, ev) => {
    if (node.submenu) {
      // 切换浮层（点同一个再关闭）
      if (submenuFor && submenuFor.stage === stage && submenuFor.idx === idx) {
        setSubmenuFor(null);
      } else {
        const rect = ev.currentTarget.getBoundingClientRect();
        setSubmenuFor({ stage, idx, rect: { left: rect.left, top: rect.bottom + 4, width: rect.width } });
      }
      return;
    }
    if (!node.href) return;
    if (node.href.startsWith("#/sea_export")) window.location.assign(node.href);
    else window.open(node.href, "_blank");
  };

  // 点浮层外关闭
  useEffect(() => {
    if (!submenuFor) return;
    const onDocClick = (e) => {
      if (submenuRef.current && !submenuRef.current.contains(e.target)) {
        setSubmenuFor(null);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [submenuFor]);

  const openSopNode = (nodeCode) => {
    window.location.assign(`#/sea_export?sop=${nodeCode}`);
  };

  const modLabel = MODULES.find(m => m.key === activeModule)?.zh || "海运出口";
  const pageTitle = tab === "看板" ? "经营看板" : tab === "待办" ? "待办事项" : "操作导航";

  return (
    <OpsShell
      user={user}
      onLogout={onLogout}
      tab={tab}
      activeModule={tab === "模块" ? activeModule : null}
      onDashboard={() => { setSubmenuFor(null); setTab("看板"); }}
      onTab={(t) => { setSubmenuFor(null); setTab(t); }}
      onSelectModule={(m) => { setSubmenuFor(null); setActiveModule(m.key); }}
      todoCounts={todoCounts}
      sopCollapsed={sopCollapsed}
      onToggleSop={() => setSopCollapsed(c => !c)}
      onOpenSop={openSopNode}
    >
      <div className="page-head">
        <div>
          <div className="title-row">
            <h1>{pageTitle}</h1>
          </div>
          <div className="crumb">
            {tab === "看板"
              ? <>首页 / <b>本月概览</b></>
              : tab === "待办"
              ? <>SOP / <b>待处理订单</b></>
              : <>{modLabel} / <b>{activeModule === "finance" ? "财务流程" : "业务流程"}</b></>}
          </div>
        </div>
      </div>

      {tab === "看板" && <Dashboard />}

      {tab === "模块" && (() => {
        const flow = FLOW_BY_MODULE[activeModule];
        if (!flow) {
          const m = MODULES.find(x => x.key === activeModule);
          return (
            <div className="ops-empty">
              <h3>{m?.zh || activeModule}</h3>
              <p>{m?.active
                ? <>该模块入口在左侧菜单，<a className="ops-link" href={m.href} target="_blank" rel="noreferrer">点此打开</a>。</>
                : "该模块开发中。"
              }</p>
            </div>
          );
        }
        const { stages: STAGES, nodes: NODES } = flow;
        const wide = STAGES.length !== 2;
        return (
          <section className={wide ? "sec" : "sec fit"}>
            <div className="flow">
              <div className={"stages n-" + STAGES.length}>
                {STAGES.map((s, i) => (
                  <Fragment key={s.num}>
                    <div className={"stg" + (s.active ? " act" : "")}>
                      <span className="num">{s.num}</span>
                      <span>{s.name}</span>
                    </div>
                    {i < STAGES.length - 1 && <div className="arr">→</div>}
                  </Fragment>
                ))}
              </div>

              <div className={"cols n-" + STAGES.length}>
                {STAGES.map((s, i) => (
                  <Fragment key={s.num}>
                    <div className="col">
                      {NODES[s.num].filter(n => !n.href || !HREF_PAGE[n.href] || canAccessPage(user, HREF_PAGE[n.href])).map((n, ni) => {
                        const clickable = !!n.href || !!n.submenu;
                        const isOpen = submenuFor && submenuFor.stage === s.num && submenuFor.idx === ni;
                        return (
                          <button
                            key={ni}
                            type="button"
                            className={"node" + (!clickable ? " dim" : "")}
                            onClick={(ev) => openNode(n, s.num, ni, ev)}
                            disabled={!clickable}
                            title={!clickable ? (n.todo || "暂未开放") : undefined}
                            style={isOpen ? { background: "#F0F6FB", borderColor: "#173284" } : undefined}
                          >
                            <Icon name={n.icon} />
                            {n.name}
                            {n.submenu && <span className="cv">▾</span>}
                            {!clickable && <span className="soon">{n.todo || "开发中"}</span>}
                          </button>
                        );
                      })}
                    </div>
                    {i < STAGES.length - 1 && <div className="colarr">→</div>}
                  </Fragment>
                ))}
              </div>
            </div>
          </section>
        );
      })()}

      {tab === "待办" && (
        <section className="sec">
          <div className="todo-doc">
            <h3>SOP 节点待办</h3>
            <p>左侧 SOP 列表显示每个节点下"未完成的订单数量"。点击任一节点（如 <b className="k">验货</b>），即可在海运出口列表查看该节点未完成的订单。</p>
            <p className="sub">
              · 数字格式：<b className="a">进行中</b> + <span className="u">未维护</span>。
              "进行中"表示状态字段已设但还没到完成态，"未维护"表示该字段从未被填写（多为历史单）。
            </p>
            <p className="sub">· HB 提单节点只统计已勾选「签 HBL」的订单。</p>
            <p className="sub">· 已完结、已关闭的订单不计入待办。</p>
            <p className="foot">配置入口（添加/编辑 SOP 节点）：开发中。</p>
          </div>
        </section>
      )}

      {submenuFor && (() => {
        const flow = FLOW_BY_MODULE[activeModule];
        if (!flow) return null;
        const node = flow.nodes[submenuFor.stage]?.[submenuFor.idx];
        if (!node?.submenu) return null;
        return (
          <div
            ref={submenuRef}
            style={{
              position: "fixed",
              left: submenuFor.rect.left,
              top: submenuFor.rect.top,
              minWidth: Math.max(submenuFor.rect.width, 200),
              background: "#fff",
              border: "1px solid #E5E5E5",
              borderRadius: 8,
              boxShadow: "0 4px 16px rgba(20,36,58,.12)",
              zIndex: 1000,
              padding: 4,
            }}
          >
            {node.submenu.map((sub, si) => (
              <div
                key={si}
                onClick={() => {
                  setSubmenuFor(null);
                  if (sub.href) window.location.assign(sub.href);
                }}
                style={{
                  padding: "8px 12px",
                  cursor: "pointer",
                  borderRadius: 6,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 13,
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "#F0F6FB"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}
              >
                <span style={{ color: "#14243A" }}>{sub.name}</span>
                {sub.desc && <span style={{ color: "#8A919C", fontSize: 11, marginLeft: 12 }}>{sub.desc}</span>}
              </div>
            ))}
          </div>
        );
      })()}
    </OpsShell>
  );
}

// ═══════════════════════════════════════════════════════════════
// Dashboard — 经营看板（"看板" tab 内容）
// 数据：本月新单 / 在执行 / 本月新账单 / 未销账金额 + 近期 10 单 + SOP 未完成
// ═══════════════════════════════════════════════════════════════

function Dashboard() {
  const [stats, setStats] = useState({
    monthOrders: 0, openOrders: 0,
    monthBills: 0, unsettledCny: 0,
    sopUntouched: {}, recent: [],
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      // 统计走 RPC：1 次 SQL 聚合返回所有指标（之前要拉全表到前端算）
      const [statsRes, recentRes] = await Promise.all([
        supabase.rpc("portal_stats"),
        supabase.from("shipments")
          .select("id, order_no, customer, pol, pod, etd, lifecycle, created_at")
          .order("created_at", { ascending: false }).limit(10),
      ]);
      const s = statsRes.data || {};
      setStats({
        monthOrders: s.month_orders || 0,
        openOrders:  s.open_orders  || 0,
        monthBills:  s.month_bills  || 0,
        unsettledCny: s.unsettled_cny || 0,
        sopUntouched: s.sop_untouched || {},
        recent: recentRes.data || [],
      });
      setLoading(false);
    })();
  }, []);

  if (loading) return <div className="ops-loading">加载中...</div>;

  return (
    <>
      <div className="kpis">
        <Card label="本月新单" value={stats.monthOrders} unit="票" href="#/sea_export" />
        <Card label="在执行订单" value={stats.openOrders} unit="票" href="#/sea_export" />
        <Card label="本月新账单" value={stats.monthBills} unit="张" href="#/bills" />
        <Card label="未销账金额" value={`¥${stats.unsettledCny.toLocaleString()}`} href="#/charges" />
      </div>

      <section className="sec">
        <div className="sec-h"><span className="t">SOP 待处理</span></div>
        <div className="sop5">
          {SOP_NODES.map(n => {
            const cnt = stats.sopUntouched[n.code] || 0;
            return (
              <a key={n.code} className={"sop-tile" + (cnt > 0 ? "" : " zero")} href={`#/sea_export?sop=${n.code}`}>
                <div className="l">{n.zh}</div>
                <div className="n">{cnt}</div>
              </a>
            );
          })}
        </div>
      </section>

      <section className="sec">
        <div className="sec-h">
          <span className="t">近期订单</span>
          <a className="more" href="#/sea_export">查看全部 →</a>
        </div>
        {stats.recent.length === 0 ? (
          <div className="ops-loading">暂无</div>
        ) : (
          <div className="recent-table">
          <table className="tbl">
            <thead>
              <tr>
                <th>订单号</th>
                <th>委托方</th>
                <th>POL → POD</th>
                <th>ETD</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {stats.recent.map(r => (
                <tr key={r.id}>
                  <td className="mono"><a className="ops-order-link" href={`#/sea_export?id=${encodeURIComponent(r.id)}`}>{r.order_no || "查看作业"}</a></td>
                  <td>{r.customer || "—"}</td>
                  <td className="route">{r.pol || "—"}<span className="a">→</span>{r.pod || "—"}</td>
                  <td className="mono">{r.etd ? String(r.etd).slice(0, 10) : "—"}</td>
                  <td><span className="st">{r.lifecycle || "—"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>
    </>
  );
}

function Card({ label, value, unit, href }) {
  return (
    <a className="kpi" href={href}>
      <div className="l">{label}</div>
      <div className="v">
        {value}
        {unit && <small>{unit}</small>}
      </div>
    </a>
  );
}
