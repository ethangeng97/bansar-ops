import { useRef, useState } from "react";
import { supabase } from "../../supabase.js";

export default function PasswordForm({ user, tx }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const lock = useRef(false);
  async function submit(e) {
    e.preventDefault();
    if (lock.current) return;
    const form = e.currentTarget;
    const { current, next, repeat } = Object.fromEntries(new FormData(form));
    if (next !== repeat) return setMessage(tx("两次输入的新密码不一致。", "The new passwords do not match."));
    if (current === next) return setMessage(tx("新密码与当前密码相同。", "Choose a different password."));
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      // Obtain a fresh session for the same account and verify the current password
      // even when the project's optional current-password policy is disabled.
      const session = await supabase.auth.signIn(user.email, current);
      if (session.user?.id !== user.id) throw new Error(tx("登录账号已变更，请重新登录。", "Account changed. Please sign in again."));
      await supabase.api("/auth/v1/user", { method: "PUT", body: JSON.stringify({ current_password: current, password: next }) });
      form.reset();
      setDone(true);
    } catch (err) {
      setMessage(/invalid login credentials/i.test(err.message) ? tx("当前密码不正确。", "Incorrect current password.") :
        tx("修改失败：", "Could not change password: ") + err.message);
    } finally { lock.current = false; setBusy(false); }
  }
  if (done) return <p role="status">{tx("密码已修改，下次请使用新密码登录。", "Password changed. Use your new password next time.")}</p>;
  return <form className="oa-form" onSubmit={submit}>
    {[[tx("当前密码", "Current password"), "current"], [tx("新密码", "New password"), "next"], [tx("确认新密码", "Confirm new password"), "repeat"]].map(([label,key]) =>
      <label key={key}>{label}<input name={key} type="password" required autoComplete={key === "current" ? "current-password" : "new-password"} /></label>)}
    {message && <p role="alert">{message}</p>}
    <button className="oa-action" type="submit" disabled={busy}>{busy ? tx("正在保存…", "Saving…") : tx("保存新密码", "Save new password")}</button>
  </form>;
}
