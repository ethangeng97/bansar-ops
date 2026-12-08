// 官网询盘：内部列表、详情、状态及备注；公开提交由官网 Worker 负责。
import { useEffect, useState } from "react";
import { supabase } from "../supabase.js";
import { ModalShell } from "../components/tms.jsx";
import "./WebsiteEnquiriesList.css";

const PAGE_SIZE = 50;
const STATUS = { new: "新询盘", read: "已读", archived: "已归档" };
const PURPOSE = { shipment: "货运询价", intro: "业务介绍" };
const TABS = [["all", "全部"], ...Object.entries(STATUS)];
const SEARCH_FIELDS = [
  "email", "origin", "destination", "ready", "equipment", "details", "page",
  "country", "utm_source", "utm_medium", "utm_campaign", "notes",
  "referrer", "traffic_source",
];
const EMPTY_FILTERS = { keyword: "", purpose: "" };
// 与 Worker 写入的 traffic_source 对齐。未知的 ai:/search: 前缀仍按类别展示。
const TRAFFIC_SOURCES = {
  "ai:chatgpt": ["AI · ChatGPT", "ai"],
  "ai:perplexity": ["AI · Perplexity", "ai"],
  "ai:gemini": ["AI · Gemini", "ai"],
  "ai:copilot": ["AI · Copilot", "ai"],
  "ai:claude": ["AI · Claude", "ai"],
  "ai:other": ["AI · 其他", "ai"],
  "search:google": ["搜索 · Google", "search"],
  "search:bing": ["搜索 · Bing", "search"],
  "direct": ["直接访问", "direct"],
  "other": ["其他", "other"],
};

function trafficSourceView(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return { label: "未知", kind: "other", raw: "" };
  const known = TRAFFIC_SOURCES[raw];
  if (known) return { label: known[0], kind: known[1], raw };
  if (raw.startsWith("ai:")) {
    const name = raw.slice(3).replace(/[-_]+/g, " ").trim();
    return { label: name ? `AI · ${name}` : "AI · 其他", kind: "ai", raw };
  }
  if (raw.startsWith("search:")) {
    const name = raw.slice(7).replace(/[-_]+/g, " ").trim();
    return { label: name ? `搜索 · ${name}` : "搜索 · 其他", kind: "search", raw };
  }
  return { label: "其他", kind: "other", raw };
}

// PostgREST 的 OR 值使用双引号包裹，避免逗号/括号被当成过滤语法。
// 与 PostgREST 一致，% / _ / * 可用于通配搜索。
function keywordFilter(keyword) {
  const escaped = keyword.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return SEARCH_FIELDS.map(field => `${field}.ilike."%${escaped}%"`).join(",");
}

function dateTime(value) {
  return value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";
}

function StatusBadge({ status }) {
  return <span className={`we-status we-status-${status}`}>{STATUS[status] || status}</span>;
}

function SourceBadge({ source }) {
  const view = trafficSourceView(source);
  return (
    <span className={`we-source we-source-${view.kind}`} title={view.raw || undefined}>
      {view.label}
    </span>
  );
}

