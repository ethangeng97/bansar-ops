import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../supabase.js";

export const docNames = {
  pack: ["工厂报关资料", "Supplier documents"],
  customs: ["报关单草单", "Customs draft"],
  hbl: ["HBL 确认件", "HBL draft"],
};
export const fees = {
  unknown: ["待核实", "Not confirmed", "muted"],
  unpaid: ["未付款", "Unpaid", "wait"],
  partial: ["部分付款", "Partly paid", "wait"],
  verifying: ["到账核实中", "Verifying", "wait"],
  paid: ["已付款", "Paid", "ok"],
  na: ["不适用", "N/A", "muted"],
};
const inspection = {
  "QC Approved": ["验货通过", "Passed", "ok"],
  "QC Reject": ["验货未通过", "Failed", "bad"],
  "Under Review": ["审核中", "In review", "wait"],
  "Supplier QC Self": ["工厂自检", "Supplier QC", "muted"],
  "Loading First": ["先装柜", "Loading first", "wait"],
};
const bl = {
  已签单: ["已签发", "Issued", "info"], 已放单: ["已放单", "Released", "ok"],
  已电放: ["已电放", "Telex released", "ok"],
};
export const blStatus = value => bl[value] || ["待签发", "Pending issue", "wait"];
export function progress(r) {
  const cancelled = ["已取消", "Cancelled", "bad"];
  return {
    qc: inspection[r.qc] || ["待验货", "Pending", "wait"],
    fee: fees[r.fee] || fees.unknown,
    booking: r.cancelled ? cancelled : r.booked || r.released ? ["已提交", "Submitted", "ok"] : ["待订舱", "Pending", "wait"],
    space: r.cancelled ? cancelled : r.released ? ["已放舱", "Released", "ok"] : ["待放舱", "Pending", "wait"],
    bl: !r.hasHbl && !r.bl ? fees.na : blStatus(r.bl),
  };
}
export const current = (r, kind) => r.docs.find(d => d.current && d.kind === kind);
export const task = r => r.locked ? null : r.docs.find(d => d.current && d.id && d.state === "pending");
export const done = d => d?.state === "approved" || d?.state === "received";
export const timeText = (iso, en) => iso ? new Date(iso).toLocaleString(en ? "en-GB" : "zh-CN", {
  timeZone: "Asia/Shanghai", day:"2-digit", month: en ? "short" : "2-digit", hour:"2-digit", minute:"2-digit", hour12:false,
}) : "";
export const day = iso => iso ? new Date(iso).toLocaleDateString("en-GB", { timeZone:"Asia/Shanghai", day:"numeric", month:"short", year:"numeric" }) : "—";
export const routeText = r => [r.pol, r.pod].filter(Boolean).join(" → ") || "—";
export const voyageText = r => [r.vessel,r.voyage].filter(Boolean).join(" ") || "—";
export const reviewFiles = supabase.storage.from("ops-review");

export function summarize(rows) {
  const primary = new Map(rows.filter(r => r.part === r.id).map(r => [r.id,r]));
  return rows.map(r => {
    const root = primary.get(r.id) || r;
    const kinds = ["pack", "customs"];
    if (root.hasHbl || current(root,"hbl")) kinds.push("hbl");
    const docs = kinds.map(k => current(k === "hbl" ? root : r,k));
    return {...r, root, kinds, checklist:docs, count:docs.filter(done).length, complete:docs.every(done)};
  });
}

export function useBoard(anchor=null, voyage=false) {
  const [board, setBoard] = useState(null);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    const {data,error} = await supabase.rpc("ops_review_board", {anchor, voyage_scope:voyage});
    if (n !== seq.current) return;
    if (error || !Array.isArray(data?.rows)) { setFailed(true); setBoard(null); return; }
    setBoard({...data, rows:summarize(data.rows)});
    setFailed(false);
  },[anchor,voyage]);
  useEffect(() => {
    const timer = setTimeout(refresh, 0);
    return () => clearTimeout(timer);
  },[refresh]);
  return {board, failed, refresh};
}
export async function changeReview(r, action, payload) {
  const {data, error} = await supabase.rpc("ops_review_change", {sid:r.id,expected:r.revision ?? null,action,payload:{part:r.part,...payload}});
  if (error) throw error;
  return data;
}
