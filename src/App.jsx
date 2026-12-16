// ═══════════════════════════════════════════════════════════════
// Bansar OPS - 应用入口
// 路由策略：hash 路由（/#/sea_export, /#/billing 等）
// 顶层结构：登录 → 门户首页 → 点模块开新 tab → 全屏页面
// ═══════════════════════════════════════════════════════════════

import { useState, useEffect, lazy, Suspense } from "react";
import { supabase } from "./supabase.js";
import { canAccessPage, isInternalUser } from "./lib/permissions.js";
import { setLang } from "./lib/i18n.js";
import { Spinner } from "./components/ui.jsx";
import { TmsPlaceholder } from "./components/tms.jsx";
import "./styles/tms.css";
import "./styles/ops-shell.css";
import "./styles/order-workspace.css";

const OrdersPage = lazy(() => import("./pages/Orders.jsx").then(m => ({ default: m.OrdersPage })));
const SpotBookingsPage = lazy(() => import("./pages/SpotBookings.jsx").then(m => ({ default: m.SpotBookingsPage })));
const PartnersPage = lazy(() => import("./pages/Partners.jsx").then(m => ({ default: m.PartnersPage })));
const Portal = lazy(() => import("./pages/Portal.jsx"));
const BillDetail = lazy(() => import("./pages/BillDetail.jsx"));
const BillsList = lazy(() => import("./pages/BillsList.jsx"));
const BookingConfirmation = lazy(() => import("./pages/docs/BookingConfirmation.jsx"));
const DraftBL = lazy(() => import("./pages/docs/DraftBL.jsx"));
const BLCopy = lazy(() => import("./pages/docs/BLCopy.jsx"));
const BLOriginal = lazy(() => import("./pages/docs/BLOriginal.jsx"));
const TelexRelease = lazy(() => import("./pages/docs/TelexRelease.jsx"));
const ReleaseNotice = lazy(() => import("./pages/docs/ReleaseNotice.jsx"));
const Statement = lazy(() => import("./pages/docs/Statement.jsx"));
const StatementsList = lazy(() => import("./pages/StatementsList.jsx"));
const StatementNew = lazy(() => import("./pages/StatementNew.jsx"));
const StatementDetail = lazy(() => import("./pages/StatementDetail.jsx"));
const StatementImport = lazy(() => import("./pages/StatementImport.jsx"));
const InvoicesList = lazy(() => import("./pages/InvoicesList.jsx"));
const InvoiceRequestsList = lazy(() => import("./pages/InvoiceRequestsList.jsx"));
const WebsiteEnquiriesList = lazy(() => import("./pages/WebsiteEnquiriesList.jsx"));
const PaymentsList = lazy(() => import("./pages/PaymentsList.jsx"));
const ChargesList = lazy(() => import("./pages/ChargesList.jsx"));
const ChargesPrint = lazy(() => import("./pages/ChargesPrint.jsx"));
const ProfitAnalysis = lazy(() => import("./pages/ProfitAnalysis.jsx"));
const SettlementsList = lazy(() => import("./pages/SettlementsList.jsx"));
const ChargeTypesList = lazy(() => import("./pages/ChargeTypesList.jsx"));
const ExchangeRatesList = lazy(() => import("./pages/ExchangeRatesList.jsx"));
const UserRolesList = lazy(() => import("./pages/UserRolesList.jsx"));
const ExternalOrders = lazy(() => import("./pages/ExternalOrders.jsx"));

// ── 路由表（hash → 页面组件） ──
const ROUTES = {
  "sea_export":  { title: "海运出口", component: OrdersPage },
  "spot_export": { title: "海运出口现舱", component: SpotBookingsPage },
  "partners":    { title: "客商管理", component: PartnersPage },
};