export default function WebsiteEnquiriesList({ onBack }) {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [query, setQuery] = useState({ ...EMPTY_FILTERS, status: "all", page: 0 });
  const [refresh, setRefresh] = useState(0);
  const [rows, setRows] = useState([]);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      let request = supabase.from("website_enquiries").select("*")
        // id 为同一时间提交的记录提供稳定顺序；每次最多读取一页加一条。
        // 自定义客户端将参数原样拼接为 order=created_at.desc,id.desc。
        .order("created_at.desc,id", { ascending: false })
        .range(query.page * PAGE_SIZE, (query.page + 1) * PAGE_SIZE);
      if (query.status !== "all") request = request.eq("status", query.status);
      if (query.purpose) request = request.eq("purpose", query.purpose);
      if (query.aiOnly) request = request.like("traffic_source", "ai:%");
      // The custom client's .or() appends raw URL text; encode the expression so
      // email '+' and content containing '&' or '#' remain part of the search.
      if (query.keyword) request = request.or(encodeURIComponent(keywordFilter(query.keyword)));
      const { data, error: loadError } = await request;
      if (cancelled) return;
      if (loadError) {
        setError(`加载失败：${loadError.message}`);
        setRows([]);
        setHasNext(false);
      } else {
        const list = data || [];
        // 当前页最后一条被移到其它状态后，回到前一页。
        if (!list.length && query.page > 0) {
          setQuery(q => ({ ...q, page: q.page - 1 }));
          return;
        }
        setError("");
        setRows(list.slice(0, PAGE_SIZE));
        setHasNext(list.length > PAGE_SIZE);
      }
      setLoading(false);
    };
    load();
    return () => { cancelled = true; };
  }, [query, refresh]);

  const changeQuery = (patch) => {
    setLoading(true);
    setError("");
    setQuery(q => ({ ...q, ...patch }));
  };
  const reload = () => {
    setLoading(true);
    setError("");
    setRefresh(n => n + 1);
  };

  return (
    <main className="website-enquiries">
      <div className="we-card">
        <header className="we-header">
          <div className="we-actions">
            {onBack && <button onClick={onBack}>← 返回</button>}
            <h1>官网询盘</h1>
          </div>
          <button onClick={reload} disabled={loading}>刷新</button>
        </header>

        <div className="we-tabs" role="tablist" aria-label="询盘状态">
          {TABS.map(([key, label]) => (
            <button key={key} role="tab" aria-selected={query.status === key}
              className={query.status === key ? "active" : ""}
              onClick={() => changeQuery({ status: key, page: 0 })}>{label}</button>
          ))}
        </div>

        <form className="we-filters" onSubmit={e => {
          e.preventDefault();
          changeQuery({ ...filters, keyword: filters.keyword.trim(), page: 0 });
        }}>
          <input aria-label="搜索询盘" placeholder="邮箱 / 起运地 / 目的地 / 内容 / 来源"
            value={filters.keyword} onChange={e => setFilters(f => ({ ...f, keyword: e.target.value }))} />
          <select aria-label="询盘类型" value={filters.purpose}
            onChange={e => setFilters(f => ({ ...f, purpose: e.target.value }))}>
            <option value="">全部类型</option>
            {Object.entries(PURPOSE).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <label className="we-check">
            <input type="checkbox" checked={!!query.aiOnly}
              onChange={e => changeQuery({ aiOnly: e.target.checked, page: 0 })} />
            仅 AI
          </label>
          <button type="submit">查询</button>
          <button type="button" onClick={() => {
            setFilters(EMPTY_FILTERS);
            changeQuery({ ...EMPTY_FILTERS, aiOnly: false, page: 0 });
          }}>重置</button>
        </form>

        {error && <div role="alert" className="we-error">{error}</div>}
        <div className="we-table-wrap" aria-busy={loading}>
          <table className="we-table">
            <thead>
              <tr>
                <th>提交时间</th><th>类型</th><th>邮箱</th><th>起运地 → 目的地</th>
                <th>备货时间 / 箱型</th><th>内容摘要</th><th>来源 / 页面 / 国家</th><th>状态</th><th>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? <tr><td colSpan={9} className="we-empty">加载中…</td></tr>
                : error ? <tr><td colSpan={9} className="we-empty">未能加载询盘，请重试。</td></tr>
                : !rows.length ? <tr><td colSpan={9} className="we-empty">暂无符合条件的询盘</td></tr>
                : rows.map(row => (
                  <tr key={row.id} onClick={() => setSelected(row)}>
                    <td className="we-nowrap">{dateTime(row.created_at)}</td>
                    <td className="we-nowrap">{PURPOSE[row.purpose] || row.purpose}</td>
                    <td className="we-email">{row.email}</td>
                    <td>{row.origin || "—"} → {row.destination || "—"}</td>
                    <td>{row.ready || "—"}<br />{row.equipment || "—"}</td>
                    <td><div className="we-preview" title={row.details || ""}>{row.details || "—"}</div></td>
                    <td>
                      <SourceBadge source={row.traffic_source} />
                      <div className="we-preview" title={row.page || ""}>{row.page || "—"}</div>
                      {row.country || "—"}
                    </td>
                    <td><StatusBadge status={row.status} /></td>
                    <td><button onClick={e => { e.stopPropagation(); setSelected(row); }}>查看详情</button></td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <footer className="we-pagination">
          <span>第 {query.page + 1} 页 · 每页 {PAGE_SIZE} 条{!loading && !error ? ` · 本页 ${rows.length} 条` : ""}</span>
          <button disabled={loading || query.page === 0} onClick={() => changeQuery({ page: query.page - 1 })}>上一页</button>
          <button disabled={loading || !hasNext} onClick={() => changeQuery({ page: query.page + 1 })}>下一页</button>
        </footer>
      </div>
      {selected && <EnquiryDetail key={selected.id} row={selected} onClose={() => setSelected(null)}
        onSaved={() => { setSelected(null); reload(); }} />}
    </main>
  );
}

function EnquiryDetail({ row, onClose, onSaved }) {
  const [status, setStatus] = useState(row.status);
  const [notes, setNotes] = useState(row.notes || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setSaving(true);
    setError("");
    const { data, error: saveError } = await supabase.from("website_enquiries")
      .update({ status, notes: notes || null }).eq("id", row.id).select("*").single();
    if (saveError || !data) {
      setError(saveError ? `保存失败：${saveError.message}` : "保存失败：记录已不存在或当前账号无更新权限。");
      setSaving(false);
      return;
    }
    onSaved();
  };
  const source = trafficSourceView(row.traffic_source);
  const fields = [
    ["询盘编号", row.id], ["提交时间", dateTime(row.created_at)],
    ["类型", PURPOSE[row.purpose] || row.purpose], ["邮箱", row.email],
    ["起运地", row.origin], ["目的地", row.destination],
    ["备货时间", row.ready], ["箱型 / 设备", row.equipment],
    ["国家", row.country], ["更新时间", dateTime(row.updated_at)],
  ];
  const utmFields = [
    ["UTM Source", row.utm_source],
    ["UTM Medium", row.utm_medium],
    ["UTM Campaign", row.utm_campaign],
  ].filter(([, value]) => value);

  return (
    <ModalShell title="官网询盘详情" width={820} onClose={saving ? undefined : onClose}
      actions={<div className="website-enquiries we-actions">
        <button disabled={saving} onClick={onClose}>关闭</button>
        <button className="we-primary" disabled={saving} onClick={save}>{saving ? "保存中…" : "保存状态和备注"}</button>
      </div>}>
      <section className="website-enquiries we-detail" role="dialog" aria-modal="true" aria-label="官网询盘详情">
        <dl className="we-fields">
          {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}
        </dl>
        <h2>来源</h2>
        <dl className="we-fields">
          <div><dt>提交页面</dt><dd>{row.page || "—"}</dd></div>
          <div>
            <dt>流量来源</dt>
            <dd>
              <SourceBadge source={row.traffic_source} />
              {source.raw ? <div className="we-code">{source.raw}</div> : null}
            </dd>
          </div>
          <div className="we-span"><dt>原始 Referrer</dt><dd>{row.referrer || "—"}</dd></div>
          {utmFields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <h2>询盘内容</h2>
        <div className="we-content">{row.details || "—"}</div>
        <label className="we-label">状态
          <select value={status} disabled={saving} onChange={e => setStatus(e.target.value)}>
            {Object.entries(STATUS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="we-label">内部备注
          <textarea rows={5} value={notes} disabled={saving} onChange={e => setNotes(e.target.value)} placeholder="记录跟进情况" />
        </label>
        {error && <div role="alert" className="we-error">{error}</div>}
      </section>
    </ModalShell>
  );
}
