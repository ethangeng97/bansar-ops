import { useEffect, useState } from "react";
import { supabase } from "../../supabase.js";

export default function CompanyPanel({ tx }) {
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [copy, setCopy] = useState("");
  useEffect(() => {
    let active = true;
    supabase.from("company_settings").select("name_zh,name_en,address_zh,tel,email,website").eq("id", 1).single()
      .then(({ data, error }) => { if (active) setState({ data, error }); });
    return () => { active = false; };
  }, [attempt]);
  const co = state?.data;
  async function copyTitle() {
    try { await navigator.clipboard.writeText(co.name_zh); setCopy("ok"); }
    catch { setCopy("manual"); }
  }
  return <>
    <h2>{tx("公司资料", "Organization")}</h2>
    <p className="oa-sub">{tx("当前 OPS 组织", "Current OPS organization")} · BS（NB）GJ</p>
    {!state && <p role="status">{tx("正在读取公司资料…", "Loading organization…")}</p>}
    {state?.error && <><p role="alert">{tx("公司资料读取失败。", "Could not load organization details.")}</p>
      <button className="oa-action" onClick={() => { setState(null); setAttempt(n => n + 1); }}>{tx("重试", "Retry")}</button></>}
    {state && !state.data && !state.error && <p>{tx("暂无可查看的公司资料。", "No organization details available.")}</p>}
    {co && <>
      <dl>{[[tx("公司抬头", "Company name"), co.name_zh], [tx("英文抬头", "English name"), co.name_en],
        [tx("地址", "Address"), co.address_zh], [tx("电话", "Phone"), co.tel], [tx("邮箱", "Email"), co.email],
        [tx("网站", "Website"), co.website]].filter(([,v]) => v).map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {co.name_zh && <button className="oa-action" onClick={copyTitle}>{tx("复制公司抬头", "Copy company name")}</button>}
      {copy && <p role="status">{copy === "ok" ? tx("已复制公司抬头。", "Company name copied.") : tx("请选中上方公司抬头并复制。", "Select and copy the company name above.")}</p>}
    </>}
  </>;
}
