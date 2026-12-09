export default function NotificationsPanel({ state, tx, english, navigate, canViewOrders, target }) {
  const { rows, issue, busy, load, resolve } = state;
  return <>
    <h2>{tx("船司轨迹异动", "Shipment alerts")}</h2>
    {issue && <p role="alert">{issue === "read" ? tx("通知读取失败。", "Could not load alerts.") :
      issue === "partial" ? tx("部分通知的状态已变化或无权更新。", "Some alerts changed or could not be updated.") :
      tx("处理失败，通知已保留。", "Could not update the alerts.")}
      {" "}<button className="oa-text" onClick={load}>{tx("重新读取", "Reload")}</button></p>}
    {!rows && !issue && <p role="status">{tx("正在读取通知…", "Loading alerts…")}</p>}
    {rows?.length === 0 && !issue && <p>{tx("暂无未处理异动。", "No outstanding alerts.")}</p>}
    {!!rows?.length && <>
      <div className="oa-line"><small>{tx("最近未处理", "Latest outstanding")} · {rows.length}</small>
        <button className="oa-text" disabled={busy} onClick={() => resolve(rows.map(r => r.id))}>{tx("处理本页全部", "Resolve this page")}</button></div>
      <ul className="oa-notices">{rows.map(r => <li key={r.id}>
        {canViewOrders && r.shipment_id ? <a href={"#/sea_export?id=" + encodeURIComponent(r.shipment_id)} onClick={navigate} {...target}>{r.summary}</a> : <span>{r.summary}</span>}
        {(r.shipment?.order_no || r.shipment?.mbl_no) && <small>{[r.shipment.order_no, r.shipment.mbl_no].filter(Boolean).join(" · ")}</small>}
        <div className="oa-line"><small>{new Date(r.created_at).toLocaleString(english ? "en-GB" : "zh-CN")}</small>
          <button className="oa-text" disabled={busy} onClick={() => resolve([r.id])}>{tx("标为已处理", "Resolve")}</button></div>
      </li>)}</ul>
    </>}
  </>;
}
