// A combined HBL is a presentation-only snapshot. Never persist its aggregation.
const clean = value => String(value ?? "").trim();
const key = value => clean(value).toUpperCase().replace(/\s+/g, " ");
export const consoleParent = bill => bill?.shipment_type === "Console"
  ? (clean(bill.order_no).match(/^(.+)-\d+$/)?.[1] || "")
  : "";

const booking = bill => key(bill.mbl_no || bill.booking_no);
const sameGroup = (anchor, bill) => {
  const parent = consoleParent(anchor);
  if (!parent || parent !== consoleParent(bill) || !booking(anchor) || booking(anchor) !== booking(bill)) return false;
  if (anchor.parent_id && bill.parent_id && anchor.parent_id !== bill.parent_id) return false;
  if (anchor.customer_id || bill.customer_id) {
    if (!anchor.customer_id || anchor.customer_id !== bill.customer_id) return false;
  } else if (!key(anchor.customer) || key(anchor.customer) !== key(bill.customer)) return false;
  return ["pol", "pod", "vessel", "voyage"].every(field =>
    !key(anchor[field]) || !key(bill[field]) || key(anchor[field]) === key(bill[field]));
};

const equipment = value => key(value).replace(/['’\s]/g, "").replace(/HQ$/, "HC");
const positive = value => clean(value) !== "" && Number.isFinite(Number(value)) && Number(value) > 0;
function checkedRows(bill, items) {
  const rows = items.filter(row => row.shipment_id === bill.id);
  if (!rows.length || rows.some(row =>
    !clean(row.product_name_en) || !Number.isInteger(Number(row.qty)) || !positive(row.qty)
    || !positive(row.gross_weight) || !positive(row.volume) || !key(row.package_unit))) return null;
  const first = rows[0];
  const box = key(first.container_no);
  const seal = key(first.seal_no);
  const type = equipment(first.container_type);
  const unit = key(first.package_unit);
  if (!/^[A-Z]{4}\d{7}$/.test(box) || !seal || !/^\d{2}[A-Z]{2,3}$/.test(type)) return null;
  if (rows.some(row => key(row.container_no) !== box || key(row.seal_no) !== seal
    || equipment(row.container_type) !== type || key(row.package_unit) !== unit)) return null;
  return { rows, box, seal, type, unit };
}

export function combinedHblCandidates(anchor, siblings, items) {
  const primary = checkedRows(anchor, items);
  if (!primary || !consoleParent(anchor) || !clean(anchor.hbl_no) || !booking(anchor)
    || (!key(anchor.customer) && !anchor.customer_id)) return [];
  const seen = new Set([anchor.id]);
  const candidates = [];
  for (const bill of siblings) {
    if (!bill?.id || seen.has(bill.id) || !sameGroup(anchor, bill)) continue;
    const part = checkedRows(bill, items);
    if (!part || ["box", "seal", "type", "unit"].some(field => part[field] !== primary[field])) continue;
    seen.add(bill.id);
    candidates.push({ bill, ...part });
  }
  return [{ bill: anchor, ...primary }, ...candidates.sort((a, b) =>
    a.bill.order_no.localeCompare(b.bill.order_no, undefined, { numeric: true }))];
}

const fmtPo = value => {
  const po = clean(value);
  return !po || /^PO[-\s]/i.test(po) ? po : "PO-" + po;
};

export function buildCombinedHbl(anchor, siblings, items, selectedIds) {
  const ids = new Set(selectedIds);
  if (!ids.has(anchor.id) || ids.size < 2) return null;
  const parts = combinedHblCandidates(anchor, siblings, items).filter(part => ids.has(part.bill.id));
  if (parts.length !== ids.size) return null;
  const [first] = parts;
  const cargo = parts.flatMap(({ bill, rows, box, seal, type, unit }) =>
    rows.map(row => ({ ...row, container_no: box, seal_no: seal, container_type: type,
      package_unit: unit, documentPo: fmtPo(bill.po) })));
  return {
    cargo,
    container: { container_no: first.box, seal_no: first.seal,
      container_size: first.type.slice(0, 2), container_type: first.type.slice(2), qty: 1 },
    sources: parts.map(({ bill }) => bill),
  };
}
