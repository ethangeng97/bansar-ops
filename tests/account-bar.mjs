// Run against a local build or the public front end. Every Auth and Data API call is intercepted.
import assert from "node:assert/strict";
import process from "node:process";
import { chromium } from "playwright";

const base = new URL(process.env.OPS_TEST_URL || "http://127.0.0.1:4187/");
const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE, channel: process.env.BROWSER_CHANNEL || undefined });
const errors = [];
const button = (el, name) => el.getByRole("button", { name, exact: true });
const bar = p => p.locator(".oa-bar");
const pane = p => p.locator(".oa-panel");
async function fixture(role, width) {
  const ctx = await browser.newContext({ viewport: {width, height: 820}, serviceWorkers: "block" });
  const user = { id: "test-" + role, email: role + "@example.test" };
  const profile = { id:user.id, role, active:true, display_name: "测试用户", full_name:"旧名称" };
  const state = { companyReads:0, noticeReads:0, passwordWrites:0, failMark:false, failRead:false, failCompany:false, requests:[], password:"fixture-current",
    notices: [1,2,3].map(id => ({ id, shipment_id: "shipment-"+id, summary: "测试异动 "+id, created_at:"2026-12-08T05:00:00Z", shipment:{order_no:"TEST-"+id} })) };
  ctx.on("page", p => { p.setDefaultTimeout(8000); p.on("pageerror", e => errors.push(e.message)); });
  await ctx.route("**/*", async route => {
    const req = route.request(), u = new URL(req.url()), method = req.method();
    if (u.origin === base.origin && method === "GET") return route.continue();
    if (u.hostname !== "pewdvheoaqofmzwhwwvu.supabase.co") return route.abort();
    const endpoint = u.pathname.split("/").at(-1);
    state.requests.push([method, endpoint]);
    let body = [], status = 200;
    if (endpoint === "token") {
      if (req.postDataJSON().password !== state.password || req.postDataJSON().email !== user.email) { status=400; body={message:"Invalid login credentials"}; }
      else body = { access_token:"fixture-session", refresh_token:"fixture-refresh", user };
    } else if (endpoint === "user" && method === "PUT") {
      assert.equal(req.postDataJSON().current_password, state.password); state.password = req.postDataJSON().password;
      state.passwordWrites++; body = user;
    } else if (endpoint === "ops_my_profile") body = [profile];
    else if (endpoint === "roles" && role === "restricted") body = [{key: role, label:"单证查看", page_access:[], is_internal:false}];
    else if (endpoint === "portal_stats") body = {sop_untouched:{}};
    else if (endpoint === "company_settings") {
      state.companyReads++;
      assert.equal(u.searchParams.get("id"), "eq.1");
      assert.ok(!u.searchParams.get("select").includes("*"));
      if (state.failCompany) {status=503;body={message:"offline"};}
      else body = [{name_zh:"测试公司抬头", name_en:"Fixture Company", address_zh:"测试地址", tel:"1234567", email:"info@example.test"}];
    } else if (endpoint === "shipment_notifications") {
      if (method === "GET") {
        state.noticeReads++;
        if (state.failRead) {status=503;body={message:"offline"};} else body=state.notices;
      } else if (method === "PATCH") {
        const payload = req.postDataJSON();
        assert.equal(payload.resolved_by,user.id);
        if (state.failMark) {status=403;body={message:"denied"};} else {
          const ids=u.searchParams.get("id").match(/\d+/g).map(Number);
          body = state.notices.filter(n=>ids.includes(n.id)).map(n=>({id:n.id}));
          state.notices=state.notices.filter(n=>!ids.includes(n.id));
          if (state.incoming) { state.notices.push(state.incoming); state.incoming=null; }
        }
      }
    } else if (endpoint === "shipments") body = u.searchParams.get("id") === "eq.shipment-3" ? [{id:"shipment-3",order_no:"TEST-3",shipment_type:"FCL"}] : [];
    return route.fulfill({status, contentType:"application/json", body:JSON.stringify(body)});
  });
  const p = await ctx.newPage();
  await p.goto(base.href);
  await p.locator("input[name=email]").fill(user.email);
  await p.locator("input[type=password]").fill(state.password);
  await button(p,"登录 / Sign in").click(); if (role==="customer") await p.getByRole("heading",{name:"Customer workspace"}).waitFor();
  else if (role==="restricted") await p.getByText("无权访问",{exact:true}).waitFor();
  else await p.getByRole("heading",{name:"经营看板"}).waitFor();
  return {ctx,p,state};
}
const openUser = p => button(bar(p),"我的账号 · 测试用户").click();
async function closePanel(p) { await p.keyboard.press("Escape"); await pane(p).waitFor({state:"hidden"}); }
try {
  const {ctx,p,state} = await fixture("admin",1440);
  await openUser(p); await pane(p).getByText("admin@example.test").waitFor();
  await button(pane(p),"修改密码").click();
  const fillPasswords = async (current,next,repeat) => {
    await pane(p).getByLabel("当前密码").fill(current); await pane(p).getByLabel("新密码",{exact:true}).fill(next);
    await pane(p).getByLabel("确认新密码").fill(repeat); await button(pane(p),"保存新密码").click();
  };
  await fillPasswords("wrong","fixture-updated","different"); await p.getByRole("alert").filter({hasText:"不一致"}).waitFor();
  await fillPasswords("wrong","fixture-updated","fixture-updated"); await p.getByRole("alert").filter({hasText:"当前密码不正确"}).waitFor();
  assert.equal(state.passwordWrites,0);
  await fillPasswords("fixture-current","fixture-updated","fixture-updated"); await pane(p).getByText(/密码已修改/).waitFor(); assert.equal(state.passwordWrites,1);
  await closePanel(p); assert.equal(await button(bar(p),"我的账号 · 测试用户").evaluate(e => e === document.activeElement),true);

  state.failCompany=true; await button(bar(p),"BS（NB）GJ").click();
  await pane(p).getByRole("alert").waitFor(); state.failCompany=false; await button(pane(p),"重试").click(); await pane(p).getByText("测试公司抬头").waitFor();
  await ctx.grantPermissions(["clipboard-read","clipboard-write"],{origin:base.origin});
  await button(pane(p),"复制公司抬头").click(); await pane(p).getByText("已复制公司抬头。").waitFor();
  assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),"测试公司抬头");
  await p.getByRole("heading",{name:"经营看板"}).click(); await pane(p).waitFor({state:"hidden"});
  await button(p,"收起 / 展开左侧面板").click(); await button(p,"模块").click(); await button(p,"收起导航").click();
  await p.getByRole("heading",{name:"操作导航"}).waitFor();
  await button(bar(p),"我的工作台 · 管理员").click(); await pane(p).getByRole("link",{name:/经营看板/}).click();
  await p.getByRole("heading",{name:"经营看板"}).waitFor();
  await button(bar(p),"我的工作台 · 管理员").click(); await pane(p).getByRole("link",{name:/用户角色管理/}).click();
  await p.getByText("用户角色管理",{exact:true}).waitFor(); await p.goBack(); await bar(p).waitFor();
  await button(bar(p),"简体中文").click(); await button(pane(p),"English").click(); await pane(p).getByRole("heading",{name:"Header language"}).waitFor();
  await p.reload(); await button(bar(p),"English").waitFor(); await button(bar(p),"English").click(); await button(pane(p),"简体中文").click(); await closePanel(p);
  state.failRead=true; await button(bar(p),"船司轨迹异动").click(); await pane(p).getByRole("alert").waitFor(); state.failRead=false;
  await button(pane(p),"重新读取").click(); await pane(p).getByRole("alert").waitFor({state:"hidden"});
  state.failMark=true; await button(pane(p),"标为已处理").first().click(); await pane(p).getByText(/处理失败/).waitFor();
  assert.equal(await pane(p).locator("li").count(),3);
  state.failMark=false; await button(pane(p),"标为已处理").first().click(); await pane(p).getByText("测试异动 1",{exact:true}).waitFor({state:"hidden"});
  await pane(p).getByRole("link",{name:"测试异动 3"}).click(); await p.getByRole("heading",{name:"TEST-3",exact:true}).waitFor();
  await button(bar(p),"船司轨迹异动").click(); await pane(p).getByText("测试异动 3",{exact:true}).waitFor();
  state.incoming = {id:4,summary:"新增异动",created_at:"2026-12-09T05:00:00Z"};
  await button(pane(p),"处理本页全部").click(); await pane(p).getByText("新增异动",{exact:true}).waitFor(); await button(pane(p).getByRole("listitem").filter({hasText:"新增异动"}),"标为已处理").click();
  await pane(p).getByText("暂无未处理异动。").waitFor();
  await closePanel(p); await bar(p).getByRole("link",{name:"官网询盘"}).click(); await p.getByRole("heading",{name:"官网询盘"}).waitFor();
  await button(bar(p),"退出").click(); await button(p,"登录 / Sign in").waitFor(); await ctx.close();
  console.log("PASS desktop account, password, organization, roles, language, alerts, enquiries and logout");

  for (const role of ["operator","customer","restricted"]) {
    const {ctx,p,state}=await fixture(role,390);
    if (role !== "operator") {
      await p.goto(base.href+"#/partners");
      await p.getByText(role==="customer" ? "Customer workspace" : "无权访问",{exact:true}).waitFor();
      assert.equal(await bar(p).count(),0);
      assert.equal(state.noticeReads,0);
      await ctx.close(); console.log("PASS external isolation",role); continue;
    }
    await openUser(p);
    await button(pane(p),"公司资料").click(); await pane(p).getByText("测试公司抬头").waitFor();
    const box=await pane(p).boundingBox(); assert.ok(box.x>=0 && box.x+box.width<=390); await closePanel(p);
    await openUser(p); await button(pane(p),"我的工作台").click();
    assert.equal(await pane(p).getByRole("link",{name:/用户角色管理/}).count(),0);
    assert.equal(await pane(p).getByRole("link",{name:/官网询盘/}).count(),role==="operator"?1:0);

    await closePanel(p);

    if (role==="operator") {
      await openUser(p); await button(pane(p),"顶栏语言").click(); await button(pane(p),"English").click(); await closePanel(p);
      await p.goto(base.href+"#/partners"); await p.locator(".tms-tb .oa-bar").waitFor();
      await button(bar(p),"My account · 测试用户").click(); await pane(p).getByText("operator@example.test").waitFor();
      await button(pane(p),"My workspace").click(); const popup=p.waitForEvent("popup");
      await pane(p).getByRole("link",{name:/Shipments/}).click(); const dest=await popup; await dest.waitForURL(/sea_export/); await dest.close();
      assert.match(p.url(),/partners/); await button(bar(p),"Close").click(); await p.getByRole("heading",{name:"经营看板"}).waitFor();
    }
    await ctx.close(); console.log("PASS mobile", role);
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
