import { useEffect, useState } from "react";
import { State, Files, DocumentState } from "../components/review/Shared.jsx";
import PasswordForm from "../components/account/PasswordForm.jsx";
import { progress, task, changeReview, day, docNames, routeText, timeText, useBoard, voyageText } from "../lib/reviews.js";

function Review({row, doc, en, after}) {
  const [checked,setChecked] = useState(false);
  const [editing,setEditing] = useState(false);
  const [text,setText] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const title = docNames[doc.kind][en ? 1 : 0]+" V"+doc.number;
  async function submit() {
    if (busy || (editing ? !text.trim() : !checked)) return;
    setBusy(true);
    try {
      await changeReview(row,"decide",{version:doc.id,decision:editing ? "changes" : "approved",feedback:editing ? text.trim() : null});
      await after(editing);
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <section className="rv-review">
    <div className="rv-between"><strong>{title}</strong>
      {doc.due && <span className="rv-due">{en ? "Review by " : "核对截止 "}{timeText(doc.due,en)} (UTC+8)</span>}
    </div>
    <Files doc={doc} en={en}/>
    <p>{en ? "Download and check all files before confirming this version." : "请下载并核对上方全部文件，再确认本版本。"}</p>
    {editing ? <textarea aria-label={en ? "Changes" : "修改意见"} placeholder={en ? "Describe the changes needed" : "请填写要修改的内容"} maxLength={1500} value={text} onChange={e=>setText(e.target.value)}/>
      : <label className="rv-check"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/>
        {en ? "I have reviewed "+title+" and confirm it is correct." : "我已核对"+title+"，确认内容无误。"}</label>}
    {error && <p role="alert">{en ? "Could not confirm. Refresh to check the current version and your access." : "未能提交，请刷新核实版本及账号权限。"}</p>}
    <div className="rv-actions">
      <button disabled={busy} onClick={()=>setEditing(!editing)}>{editing ? (en ? "Cancel" : "取消") : (en ? "Request changes" : "要求修改")}</button>
      <button className="rv-primary" disabled={busy || (editing ? !text.trim() : !checked)} onClick={submit}>
        {editing ? (en ? "Send changes" : "提交修改意见") : (en ? "Approve draft" : "确认本版本")}
      </button>
    </div>
  </section>;
}

function History({row,en}) {
  return row.docs.filter(d=>d.decided).map(d=><div className="rv-review" key={d.id}>
    <div className="rv-between"><b>{docNames[d.kind][en ? 1 : 0]} V{d.number} {!d.current && (en ? " · Superseded" : " · 历史版本")}</b>
      <DocumentState doc={d} kind={d.kind} en={en}/></div>
    <p>{d.by} · {timeText(d.decided,en)} {d.feedback}</p>
    <Files doc={d} en={en}/>
  </div>);
}

function Detail({r, en, agent, history, after}) {
  const p = progress(r);
  const pending = task(r);
  return <div className="rv-detail">
    <div className="rv-between"><strong>{r.po} · {r.order} {r.supplier}</strong>
      <span>{routeText(r)} · {voyageText(r)}</span>
    </div>
    {history ? <History row={r} en={en}/> : <>
      {en && <div className="rv-columns">
        {!agent && <section>
          <b>Document checklist</b>
          {r.kinds.map((k,i) => {
            const d = r.checklist[i];
            return <div className="rv-line" key={k}>
              <span>{docNames[k][1]} {d && "V"+d.number}</span>
              <DocumentState doc={d} kind={k} en own={!!d?.id && !r.locked}/>
            </div>;
          })}
          {r.hbl && <p>HBL no. {r.hbl}</p>}
          {r.root.part !== r.part && task(r.root) && <p>Review the shared HBL under Pending.</p>}
        </section>}
        <section>
          <b>Shipment updates</b>
          <div className="rv-line">Container loading <State en value={r.loaded ? ["","Loaded · "+day(r.loaded),"ok"] : ["","Pending","wait"]}/></div>
          <div className="rv-line">Departure <span>{r.atd ? "Departed · "+day(r.atd) : "ETD "+day(r.etd)}</span></div>
          {!agent && <div className="rv-line">B/L release <State value={p.bl} en/></div>}
          <div className="rv-line">Arrival <span>{r.arrived ? "Arrived · "+day(r.arrived) : "ETA "+day(r.eta)}</span></div>
        </section>
      </div>}
      {pending && <Review key={pending.id} row={r} doc={pending} en={en} after={after}/>}
      {!pending && !en && <History row={r} en={en}/>}
      {r.locked && <p>{en ? "This order is closed for review." : "此票已完结或关闭，暂不可确认。"}</p>}
    </>}
  </div>;
}

function Cells({r, en, agent, history}) {
  const p = progress(r), pending=task(r);
  const latest = history ? r.docs.find(d=>d.decided) : r.docs.find(d=>d.current && d.kind==="customs");
  const count = r.count+" of "+r.kinds.length;
  return <>
    <td><b>{r.po}</b><small>{en ? r.supplier || r.order : r.order}</small></td>
    {en && !agent && <>
      <td data-title="QC"><State value={p.qc} en/></td>
      <td data-title="Documents"><State value={r.complete ? ["",count,"ok"] : r.checklist.some(d=>d?.state==="changes") ? ["",count+" · Revise","bad"] : ["",count,pending?"info":"wait"]} en/></td>
      <td data-title="Supplier FOB fees"><State value={p.fee} en/></td>
    </>}
    {(!en || agent) && <td>{routeText(r)}<small>{voyageText(r)}</small></td>}
    {en ? <>
      <td data-title="Booking"><State value={p.booking} en/></td><td data-title="Space release"><State value={p.space} en/></td>
      <td data-title={r.atd?"ATD":"ETD"}>{day(r.atd || r.etd)}<small>{r.atd && "Departed"}</small></td>
    </> : <>
      <td>报关单草单 {latest && "V"+latest.number}</td>
      <td>{r.locked && !history ? "已关闭" : latest ? <DocumentState doc={latest} kind="customs" own/> : "待上传"}
        {pending?.due && !history && <small>截止 {timeText(pending.due,false)}</small>}</td>
    </>}
  </>;
}

const readLink = () => window.location.hash.match(/^#\/review\/([^/?]+)/)?.[1] || "";
export default function ExternalOrders({user,onLogout,expired}) {
  const {profile} = user;
  const en = profile.role !== "supplier", agent = profile.role === "overseas_agent";
  const tx = (zh,eng) => en ? eng : zh;
  const [link,setLink] = useState(readLink);
  const [tab,setTab] = useState(en ? "all" : "pending");
  const [open,setOpen] = useState(null);
  const [password,setPassword] = useState(false);
  const [msg,setMsg] = useState("");
  const [filter,setFilter] = useState("");
  const {board,failed,refresh}=useBoard();
  useEffect(()=>{
    const sync=()=> { setLink(readLink()); setFilter(""); setOpen(null); setMsg(""); };
    window.addEventListener("hashchange",sync);
    return ()=>window.removeEventListener("hashchange",sync);
  },[]);
  const rows=board?.rows || [];
  const target=link && rows.find(r=>r.docs.some(d=>d.id===link && d.current));
  const active=target ? (task(target) ? "pending" : "history") : tab;
  const pending=rows.filter(task);
  const history=active==="history";
  const tabs={all:tx("我的订单","My orders"),pending:tx("待我确认","Pending")+" ("+pending.length+")",history:tx("核对记录","Review history")};
  const list=(link ? (target ? [target] : []) : active==="pending" ? pending : history ? rows.filter(r=>r.docs.some(d=>d.decided)) : rows)
    .filter(r=>[r.po,r.order,r.supplier,r.hbl].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  const selected=target?.part || (open ?? list[0]?.part);
  const name=profile.display_name || profile.full_name || user.email;
  function navigate(key,part=null) {
    if (link) window.history.replaceState(null,"",window.location.pathname+window.location.search);
    setLink(""); setMsg(""); setOpen(part); setTab(key); setFilter("");
  }
  async function after(changes) {
    navigate("history",selected);
    setMsg(changes ? tx("修改意见已提交。","Changes requested.") : tx("本版本已确认。","Draft approved."));
    await refresh();
  }
  const titles = en ? agent ? ["Order","Route / Vessel","Booking","Space release","ETD / ATD"]
    : ["PO / Supplier","QC","Documents","Supplier FOB fees","Booking","Space release","ETD / ATD"]
    : ["订单号 / 业务编号","航线 / 船名航次","单证","核对状态"];
  return <main className={"rv rv-external "+(en&&!agent?"rv-buyer":"rv-simple")} lang={en?"en":"zh-CN"}>
    <header><img src="/assets/bansar-logo.png" alt="BanSar"/><strong>BanSar Group</strong><b>OPS</b>
      <div className="rv-grow"/><button className="rv-link" onClick={()=>setPassword(!password)}>{name}</button>
      <span>{profile.company_name || profile.customer_name}</span>
      <button onClick={onLogout}>{tx("退出","Sign out")}</button>
    </header>
    <div className="rv-wrap">
      {password && <div className="rv-card rv-password"><strong>{tx("修改密码","Change password")}</strong><PasswordForm user={user} tx={tx}/></div>}
      <div className="rv-title"><h1>{agent ? "Shipment tracking" : tx("工厂工作台","Customer workspace")}</h1>
        <span>{tx("北京时间","Times in UTC+8")}</span>
        <button className="rv-link" onClick={refresh}>{tx("刷新","Refresh")}</button></div>
      {msg && <p role="status">{msg}</p>}
      {expired || failed ? <p role="alert">{expired ? tx("登录已过期，请退出后重新登录。","Session expired. Sign out and sign in again.") : tx("加载失败，请刷新。","Unable to load orders. Please refresh.")}</p>
        : !board ? <p>{tx("正在加载…","Loading…")}</p> : <div className="rv-card">
          <nav>
            {(agent ? ["all"] : en ? ["all","pending","history"] : ["pending","all","history"]).map(k=><button className={active===k?"active":""} key={k} onClick={()=>navigate(k)}>{tabs[k]}</button>)}
            {!link && rows.length>0 && <input type="search" placeholder={tx("搜索订单号、业务编号","Search PO, supplier or HBL")} value={filter} onChange={e=>{setFilter(e.target.value);setOpen(null);}}/>}
          </nav>
          {link && <div className="rv-notice">{target ? tx("当前核对单证","Linked review") : tx("该版本已失效，或当前账号无权访问。","This version is unavailable for your account or has been superseded.")}
            <button className="rv-link" onClick={()=>navigate("all")}>{tx("查看全部订单","View all orders")}</button></div>}
          {!list.length && !link && <p className="rv-empty">{active==="pending" ? tx("暂无待确认单证。","No documents awaiting your review.") :
            history ? tx("暂无核对记录。","No review history.") : tx("暂无符合条件的订单。","No matching orders.")}</p>}
          {!!list.length && <div className="rv-scroll"><table><thead><tr>{titles.map(t=><th key={t}>{t}</th>)}<th/></tr></thead>
            <tbody>{list.map(r=><tr key={r.part} className={selected===r.part?"selected":""}
              onClick={()=>target ? navigate("all",r.part) : setOpen(selected===r.part ? "" : r.part)}>
              <Cells r={r} en={en} agent={agent} history={history}/>
              <td><button className="rv-link" aria-expanded={selected===r.part} aria-label={r.order}>{selected===r.part?"⌃":"⌄"}</button></td>
            </tr>)}</tbody>
          </table></div>}
          {list.filter(r=>r.part===selected).map(r=><Detail key={r.part} r={r} en={en} history={history} agent={agent} after={after}/>)}
        </div>}
    </div>
  </main>;
}
