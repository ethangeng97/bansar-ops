// Admin-only user management — create / reset_password / update_email / delete
// deno-lint-ignore-file
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const ROLES_REQUIRING_CUSTOMER = new Set(["customer", "supplier"]);
const ROLES_REQUIRING_OVERSEAS_AGENT = new Set(["overseas_agent"]);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body, init = {}) {
  return new Response(JSON.stringify(body), { ...init, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store", ...(init.headers || {}) } });
}
function friendly(msg) {
  const m = (msg || "").toLowerCase();
  if (/duplicate|already been regist|already.*exist|already.*use|23505/.test(m)) return "该邮箱已被其他账号占用，请换一个邮箱";
  if (/invalid.*email|email.*invalid/.test(m)) return "邮箱格式不正确";
  if (/password/.test(m)) return "密码不符合要求（至少 6 位）";
  return msg || "操作失败";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, { status: 405 });
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!jwt) return json({ error: "missing auth token" }, { status: 401 });
  const { data: userData, error: userErr } = await admin.auth.getUser(jwt);
  if (userErr || !userData?.user) return json({ error: "invalid token" }, { status: 401 });
  const callerId = userData.user.id;
  const { data: profile, error: profileErr } = await admin.from("user_profiles").select("role,active").eq("id", callerId).single();
  if (profileErr || profile?.role !== "admin" || profile.active !== true) return json({ error: "admin role required" }, { status: 403 });
  let body;
  try { body = await req.json(); } catch { return json({ error: "invalid json" }, { status: 400 }); }
  const action = body?.action;
  try {
    switch (action) {
      case "list":           return await handleList(admin, body);
      case "create":         return await handleCreate(admin, body);
      case "reset_password": return await handleResetPassword(admin, body);
      case "update_email":   return await handleUpdateEmail(admin, body);
      case "delete":         return await handleDelete(admin, body, callerId);
      default:               return json({ error: `unknown action: ${action}` }, { status: 400 });
    }
  } catch (err) {
    console.error("[admin-user-management]", err);
    return json({ error: friendly(err?.message || String(err)) }, { status: 500 });
  }
});

const LIST_PAGE_SIZE = 20;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

async function handleList(admin: SupabaseClient, body: { after?: string | null }) {
  const { after } = body;
  if (after != null && (typeof after !== "string" || !UUID.test(after))) {
    return json({ error: "invalid page cursor" }, { status: 400 });
  }
  let query = admin.from("user_profiles")
    .select("id,role,display_name,full_name,active,customer_id")
    .order("id").limit(LIST_PAGE_SIZE + 1);
  if (after) query = query.gt("id", after);
  const { data, error } = await query;
  if (error || !data) return json({ error: "账号资料读取失败" }, { status: 502 });

  const page = data.slice(0, LIST_PAGE_SIZE);
  const users = [];
  // Bound Auth Admin calls per request and in flight. An orphan profile is
  // still editable. Fail the page on upstream errors so email is never silently lost.
  for (let start = 0; start < page.length; start += 5) {
    const batch = page.slice(start, start + 5);
    const accounts = await Promise.all(batch.map(row => admin.auth.admin.getUserById(row.id)));
    for (const [index, account] of accounts.entries()) {
      if (account.error && account.error.status !== 404) {
        return json({ error: "登录邮箱读取失败，请重试" }, { status: 502 });
      }
      users.push({ ...batch[index], email: account.data?.user?.email ?? null });
    }
  }
  return json({ users, next: data.length > page.length ? page[page.length - 1].id : null });
}

async function roleExists(admin, role) {
  const { data } = await admin.from("roles").select("key").eq("key", role).maybeSingle();
  return !!data;
}
async function handleCreate(admin, body) {
  const { email, password, role, name, customer_id, overseas_agent_id } = body;
  if (!email || !password || !role) return json({ error: "email, password, role are required" }, { status: 400 });
  if (!(await roleExists(admin, role))) return json({ error: `invalid role: ${role}` }, { status: 400 });
  if (ROLES_REQUIRING_CUSTOMER.has(role) && !customer_id) return json({ error: "customer_id is required for this role" }, { status: 400 });
  if (ROLES_REQUIRING_OVERSEAS_AGENT.has(role) && !overseas_agent_id) return json({ error: "overseas_agent_id is required for this role" }, { status: 400 });
  const { data: created, error: createErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createErr) return json({ error: friendly(createErr.message) }, { status: 400 });
  const newId = created.user.id;
  const profileRow = { id: newId, role, name: name || null, display_name: name || null };
  if (ROLES_REQUIRING_CUSTOMER.has(role))       profileRow.customer_id       = customer_id;
  if (ROLES_REQUIRING_OVERSEAS_AGENT.has(role)) profileRow.overseas_agent_id = overseas_agent_id;
  const { error: pErr } = await admin.from("user_profiles").upsert(profileRow);
  if (pErr) { await admin.auth.admin.deleteUser(newId); return json({ error: "profile insert failed: " + pErr.message }, { status: 500 }); }
  return json({ ok: true, user_id: newId, email });
}
async function handleResetPassword(admin, body) {
  const { user_id, new_password } = body;
  if (!user_id || !new_password) return json({ error: "user_id and new_password are required" }, { status: 400 });
  if (new_password.length < 6) return json({ error: "密码至少 6 位" }, { status: 400 });
  const { error } = await admin.auth.admin.updateUserById(user_id, { password: new_password });
  if (error) return json({ error: friendly(error.message) }, { status: 400 });
  return json({ ok: true });
}
async function handleUpdateEmail(admin, body) {
  const { user_id, email } = body;
  if (!user_id || !email) return json({ error: "user_id and email are required" }, { status: 400 });
  const { error } = await admin.auth.admin.updateUserById(user_id, { email, email_confirm: true });
  if (error) return json({ error: friendly(error.message) }, { status: 400 });
  return json({ ok: true });
}
async function handleDelete(admin, body, callerId) {
  const { user_id } = body;
  if (!user_id) return json({ error: "user_id is required" }, { status: 400 });
  if (user_id === callerId) return json({ error: "不能删除当前登录的自己" }, { status: 400 });
  await admin.from("user_profiles").delete().eq("id", user_id);
  const { error } = await admin.auth.admin.deleteUser(user_id);
  if (error) return json({ error: friendly(error.message) }, { status: 400 });
  return json({ ok: true });
}
