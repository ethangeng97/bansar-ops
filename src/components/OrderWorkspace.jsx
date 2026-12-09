export default function OrderWorkspace({ title, section, status, actions, children }) {
  return (
    <>
      <header className="page-head order-heading">
        <div>
          <div className="title-row"><h1>{title}</h1>{status && <span className="order-status">{status}</span>}</div>
          <div className="crumb">海运出口 / <b>{section}</b></div>
        </div>
        {actions && <div className="acts">{actions}</div>}
      </header>
      <div className="tms card order-card">{children}</div>
    </>
  );
}
