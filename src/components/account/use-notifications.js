import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../../supabase.js";

export function useNotifications(userId, canViewOrders, open) {
  const [rows, setRows] = useState(null);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const writing = useRef(false);
  const load = useCallback(async () => {
    if (!userId || writing.current) return;
    const token = ++serial.current;
    const fields = "id,shipment_id,summary,created_at" + (canViewOrders ? ",shipment:shipments(order_no,mbl_no)" : "");
    const { data, error } = await supabase.from("shipment_notifications").select(fields)
      .eq("is_resolved", false).order("created_at", { ascending: false }).limit(50);
    if (serial.current !== token) return;
    setIssue(error ? "read" : "");
    if (!error) setRows(data);
  }, [userId, canViewOrders]);
  useEffect(() => {
    if (!userId) return;
    const kick = setTimeout(load, 0);
    const timer = setInterval(load, 60000);
    return () => { clearTimeout(kick); clearInterval(timer); };
  }, [load, userId, open]);
  async function resolve(ids) {
    if (!userId || !ids.length || writing.current) return;
    writing.current = true; ++serial.current;
    setBusy(true); setIssue("");
    let refresh = false;
    try {
      const { data, error } = await supabase.from("shipment_notifications")
        .update({ is_resolved: true, resolved_by: userId, resolved_at: new Date().toISOString() })
        .in("id", ids).eq("is_resolved", false).select("id");
      if (error) { setIssue("write"); return; }
      const confirmed = new Set(data.map(r => r.id));
      setRows(items => items?.filter(row => !confirmed.has(row.id)));
      if (ids.some(id => !confirmed.has(id))) setIssue("partial");
      else refresh = true;
    } finally { writing.current = false; setBusy(false); }
    if (refresh) await load();
  }
  return { rows, issue, busy, load, resolve };
}
