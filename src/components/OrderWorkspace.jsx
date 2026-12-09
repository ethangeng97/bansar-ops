import OpsShell from "./OpsShell.jsx";

export default function OrderWorkspace({ user, onLogout, canLeave, title, section, status, actions, children }) {
  return (
    <OpsShell user={user} onLogout={onLogout} activeModule="sea_export" canLeave={canLeave}>
      <header className="page-head order-heading">
        <div>
          <div className="title-row"><h1>{title}</h1>{status && <span className="order-status">{status}</span>}</div>
          <div className="crumb">海运出口 / <b>{section}</b></div>
        </div>
        {actions && <div className="acts">{actions}</div>}
      </header>
      <div className="tms card order-card">{children}</div>
    </OpsShell>
  );
}
