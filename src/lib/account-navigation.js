import { canAccessPage, isInternalUser, pageAccessOf } from "./permissions.js";

const roles = {
  admin: ["管理员", "Administrator"], operator: ["操作", "Operations"], sales: ["销售", "Sales"],
  finance: ["财务", "Finance"], finance_ar: ["应收财务", "Receivables"], finance_ap: ["应付财务", "Payables"],
  customer: ["客户", "Customer"], supplier: ["供应商/客户", "Partner"], overseas_agent: ["海外代理", "Overseas agent"],
};

export function accountInfo(user, english) {
  const p = user.profile || {};
  const name = p.display_name || p.full_name || p.name || user.email?.split("@")[0] || (english ? "User" : "用户");
  const label = (english && roles[p.role]?.[1]) || p.roleDef?.label || roles[p.role]?.[0] || p.role || "—";
  return { name, label, internal: isInternalUser(user) };
}

const routes = [
  ["dashboard", "#/", "经营看板", "Dashboard"], ["orders", "#/sea_export", "作业列表", "Shipments"],
  ["partners", "#/partners", "客商管理", "Business partners"],
  ["website_enquiries", "#/website-enquiries", "官网询盘", "Website enquiries"],
  ["charges", "#/charges", "费用记录", "Charges"], ["billing", "#/statements", "对账单管理", "Statements"],
  ["payments", "#/payments", "收付款记录", "Payments"], ["invoices", "#/invoices", "开票记录", "Invoices"],
  ["invoice_requests", "#/invoice-requests", "开票申请", "Invoice requests"],
  ["user_admin", "#/user-admin", "用户角色管理", "Users and roles"],
];

export function accountLinks(user) {
  const configured = user.profile?.roleDef?.page_access;
  const allowed = Array.isArray(configured) ? configured : pageAccessOf(user);
  return routes.filter(([key]) => (user.profile?.role === "admin" || allowed?.includes(key) ||
      (key === "partners" && (allowed?.includes("orders") || allowed?.includes("manage")))) &&
    (key !== "user_admin" || user.profile?.role === "admin") && canAccessPage(user, key));
}
