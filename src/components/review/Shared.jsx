import { useState } from "react";
import { reviewFiles } from "../../lib/reviews.js";
import "../../styles/reviews.css";

export function State({ value, en=false }) {
  const tone = value[2];
  return <span className={"rv-state "+tone}><span aria-hidden="true">{{ok:"✓",bad:"!",wait:"◷",info:"↗",muted:"·"}[tone]}</span>{value[en ? 1 : 0]}</span>;
}
export function DocumentState({ doc, kind, en=false, own=false }) {
  let value = ["待上传", "Pending", "muted"];
  if (doc?.state === "draft") value = ["内部暂存","In preparation","muted"];
  if (doc?.state === "received") value = ["已收齐","Received","ok"];
  if (doc?.state === "approved") value = ["已确认",kind === "customs" ? "Approved by supplier" : "Approved","ok"];
  if (doc?.state === "changes") value = ["需修改","Changes requested","bad"];
  if (doc?.state === "pending") value = own ? ["待我确认","Your review","info"]
    : kind === "customs" ? ["待工厂","Awaiting supplier","wait"] : ["待客户","Awaiting customer","wait"];
  return <State value={value} en={en}/>;
}
export function Files({ doc, en=false }) {
  const [status, setStatus] = useState("");
  async function download(file) {
    setStatus("busy");
    try {
      const data = await reviewFiles.download(file.path);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(data);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      setStatus("");
    } catch { setStatus("error"); }
  }
  return <div className="rv-files">
    {doc.files?.map(f => <button type="button" className="rv-link" key={f.path} disabled={status==="busy"} onClick={() => download(f)}>↓ {f.name}</button>)}
    {status === "error" && <span role="alert">{en ? "File unavailable. Refresh to check the version." : "文件不可用，请刷新核对版本。"}</span>}
  </div>;
}