// 解析当前 hash → 路由 key
function getRouteFromHash() {
  const hash = window.location.hash.replace(/^#\/?/, "");
  const [key] = hash.split("?");
  return key || "";
}

// 提单主/分单变体：?bl=mbl → 主单(MBL)，否则默认分单(HBL)
function getBlVariant() {
  const qs = new URLSearchParams(window.location.hash.split("?")[1] || "");
  return qs.get("bl") === "mbl" ? "mbl" : "hbl";
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [route, setRoute] = useState(getRouteFromHash());
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [sessionExpired, setSessionExpired] = useState(false);

  // 会话失效：supabase.js 在 401 + refresh 失败时 dispatch 'bansar:session-expired'
  // 这里弹横幅，点"重新登录"清 session 回登录页
  useEffect(() => {
    const onExpired = () => setSessionExpired(true);
    window.addEventListener("bansar:session-expired", onExpired);
    return () => window.removeEventListener("bansar:session-expired", onExpired);
  }, []);

  // ── 加载会话 ──
  useEffect(() => {
    (async () => {
      try {
        const s = supabase.getSession();
        if (s?.access_token && s?.user?.id) {
          const { data } = await supabase.from("ops_my_profile").select("id,role,full_name,customer_name,active,display_name,company_name").eq("id", s.user.id).single();
          const profile = data;
          if (!profile?.role || profile.id !== s.user.id || profile.active !== true) {
            supabase.auth.signOut();
            setAuthError("账号不可用或权限加载失败，请重新登录。 Account unavailable. Please sign in again.");
            setLoading(false);
            return;
          }
          // 加载该角色的定义(data_scope + page_access)用于数据驱动权限
          if (!["customer","supplier","overseas_agent"].includes(profile.role)) {
            const { data: rd } = await supabase.from("roles").select("*").eq("key", profile.role).single();
            if (rd) profile.roleDef = rd;
          }
          const u = { ...s.user, profile };
          setUser(u);
          if (u.profile.role === "operator" || u.profile.role === "sales") setLang("zh");
        }
      } catch (e) { console.error(e); }
      setLoading(false);
    })();
  }, []);

  // ── 监听 hash 变化（浏览器前进/后退） ──
  useEffect(() => {
    const onHashChange = e => {
      const next = getRouteFromHash();
      if (new URL(e.oldURL).hash.split("?")[0] === "#/sea_export" && next !== "sea_export" &&
          !window.dispatchEvent(new Event("bansar:orders-leave", { cancelable: true }))) {
        window.history.replaceState(null, "", e.oldURL);
        return;
      }
      setRoute(next);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // ── 登录 ──
  const login = async () => {
    setAuthError("");
    try {
      await supabase.auth.signIn(email, password);
      window.location.reload();
    } catch (e) {
      setAuthError(e.message);
    }
  };
  const logout = () => {
    supabase.auth.signOut();
    setUser(null);
    if (!window.location.hash.startsWith("#/review/")) window.location.hash = "";
    window.location.reload();
  };

  // ── 加载中 ──
  if (loading) {
    return (
      <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}>
        <Spinner />
      </div>
    );
  }

  // ── 未登录：显示登录页 ──
  if (!user) {
    return (
      <LoginScreen
        email={email}
        password={password}
        authError={authError}
        onEmail={setEmail}
        onPassword={setPassword}
        onSubmit={login}
      />
    );
  }

  // ── 已登录 ──

  // External sessions never mount the internal router, regardless of the hash.
  if (["customer", "supplier", "overseas_agent"].includes(user.profile.role)) {
    return <Suspense fallback={<Spinner />}>
      <ExternalOrders user={user} onLogout={logout} expired={sessionExpired} />
    </Suspense>;
  }
  if (!isInternalUser(user)) return <NoAccess onBack={logout} />;

  // 会话失效横幅：点"重新登录"清 session 回登录页
  const expiredBanner = sessionExpired ? (
    <div style={{
      position: "fixed", top: 0, left: 0, right: 0, zIndex: 9999,
      padding: "10px 20px", background: "#fff1f0", borderBottom: "1px solid #ffa39e",
      color: "#a8071a", fontSize: 13, display: "flex", alignItems: "center", gap: 12,
    }}>
      <span style={{ fontSize: 16 }}>⚠</span>
      <span>登录已过期，部分数据可能加载失败。</span>
      <button
        onClick={logout}
        style={{ marginLeft: "auto", padding: "4px 14px", background: "#cf1322", color: "#fff",
                  border: "none", borderRadius: 3, cursor: "pointer", fontSize: 12 }}
      >重新登录</button>
      <button
        onClick={() => setSessionExpired(false)}
        style={{ padding: "4px 12px", background: "transparent", color: "#a8071a",
                  border: "1px solid #ffa39e", borderRadius: 3, cursor: "pointer", fontSize: 12 }}
      >关闭</button>
    </div>
  ) : null;

  // 内部分发逻辑保持不变，套一层 Fragment 让横幅在所有子页面都能浮出来
  const page = renderRoute();
  return (
    <>
      {expiredBanner}
      <Suspense fallback={<PageLoading />}>
        {page}
      </Suspense>
    </>
  );

  function renderRoute() {

  // 页面级门禁：无权访问则给提示页（数据层另有 RLS 兜底）
  const guard = (pageKey, element) =>
    canAccessPage(user, pageKey) ? element : <NoAccess onBack={() => { window.location.hash = ""; }} />;

  // 没有 hash 路由 → 显示门户首页
  if (!route) {
    return <Portal user={user} onLogout={logout} />;
  }

  // 用户角色管理（admin）
  if (route === "user-admin") {
    return guard("user_admin", <UserRolesList user={user} onBack={() => { window.location.hash = ""; }} />);
  }

  // 静态路由：账单管理列表 #/bills
  if (route === "bills") {
    return guard("billing", <BillsList onBack={() => { window.location.hash = ""; }} />);
  }

  // 导入对账单 #/import-statement
  if (route === "import-statement") {
    return guard("billing", <StatementImport user={user} onBack={() => { window.location.hash = ""; }} />);
  }

  // ── V5 财务模块路由 ──
  // #/invoices 开票/收票记录
  if (route === "invoices") {
    return guard("invoices", <InvoicesList user={user} onBack={() => { window.location.hash = ""; }} />);
  }

  // #/invoice-requests 开票申请
  if (route === "invoice-requests") {
    return guard("invoice_requests", <InvoiceRequestsList user={user} onBack={() => { window.location.hash = ""; }} />);
  }

  // #/website-enquiries 官网询盘（内部员工）
  if (route === "website-enquiries") {
    return guard("website_enquiries", (
      <WebsiteEnquiriesList user={user} onLogout={logout} onBack={() => { window.location.hash = ""; }} />
    ));
  }

  // #/payments 收付款记录
  if (route === "payments") {
    return guard("payments", <PaymentsList user={user} onBack={() => { window.location.hash = ""; }} />);
  }

  // #/charges 费用记录(全局只读视图)
  if (route === "charges") {
    return guard("charges", <ChargesList onBack={() => { window.location.hash = ""; }} />);
  }

  // #/settlements 核销管理(以账单为视角的反向视图)
  if (route === "settlements") {
    return guard("billing", <SettlementsList onBack={() => { window.location.hash = ""; }} />);
  }

  // #/exchange_rates 汇率设置 CRUD
  if (route === "exchange_rates") {
    return <ExchangeRatesList user={user} onBack={() => { window.location.hash = ""; }} />;
  }

  // #/charge_types 费用类型 CRUD
  if (route === "charge_types") {
    return <ChargeTypesList onBack={() => { window.location.hash = ""; }} />;
  }

  // 动态路由：账单详情 #/bills/:id
  if (route.startsWith("bills/")) {
    const billId = route.slice("bills/".length);
    return (
      <BillDetail
        billId={billId}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：费用清单打印 #/print/charges/:shipmentId
  if (route.startsWith("print/charges/")) {
    const shipmentId = route.slice("print/charges/".length);
    return <ChargesPrint shipmentId={shipmentId} onBack={() => window.close()} />;
  }

  // 利润分析看板 #/profit-analysis
  if (route === "profit-analysis") {
    return <ProfitAnalysis user={user} role={user.profile?.role} onBack={() => { window.location.hash = ""; }} />;
  }

  // 动态路由：单证 - 委托书 #/docs/booking/:id
  if (route.startsWith("docs/booking/")) {
    const shipmentId = route.slice("docs/booking/".length);
    return (
      <BookingConfirmation
        shipmentId={shipmentId}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：单证 - 提单确认件 #/docs/draft_bl/:id
  if (route.startsWith("docs/draft_bl/")) {
    const shipmentId = route.slice("docs/draft_bl/".length);
    return (
      <DraftBL
        shipmentId={shipmentId}
        variant={getBlVariant()}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：单证 - 提单副本 #/docs/bl_copy/:id
  if (route.startsWith("docs/bl_copy/")) {
    const shipmentId = route.slice("docs/bl_copy/".length);
    return (
      <BLCopy
        shipmentId={shipmentId}
        variant={getBlVariant()}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：单证 - 提单正本 #/docs/bl_original/:id
  if (route.startsWith("docs/bl_original/")) {
    const shipmentId = route.slice("docs/bl_original/".length);
    return (
      <BLOriginal
        shipmentId={shipmentId}
        variant={getBlVariant()}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：单证 - 电放件 #/docs/telex/:id
  if (route.startsWith("docs/telex/")) {
    const shipmentId = route.slice("docs/telex/".length);
    return (
      <TelexRelease
        shipmentId={shipmentId}
        variant={getBlVariant()}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：单证 - 放舱信息 #/docs/release/:id
  if (route.startsWith("docs/release/")) {
    const shipmentId = route.slice("docs/release/".length);
    return (
      <ReleaseNotice
        shipmentId={shipmentId}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：单票对账单 #/docs/stmt/:shipmentId（?print=1 → 打开即自动调起打印/另存PDF）
  if (route.startsWith("docs/stmt/")) {
    const shipmentId = route.slice("docs/stmt/".length);
    const autoPrint = new URLSearchParams(window.location.hash.split("?")[1] || "").has("print");
    return (
      <Statement
        shipmentId={shipmentId}
        mode="single"
        autoPrint={autoPrint}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：多票合并对账单 PDF #/docs/stmt_batch/:id（?print=1 → 打开即自动调起打印/另存PDF，跳过卡顿的交互式预览）
  if (route.startsWith("docs/stmt_batch/")) {
    const statementId = route.slice("docs/stmt_batch/".length);
    const autoPrint = new URLSearchParams(window.location.hash.split("?")[1] || "").has("print");
    return (
      <Statement
        statementId={statementId}
        mode="batch"
        autoPrint={autoPrint}
        onBack={() => { window.history.back(); }}
      />
    );
  }

  // 动态路由：新建对账单 #/statements/new
  if (route === "statements/new" || route.startsWith("statements/new?")) {
    return guard("billing",
      <StatementNew
        onBack={() => { window.location.hash = "#/statements"; }}
      />
    );
  }

  // 动态路由：对账单列表 #/statements
  if (route === "statements") {
    return guard("billing",
      <StatementsList
        user={user}
        onBack={() => { window.location.hash = ""; }}
      />
    );
  }

  // 动态路由：对账单详情（明细列表）#/statements/:id
  if (route.startsWith("statements/")) {
    const statementId = route.slice("statements/".length);
    return guard("billing",
      <StatementDetail
        statementId={statementId}
        onBack={() => { window.location.hash = "#/statements"; }}
      />
    );
  }

  // 有 hash 路由 → 加载对应页面
  const matched = ROUTES[route];
  if (matched) {
    if (route === "partners" && !canAccessPage(user, "partners")) return <NoAccess onBack={() => { window.location.hash = ""; }} />;
    const PageComponent = matched.component;
    return (
      <PageComponent
        user={user}
        onLogout={logout}
        onBack={() => { window.location.hash = ""; }}
      />
    );
  }

  // 路由未匹配 → 占位页
  return (
    <TmsPlaceholder
      title={route}
      onBack={() => { window.location.hash = ""; }}
    />
  );
  }
}

function LoginScreen({ email, password, authError, onEmail, onPassword, onSubmit }) {
  return (
    <div className="tms-login">
      <form
        className="tms-login-box"
        aria-label="Client login"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <img
          className="logo"
          src="/assets/bansar-logo.png"
          alt="BanSar"
          width="768"
          height="253"
        />
        <p className="eyebrow">
          <span className="dot" aria-hidden="true" />
          Client login
        </p>
        <h1>BanSar OPS</h1>
        <p className="sub">班萨（宁波）国际货运代理有限公司</p>
        {authError && <div className="err" role="alert">{authError}</div>}
        <label className="field">
          <span>邮箱 / Email</span>
          <input
            name="email"
            autoComplete="username"
            inputMode="email"
            spellCheck={false}
            value={email}
            onChange={e => onEmail(e.target.value)}
          />
        </label>
        <label className="field">
          <span>密码 / Password</span>
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={e => onPassword(e.target.value)}
          />
        </label>
        <button type="submit">登录 / Sign in</button>
        <p className="home-link">
          <a href="https://bansargroup.com/">bansargroup.com</a>
        </p>
      </form>
    </div>
  );
}

function PageLoading() {
  return (
    <div style={{ display: "flex", justifyContent: "center", alignItems: "center", height: "100vh" }}>
      <Spinner />
    </div>
  );
}

// 无权访问提示页
function NoAccess({ onBack }) {
  return (
    <div style={{ padding: 40, textAlign: "center", color: "#666", background: "#f0f2f5", minHeight: "100vh" }}>
      <div style={{ background: "#fff", maxWidth: 420, margin: "80px auto", padding: 32, borderRadius: 6,
                    boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>🔒</div>
        <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>无权访问</div>
        <div style={{ fontSize: 13, color: "#888", marginBottom: 20 }}>你的角色没有此页面的访问权限，请联系管理员。</div>
        <button onClick={onBack} style={{ padding: "6px 18px", background: "#1990ff", color: "#fff",
                  border: "none", borderRadius: 3, cursor: "pointer", fontSize: 13 }}>返回首页</button>
      </div>
    </div>
  );
}
