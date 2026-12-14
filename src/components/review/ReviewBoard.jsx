import { Fragment, useState } from "react";
import { blStatus, changeReview, current, docNames, fees, progress, reviewFiles, timeText, useBoard, voyageText } from "../../lib/reviews.js";
import { DocumentState, Files, State } from "./Shared.jsx";

function LinkButton({doc}) {
  const [copied,setCopied] = useState(false);
  async function copy() {
    const link = location.origin+location.pathname+"#/review/"+doc.id;
    try { await navigator.clipboard.writeText(link); setCopied(true); }
    catch { window.prompt("复制核对链接",link); }
  }
  return <button type="button" className="rv-link" onClick={copy}>{copied ? "已复制" : "复制核对链接"}</button>;
}

function Settings({r, accounts, run, onEdit}) {
  const [values,setValues] = useState({
    buyer:r.buyer || "", factory:r.factory || "", label:r.label || "",
    fee:r.fee, loaded:r.loaded || "", arrived:r.arrived || "",
  });
  const bind = key => ({value:values[key],onChange:e=>{onEdit();setValues({...values,[key]:e.target.value});}});
  const name = id => accounts.find(u=>u.id===id)?.name || (id ? "账号不可用" : "未授权");
  async function save() {
    if (values.buyer !== (r.buyer||"") || values.factory !== (r.factory||"")) {
      if (!window.confirm("保存后以下账号立即可见相应订单进度。更换接收人会撤销原账号权限，相关草单需重新发布。\n整票客户 "+name(values.buyer)+"\n本份报关工厂 "+name(values.factory))) return;
    }
    await run("settings",{...values,buyer:values.buyer||null,factory:values.factory||null,loaded:values.loaded||null,arrived:values.arrived||null});
  }
  function add() {
    const label=window.prompt("新增一份独立报关资料及草单。整票 HBL 需重新确认。请输入工厂或申报标识（客户可见）");
    if (label?.trim()) run("add",{label:label.trim()});
  }
  return <>
    <div className="rv-form">
      {[["buyer","整票客户 · HBL","customer"],["factory","本份工厂 · 报关单","supplier"]].map(([key,label,role])=>
        <label key={key}>{label}<select {...bind(key)}><option value="">未授权</option>
          {values[key] && !accounts.some(a=>a.id===values[key]) && <option disabled value={values[key]}>账号不可用，请重新选择</option>}
          {accounts.filter(a=>a.role===role).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
        </select></label>)}
      <label>工厂 / 申报标识（客户可见）<input {...bind("label")} maxLength={100} placeholder={r.supplier || "工厂名称"}/></label>
      <label>工厂 FOB 费用<select {...bind("fee")}>{Object.entries(fees).map(([k,v])=><option key={k} value={k}>{v[0]}</option>)}</select></label>
      <label>实际装柜日期<input type="date" {...bind("loaded")}/></label>
      <label>实际到港日期<input type="date" {...bind("arrived")}/></label>
    </div>
    <div className="rv-actions"><span>仅列出已启用并关联客商的账号。账号由管理员在「用户角色管理」创建。</span>
      <button type="button" onClick={add}>＋ 增加报关单</button>
      <button type="button" className="rv-primary" onClick={save}>保存授权与进度</button>
    </div>
  </>;
}

function Publish({r, user, accounts, run, kind}) {
  const [files,setFiles] = useState([]);
  const [due,setDue] = useState("");
  const doc=current(r,kind);
  const pack=kind==="pack";
  const recipient=accounts.find(a=>a.id===(kind==="customs"?r.factory:r.buyer));
  const title=docNames[kind][0];
  async function publish(stage=false) {
    if (files.length>12 || files.some(f=>!f.size || f.size>20*1024*1024 || !/\.(pdf|xlsx?|docx?|jpe?g|png)$/i.test(f.name) || f.name.length>220)) {
      alert("每版最多 12 个非空文件，每个不超过 20 MB。支持 PDF、Word、Excel、JPG 和 PNG。"); return;
    }
    const warning = pack ? "仅内部可见。"+(doc ? "替换资料将使本份草单和整票 HBL 失效，需重新发布。" : "")
      : stage ? "仅内部可见。"+(doc ? "旧版确认及链接失效。" : "")
      : "将立即发布给 "+recipient.name+"。"+(doc ? "旧版确认及链接失效。" : "");
    if (!window.confirm(r.order+" · "+(r.supplier||r.po)+" · "+title+"\n"+files.map(f=>f.name).join("\n")+"\n"+warning)) return;
    await run(stage?"stage":"publish",async()=>{
      const uploaded=[];
      for (const f of files) {
        const path = user.id+"/"+r.id+"/"+crypto.randomUUID()+"."+f.name.split(".").pop().toLowerCase();
        const {error} = await reviewFiles.upload(path,f);
        if (error) throw error;
        uploaded.push({path,name:f.name});
      }
      return {kind,files:uploaded,due:due ? due+":00+08:00" : null};
    });
  }
  return <section className="rv-publish">
    <div className="rv-between"><b>{title} {doc && "V"+doc.number}</b><DocumentState doc={doc} kind={kind}/></div>
    {doc && <>
      <Files doc={doc}/>
      {doc.feedback && <p className="rv-feedback">{doc.feedback}</p>}
      {doc.state==="pending" && !r.locked && <LinkButton doc={doc}/>}
    </>}
    {!r.locked && <>
      <small>{pack ? "内部留档，可多选，全套上传" : recipient ? "接收人 "+recipient.name : "可先内部暂存，授权后发布核对"}</small>
      <input type="file" aria-label={title} multiple accept=".pdf,.xls,.xlsx,.doc,.docx,.jpg,.jpeg,.png" onChange={e=>setFiles([...e.target.files])}/>
      {!pack && recipient && <label>截止时间（北京时间，选填）<input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></label>}
      {!pack && <button type="button" onClick={()=>publish(true)} disabled={!files.length}>内部暂存</button>}
      {(pack || recipient) && <button type="button" onClick={()=>publish()} disabled={!files.length}>{pack ? "上传整套资料" : doc ? "发布新版本" : "发布核对"}</button>}
      {recipient && doc?.state==="draft" && <button disabled={!!files.length} className="rv-primary" onClick={()=>{
        if (confirm(r.order+" · "+title+" V"+doc.number+" 将发布给 "+recipient.name+"，确认继续？"))
          run("release",{kind,version:doc.id,due:due ? due+":00+08:00" : null});
      }}>发布暂存版 V{doc.number}</button>}
    </>}
  </section>;
}

function Editor({r, kind, user, accounts, refresh, choose}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [dirty,setDirty]=useState(false);
  const [notice,setNotice]=useState("");
  async function run(action, payload) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const id=await changeReview(r,action,typeof payload==="function" ? await payload() : payload);
      await refresh();
      setDirty(false);
      setNotice(({stage:"已内部暂存",settings:"授权与进度已保存",revoke:"整票授权已撤销",release:"已发布核对"})[action] || "已保存");
      if (action==="add") choose(id);
    } catch(e) {
      setError(e.message.includes("stale revision") ? "此票已被更新。请刷新后重新操作。" :
        "操作未完成。请检查账号、文件和日期，刷新后再试。"+e.message);
    } finally { setBusy(false); }
  }
  function revoke() {
    if (confirm("撤销 "+r.order+" 整票客户及所有工厂的授权和核对链接？历史记录将保留。")) run("revoke",{});
  }
  return <div className="rv-detail">
    <div className="rv-between"><strong>{r.order} · {r.po} · {r.supplier} {r.hbl}</strong>
      <button className="rv-link" onClick={()=>choose(null)}>收起</button></div>
    {error && <p role="alert">{error}</p>}
    {notice && !busy && !dirty && <p role="status">{notice}</p>}
    {busy && <p role="status">正在保存…</p>}
    <fieldset disabled={busy}>
      {!r.locked && <Settings key={r.revision} {...{r,accounts,run}} onEdit={()=>setDirty(true)}/>}
      {dirty && <p>请先保存授权与进度，再上传或发布单证。</p>}
      <fieldset disabled={dirty} className="rv-upload">
        {Object.keys(docNames).map(k=>k==="hbl" && r.part!==r.id ?
          <section key={k}>整票共用 HBL <button className="rv-link" onClick={()=>choose(r.id,"hbl")}>前往主记录</button></section> :
          <div key={k} className={kind===k?"focused":""}><Publish key={current(r,k)?.id} {...{r,kind:k,user,accounts,run}}/></div>)}
      </fieldset>
      <div className="rv-between"><b>核对记录</b>
        <button className="rv-link" onClick={revoke}>撤销整票授权</button></div>
      {!r.docs.length && <p>暂无记录</p>}
      {r.docs.map(d=><div className="rv-line" key={d.id}>
        <span>{docNames[d.kind][0]} V{d.number} · {d.current ? "当前" : "已失效"} · {timeText(d.published,false)}</span>
        <DocumentState doc={d} kind={d.kind}/>
        <span>{d.by || accounts.find(a=>a.id===d.recipient)?.name} {timeText(d.decided || d.due,false)} {d.feedback}</span>
        {!d.current && <Files doc={d}/>}
      </div>)}
    </fieldset>
  </div>;
}

