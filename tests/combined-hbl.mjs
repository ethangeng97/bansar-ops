import assert from "node:assert/strict";
import { chromium } from "playwright";
import { buildCombinedHbl, combinedHblCandidates } from "../src/lib/combined-hbl.js";

const refs = ["A", "B", "C", "D", "E"];
const bills = refs.map((id, i) => ({
  id, shipment_type: "Console", order_no: "TEST-" + (i + 1), booking_no: "FIXTURE", mbl_no: "FIXTURE",
  customer: id === "D" ? "OTHER SUPPLIER" : "FIXTURE SUPPLIER", hbl_no: "FIXTURE-" + id, po: "PO-" + id,
  pol: "NINGBO", pod: "LONDON GATEWAY", vessel: "FIXTURE VESSEL", voyage: "001W",
  etd: "2099-12-18", shipper: "ANCHOR SHIPPER", consignee: "ANCHOR CONSIGNEE",
}));
const cargo = [[100,1870,5.18],[1070,3210,25.07],[141,2326.5,12.843],[180,1535.4,19.746],[99,999,9]]
  .map(([qty,gross_weight,volume],i) => ({
    id: "cargo-" + i, shipment_id: refs[i], product_name_en: "FIXTURE PRODUCT " + refs[i],
    qty,gross_weight,volume,package_unit:"CARTONS", container_type:i===1?"40HQ":"40HC",
    container_no:i===4?"TEST7654321":"TEST1234567", seal_no:"FIXTURE-SEAL",
  }));

const a = bills[0];
const before = structuredClone({bills,cargo});
assert.deepEqual(combinedHblCandidates(a,bills,cargo).map(p => p.bill.id),["A","B","C"]);
for (const bad of [["A","D"],["A","E"],["B","C"],["A"],["A","BOGUS"]]) {
  assert.equal(buildCombinedHbl(a,bills,cargo,bad),null);
}
for (const change of [{seal_no:"OTHER"},{product_name_en:""},{volume:null},{package_unit:"PALLETS"}]) {
  const broken = cargo.map(row => row.shipment_id === "B" ? {...row,...change} : row);
  assert.equal(buildCombinedHbl(a,bills,broken,["A","B","C"]),null);
}
const good = buildCombinedHbl(a,bills,cargo,["C","A","B"]);
assert.deepEqual(good.cargo.map(row=>row.documentPo),["PO-A","PO-B","PO-C"]);
assert.equal(good.container.container_no,"TEST1234567");
assert.equal(good.cargo.reduce((n,row)=>n+row.qty,0),1311);
assert.equal(good.cargo.reduce((n,row)=>n+row.gross_weight,0),7406.5);
assert.equal(good.cargo.reduce((n,row)=>n+row.volume,0).toFixed(3),"43.093");
assert.deepEqual({bills,cargo},before);
if (process.argv.includes("--unit-only")) {
  console.log("Combined HBL data tests passed.");
  process.exit(0);
}

// Test the real system draft entry with all Auth/Data requests intercepted.
const base = new URL(process.env.OPS_TEST_URL || "http://127.0.0.1:4187/");
const browser = await chromium.launch({ executablePath:process.env.BROWSER_EXECUTABLE||undefined });
const ctx = await browser.newContext({ acceptDownloads:true });
const calls = [];
const errors = [];
try {
  await ctx.route("**/*",async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin===base.origin) return route.continue();
    if(url.hostname!=="pewdvheoaqofmzwhwwvu.supabase.co") return route.abort();
    const endpoint=url.pathname.split("/").at(-1);
    const eq=(field)=>url.searchParams.get(field)?.replace(/^eq\./,"");
    calls.push([req.method(),endpoint]);
    let body=[];
    if(endpoint==="token") body={access_token:"fixture",refresh_token:"fixture-refresh",user:{id:"test",email:"tester@example.test"}};
    if(endpoint==="user_profiles_view") body=[{id:"test",role:"admin",active:true,display_name:"Fixture"}];
    if(endpoint==="company_settings") body=[{name_en:"Fixture company", stamp_url:base.href+"fixture-stamp.png"}];
    if(endpoint==="shipments") body=url.searchParams.has("id")?bills.filter(b=>b.id===eq("id")):
      url.searchParams.get("order_no")?.startsWith("like.")?bills:[{atd:null,etd:a.etd}];
    if(endpoint==="cargo_items") body=url.searchParams.get("shipment_id")?.startsWith("in.")
      ? cargo.filter(row=>url.searchParams.get("shipment_id").includes(row.shipment_id))
      : cargo.filter(row=>row.shipment_id===eq("shipment_id"));
    return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(body)});
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on("pageerror",error=>errors.push(error.message));
  const button = name=>p.getByRole("button",{name,exact:true});
  await p.addInitScript(() => localStorage.setItem("ff_session_v2", JSON.stringify({
    access_token: "fixture", refresh_token: "fixture-refresh", user: { id: "test", email: "tester@example.test" },
  })));
  await p.goto(base.href+"#/docs/draft_bl/A?bl=hbl");
  await button("按分票合并出核对件").waitFor();
  const front = p.locator(".hbl-page").first();
  assert.match(await front.innerText(),/100 CARTONS/);
  await button("按分票合并出核对件").click();
  const b = p.getByRole("checkbox",{name:/FIXTURE-B/});
  const c = p.getByRole("checkbox",{name:/FIXTURE-C/});
  await b.check();
  await c.check();
  assert.equal(await p.getByRole("checkbox",{name:/FIXTURE-[DE]/}).count(),0);
  await button("预览合并核对件").click();
  const view = await front.innerText();
  for(const pattern of [/1311 CARTONS/,/7406\.500/,/43\.093/,/PO-A/,/PO-B/,/PO-C/,/FIXTURE-A/,/ANCHOR SHIPPER/,/TEST1234567/]) assert.match(view,pattern);
  assert.doesNotMatch(view,/FIXTURE PRODUCT [DE]|PO-[DE]|SHIPPED ON BOARD:\s*18 DEC 2099/);
  assert.equal(await front.getByAltText("stamp").count(),0);
  assert.equal(await button("下载 SI 格式 Excel").count(),0);
  const downloadPromise=p.waitForEvent("download");
  await button("下载 HTML").click();
  const downloaded=await downloadPromise;
  assert.match(downloaded.suggestedFilename(),/FIXTURE-A\+HBL_DRAFT_COMBINED\.html$/);
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(await downloaded.path(),"utf8");
  assert.match(html,/PO-C/);
  assert.doesNotMatch(html,/PO-D|SHIPPED ON BOARD: 18 DEC 2099/);
  const excelPromise=p.waitForEvent("download",{timeout:30000});
  await button("下载 Excel").click();
  const excel=await excelPromise;
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(await excel.path());
  const text = [];
  workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => text.push(cell.text))));
  assert.match(text.join("\n"),/PO-C/);
  assert.doesNotMatch(text.join("\n"),/PO-D|SHIPPED ON BOARD: 18 DEC 2099/);
  await button("返回单票核对件").click();
  assert.match(await front.innerText(),/100 CARTONS/);
  assert.doesNotMatch(await front.innerText(),/PO-B/);
  assert.equal(calls.filter(([method,endpoint])=>method!=="GET" && endpoint!=="token").length,0);
  assert.deepEqual(errors,[]);
  console.log("Combined HBL tests passed (native draft, export and zero data writes).");
} catch (error) {
  console.error({ calls, errors, page: (await ctx.pages()[0]?.locator("body").innerText())?.slice(0, 1200) });
  throw error;
} finally {
  await ctx.close();
  await browser.close();
}
