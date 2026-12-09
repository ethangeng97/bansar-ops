import { useEffect, useId, useRef, useState } from "react";
import { accountInfo, accountLinks } from "../lib/account-navigation.js";
import CompanyPanel from "./account/CompanyPanel.jsx";
import NotificationsPanel from "./account/NotificationsPanel.jsx";
import PasswordForm from "./account/PasswordForm.jsx";
import { useNotifications } from "./account/use-notifications.js";
import "../styles/account-bar.css";

export default function AccountBar({ user, onLogout, onClose, canLeave, onDashboard, legacy = false }) {
  const key = "bansar.header-language." + user.id;
  const [english, setEnglish] = useState(() => { try { return localStorage.getItem(key) === "en"; } catch { return false; } });
  const [active, setActive] = useState("");
  const [password, setPassword] = useState(false);
  const root = useRef(null), returnTo = useRef(null), panel = useRef(null);
  const id = useId();
  const tx = (zh, en) => english ? en : zh;
  const { name, label, internal } = accountInfo(user, english);
  const links = accountLinks(user);
  const orders = links.some(([k]) => k === "orders");
  const enquiries = links.some(([k]) => k === "website_enquiries");
  const notifications = useNotifications(internal ? user.id : null, orders, active === "alerts");

  useEffect(() => {
    const sync = e => { if (e.key === key || e.key === null) setEnglish(e.newValue === "en" && e.key === key); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  useEffect(() => {
    if (!active) return;
    panel.current?.focus({ preventScroll: true });
    const outside = e => { if (!root.current?.contains(e.target)) setActive(""); };
    const escape = e => { if (e.key === "Escape") { e.stopPropagation(); setActive(""); returnTo.current?.focus(); } };
    const route = () => setActive("");
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("hashchange", route);
    return () => {
      document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape); window.removeEventListener("hashchange", route);
    };
  }, [active]);
  function toggle(k, e) {
    returnTo.current = e.currentTarget;
    setPassword(false);
    setActive(v => v === k ? "" : k);
  }
  function chooseLanguage(v) {
    setEnglish(v);
    try { localStorage.setItem(key, v ? "en" : "zh"); } catch { /* applies for this view */ }
  }
  function navigate(e) {
    if (!legacy && onDashboard && e.currentTarget.getAttribute("href") === "#/" && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) {
      e.preventDefault(); setActive(""); onDashboard(); return;
    }
    if (!legacy && canLeave && !canLeave()) { e.preventDefault(); return; }
    setActive("");
  }
  const target = legacy ? { target: "_blank", rel: "noopener noreferrer" } : {};
  function actionLink(href, title) {
    return <a key={href} className="oa-entry" href={href} onClick={navigate} {...target}>{title}<span aria-hidden="true">{legacy ? "↗" : "›"}</span></a>;
  }
  function group(k, title, content, options = {}) {
    const show = active === k;
    return <div className={"oa-group oa-" + k}>
      <button type="button" className="oa-trigger" aria-label={options.aria || undefined}
        aria-expanded={show} aria-controls={show ? id + k : undefined} onClick={e => toggle(k,e)}>
        {title}{!options.icon && <i aria-hidden="true" className="oa-chevron" />}</button>
      {show && <section tabIndex={-1} ref={panel} id={id+k} className="oa-panel" aria-label={options.aria || title} lang={english ? "en" : "zh-CN"}>
        {content}
      </section>}
    </div>;
  }
  const orgLabel = tx("公司资料", "Organization"), deskLabel = tx("我的工作台", "My workspace"), langLabel = tx("顶栏语言", "Header language");
  const exit = () => { if (!canLeave || canLeave()) onLogout?.(); };
  return <div className="ri oa-bar" ref={root} lang={english ? "en" : "zh-CN"}>
    {internal && group("alerts", <><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" /></svg>
      {notifications.rows?.length > 0 && <i className="oa-dot" />}</>, <NotificationsPanel state={notifications} tx={tx} english={english} navigate={navigate} canViewOrders={orders} target={target} />,
      { icon: true, aria: tx("船司轨迹异动", "Shipment alerts") })}
    {group("user", <><span className="oa-avatar" aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span><span className="oa-name">{name}</span></>, <>
      <h2>{tx("我的账号", "My account")}</h2>
      <dl><div><dt>{tx("姓名", "Name")}</dt><dd>{name}</dd></div><div><dt>{tx("登录邮箱", "Sign-in email")}</dt><dd>{user.email}</dd></div>
        <div><dt>{tx("当前角色", "Role")}</dt><dd>{label}</dd></div></dl>
      {user.email && <><button className="oa-entry" aria-expanded={password} onClick={() => setPassword(v => !v)}>{tx("修改密码", "Change password")}<span aria-hidden="true">{password ? "−" : "+"}</span></button>
        {password && <PasswordForm user={user} tx={tx} />}</>}
      <div className="oa-compact-links">{[["org", orgLabel], ["desk", deskLabel], ["lang", langLabel]].map(([k,v]) =>
        <button key={k} className="oa-entry" onClick={() => setActive(k)}>{v}<span aria-hidden="true">›</span></button>)}
        {onLogout && <button className="oa-entry" onClick={exit}>{tx("退出登录", "Sign out")}</button>}
      </div>
    </>, { aria: tx("我的账号", "My account") + " · " + name })}
    {group("org", "BS（NB）GJ", <CompanyPanel tx={tx} />)}
    {group("desk", label, <><h2>{deskLabel}</h2><p className="oa-sub">{tx("当前角色", "Current role")} · {label}</p>
      <div className="oa-links">{links.map(([,href,zh,en]) => actionLink(href, tx(zh,en)))}</div>
      {!links.length && <p>{tx("此角色暂无可用入口。", "No shortcuts for this role.")}</p>}</>, { aria: deskLabel + " · " + label })}
    {enquiries && <a className="oa-trigger oa-enquiry" href="#/website-enquiries" onClick={navigate} {...target}>{tx("官网询盘", "Website enquiries")}</a>}
    {group("lang", english ? "English" : "简体中文", <><h2>{langLabel}</h2>
      <p className="oa-sub">{tx("此设置仅影响顶栏和账号菜单，业务页面保持原语言。", "Applies to the header and account menus. Business pages keep their original language.")}</p>
      <div className="oa-links">{[[false,"简体中文"],[true,"English"]].map(([v,text]) => <button className="oa-entry" key={text} aria-pressed={english === v} onClick={() => chooseLanguage(v)}>
        {text}{english === v && <b aria-hidden="true">✓</b>}</button>)}</div></>)}
    {onLogout && <button type="button" className="oa-trigger oa-exit" onClick={exit}>{tx("退出", "Sign out")}</button>}
    {onClose && <button type="button" className="oa-trigger" onClick={onClose}>{tx("关闭", "Close")}</button>}
  </div>;
}