export default function ReviewBoard({order,user,sop=false}) {
  const [voyage,setVoyage]=useState(false);
  const [pending,setPending]=useState(false);
  const [selected,setSelected]=useState({});
  const [collapsed,setCollapsed]=useState([]);
  const [query,setQuery]=useState("");
  const {board,failed,refresh}=useBoard(order.id,voyage);
  const choose=(part,kind)=>{
    if (kind==="hbl") setQuery("");
    setSelected({part,kind});
  };
  const rows=board?.rows || [];
  const tickets=new Set(rows.map(r=>r.id));
  const todo=new Set(rows.filter(r=>!r.complete).map(r=>r.id));
  const visible=rows.filter(r=>(!pending || todo.has(r.id)) && [r.order,r.po,r.supplier,r.containers,r.hbl,r.master].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const groups=Object.groupBy(visible,r=>[r.master || r.order,r.containers || "柜号待分配"].join(" "));
  const titles=["业务编号","工厂 / PO","HB/L No.",...(sop?["验货","订舱","放舱"]:[]),"工厂报关资料","报关单草单","HBL 确认件",...(sop?["HB 放单","MB 放单","工厂 FOB","费用"]:[]),"核对意见"];
  return <div className="rv rv-staff">
    <div className="rv-toolbar">
      {order.shipment_type==="Console" && <select aria-label="查看范围" value={voyage?"voyage":"current"} onChange={e=>{setVoyage(e.target.value==="voyage");choose(null);}}>
        <option value="current">当前作业</option><option value="voyage" disabled={!order.vessel||!order.voyage||!order.pol}>同航次全部自拼柜</option></select>}
      <b>{voyageText(order)}</b> {order.pol}
      <input type="search" placeholder="业务编号、工厂、柜号或 HBL" value={query} onChange={e=>setQuery(e.target.value)}/>
      <label className="rv-check"><input type="checkbox" checked={pending} onChange={e=>setPending(e.target.checked)}/>只看单证待办</label>
      <button className="rv-link" onClick={refresh}>刷新</button>
    </div>
    {failed ? <p role="alert">进度加载失败，请刷新。</p> : !board ? <p>正在加载…</p> : <>
      <div className="rv-summary">共 {tickets.size} 票 <span>单证已齐 {tickets.size-todo.size} 票</span> 待办 {todo.size} 票</div>
      {!visible.length && <p className="rv-empty">暂无符合条件的小票</p>}
      <div className="rv-scroll"><table><thead><tr>{titles.map(t=><th key={t}>{t}</th>)}</tr></thead>
      <tbody>{Object.entries(groups).sort(([a],[b])=>a.localeCompare(b)).map(([key,items])=>{
        const hidden=collapsed.includes(key);
        const toggle=()=>setCollapsed(hidden ? collapsed.filter(x=>x!==key) : [...collapsed,key]);
        return <Fragment key={key}>
          <tr className="rv-group"><td colSpan={titles.length}>
            <button className="rv-link" aria-expanded={!hidden} onClick={toggle}>{hidden?"›":"⌄"} {key} · {new Set(items.map(r=>r.id)).size} 票</button>
            <span>报关核对 {items.filter(r=>current(r,"customs")?.state==="approved").length}/{items.length}
              {" · HBL 确认 "}{new Set(items.filter(r=>current(r.root,"hbl")?.state==="approved").map(r=>r.id)).size}/{new Set(items.filter(r=>r.kinds.includes("hbl")).map(r=>r.id)).size}</span>
          </td></tr>
          {!hidden && items.sort((a,b)=>a.order.localeCompare(b.order,undefined,{numeric:true})).map(r=>{
            const p=progress(r);
            return <Fragment key={r.part}>
              <tr className={selected.part===r.part?"selected":""}>
                <td><button className="rv-link" onClick={()=>choose(r.part)}>{r.order}</button></td>
                <td>{r.supplier || "—"}<small>{r.po!==r.order && r.po}</small></td>
                <td>{r.hbl || "—"}</td>
                {sop && [p.qc,p.booking,p.space].map((value,i)=><td key={i}><State value={value}/></td>)}
                {Object.keys(docNames).map((k,i)=><td key={k}>
                  <button className="rv-link" onClick={()=>choose(k==="hbl"?r.id:r.part,k)}>
                    {r.kinds.includes(k) ? <DocumentState doc={r.checklist[i]} kind={k}/> : "不适用"}
                  </button>
                </td>)}
                {sop && <><td><State value={p.bl}/></td><td><State value={blStatus(r.mbl)}/></td><td><State value={p.fee}/></td><td>{r.finance || "未创建"}</td></>}
                <td className="rv-feedback">{r.checklist.map(d=>d?.feedback).filter(Boolean).join(" / ") || "—"}</td>
              </tr>
              {selected.part===r.part && <tr><td className="rv-cell" colSpan={titles.length}>
                <Editor key={r.part} {...{r,user,accounts:board.accounts,kind:selected.kind,refresh,choose}}/>
              </td></tr>}
            </Fragment>;
          })}
        </Fragment>;
      })}</tbody></table></div>
      {sop && <div className="rv-toolbar"><b>当前作业 {order.order_no} · 手动维护节点</b>上方单证核对按小票统计，签发和放单单独登记。</div>}
    </>}
  </div>;
}
