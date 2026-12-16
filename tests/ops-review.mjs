// All API calls intercepted, including on a live static deployment.
import assert from "node:assert/strict";
import process from "node:process";
import { chromium } from "playwright";
const base = new URL(process.env.OPS_TEST_URL || "http://127.0.0.1:4193/");
const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,channel:process.env.BROWSER_CHANNEL});
const errors=[];
const b=(p,name)=>p.getByRole("button",{name,exact:true});
const shot=async(p,name)=>{ if(process.env.OPS_SHOTS) await p.screenshot({path:process.env.OPS_SHOTS+"/"+name+".png"}); };
async function fixture(role,hash,width=1120) {
  const ctx=await browser.newContext({viewport:{width,height:850},serviceWorkers:"block"});
  const p=await ctx.newPage();
  p.setDefaultTimeout(6000);
  p.on("pageerror",e=>errors.push(e.message));
  const calls=[];
  const user={id:"account",email:"test@example.test"};
  const customer=role==="customer", staff=role==="admin";
  const profile={...user,role,active:role!=="disabled",display_name:customer?"Amy":"李倩",company_name:customer?"Harbor Retail":"海创五金"};
  const file={path:"fixture/sample.pdf",name:customer?"HBL-V2.pdf":"报关草单-V2.pdf"};
  const draft={id:"task",current:true,state:"pending",kind:customer?"hbl":"customs",number:2,due:"2026-12-18T04:00:00Z",files:[file]};
  const r={part:"ticket",id:"ticket",po:"PO-7612",order:"BS2612051-1",supplier:"Jiahe Textiles",master:"BS2612051",containers:"TCLU3650124",
    qc:"QC Approved",fee:"partial",booked:true,released:true,pol:"Ningbo",pod:"Felixstowe",vessel:"PACIFIC BAY",voyage:"026W",
    etd:"2026-12-18",eta:"2027-01-23",hasHbl:true,hbl:"BNGB261202",factory:"factory",buyer:"buyer",revision:2,
    docs:customer ? [{kind:"pack",state:"received",current:true,number:1},{kind:"customs",state:"approved",current:true,number:1},draft] : [draft]};
  const extra={...r,id:"other",part:"other",po:"PO-7615",order:"BS2612051-2",supplier:"Yuanhe Lighting",qc:"Under Review",fee:"verifying",docs:[]};
  const accounts=[{id:"factory",name:"海创工厂 · 张三",role:"supplier"},{id:"buyer",name:"Harbor Retail · Amy",role:"customer"}];
  await ctx.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===base.origin && req.method()==="GET") return route.continue();
    if(url.hostname!=="pewdvheoaqofmzwhwwvu.supabase.co") return route.abort();
    const endpoint=url.pathname.split("/").at(-1);
    calls.push(endpoint);
    let body=[];
    if(endpoint==="token") body={access_token:"fixture",refresh_token:"fixture-refresh",user};
    if(endpoint==="ops_my_profile") body=role==="missing" ? [] : [profile];
    if(endpoint==="ops_review_board") body={rows:[r,extra],accounts:staff?accounts:[]};
    if(endpoint==="sample.pdf") return route.fulfill({contentType:"application/pdf",body:"test"});
    if(endpoint==="shipments" && staff) body=[{id:"master",order_no:"BS2612051",shipment_type:"Console",vessel:r.vessel,voyage:r.voyage,pol:r.pol,lifecycle:"处理中"}];
    if(endpoint==="ops_review_change") {
      const {action,payload}=req.postDataJSON();
      assert.equal(payload.part,"ticket");
      if(action==="decide") {
        assert.equal(payload.version,"task");
        Object.assign(draft,{state:payload.decision,by:profile.display_name,decided:draft.due,feedback:payload.feedback});
      } else {
        assert.equal(action,"publish");assert.equal(payload.kind,"pack");
        assert.equal(payload.files.length,2);r.revision++;r.docs.push({kind:"pack",current:true,state:"received",number:1,files:payload.files,id:"pack"});
      }
      body="task";
    }
    return route.fulfill({contentType:"application/json",body:JSON.stringify(body)});
  });
  await p.goto(new URL(hash,base).href);
  await p.locator("input[name=email]").fill(user.email);
  await p.locator("input[type=password]").fill("fixture");
  await b(p,"登录 / Sign in").click();
  return {p,ctx,calls};
}
try {
  for (const role of ["customer","supplier"]) {
    const en=role==="customer";
    const {ctx,p,calls}=await fixture(role,en?"#/bills":"#/review/task",en?1120:390);
    const approve=b(p,en?"Approve draft":"确认本版本");
    await approve.waitFor();
    assert.ok(await approve.isDisabled());
    assert.equal(await p.locator(".oa-bar").count(),0);
    assert.ok(calls.every(c=>["token","ops_my_profile","ops_review_board"].includes(c)));
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    if (en) {
      await p.getByText("Partly paid").waitFor();
      assert.doesNotMatch(await p.locator("body").innerText(),/[\u4e00-\u9fff]/);
      await shot(p,"customer");
      await p.setViewportSize({width:375,height:820});
      await shot(p,"customer-mobile");
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await b(p,"Pending (1)").click();
      const dl=p.waitForEvent("download"); await b(p,"↓ HBL-V2.pdf").click(); await dl;
      await p.getByRole("checkbox").check();
      await approve.click();await p.getByText("Draft approved.").waitFor();
    } else {
      await shot(p,"factory");
      await b(p,"要求修改").click();
      assert.ok(await b(p,"提交修改意见").isDisabled());
      await p.locator("textarea").fill("请改毛重");
      await b(p,"提交修改意见").click();
      await p.getByText("修改意见已提交。").waitFor(); await p.getByText("请改毛重").waitFor();
    }
    assert.equal(calls.filter(c=>c==="ops_review_change").length,1);
    await p.goto(base.href+"#/review/old");
    await p.getByText(en?/superseded/:/版本已失效/).waitFor(); assert.equal(await approve.count(),0);
    await ctx.close();console.log("PASS",role);
  }
  for(const role of ["missing","disabled"]) {
    const {ctx,p,calls}=await fixture(role,"#/sea_export");
    await p.getByText(/账号不可用/).waitFor();
    assert.equal(calls.includes("shipments"),false);
    await ctx.close();
  }
  const {ctx,p}=await fixture("admin","#/sea_export?id=master",1380);
  await p.getByText("单证核对",{exact:true}).click();
  await p.getByText("BS2612051-1",{exact:true}).click();
  await b(p,"复制核对链接").waitFor();
  await shot(p,"staff");
  p.on("dialog",d=>d.accept());
  await p.locator('input[aria-label="工厂报关资料"]').setInputFiles(["a.pdf","b.pdf"].map(name=>({name,mimeType:"application/pdf",buffer:Buffer.from("test")})));
  await b(p,"上传整套资料").click();
  await p.getByText("工厂报关资料 V1",{exact:true}).waitFor();
  await p.getByText("SOP 进度",{exact:true}).click();
  await p.locator(".rv-staff").getByText("验货通过").waitFor();
  await shot(p,"sop");
  await ctx.close();
  assert.deepEqual(errors,[]);
  console.log("PASS staff upload, SOP and disabled accounts");
} finally { await browser.close(); }
