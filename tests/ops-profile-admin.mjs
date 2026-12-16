import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { stripTypeScriptTypes } from "node:module";
const source=await readFile(new URL("../supabase/functions/admin-user-management/index.ts",import.meta.url),"utf8");
const code=stripTypeScriptTypes(source.replace(/^import .*;$/m,""));
const ids=Array.from({length:22},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const profiles=ids.map(id=>({id,role:"operator",active:true}));
let caller, handler, reads, outage;
const supabase = {
  auth: { getUser: async jwt => jwt==="fixture" ? {data:{user:{id:ids[0]}}} : {error:new Error("bad jwt")},
    admin:{getUserById:async id=>{ reads++;return outage ? {error:{status:503}} : {data:{user:{email:id+"@example.test"}}}; }}},
  from: () => {
    let rows=profiles, limit=21;
    const q={select:()=>q,eq:()=>q,single:async()=>({data:caller}),order:()=>q,limit:n=>(limit=n,q),
      gt:(_,id)=>(rows=rows.filter(r=>r.id>id),q),then:ok=>ok({data:rows.slice(0,limit)})};
    return q;
  },
};
vm.runInNewContext(code,{Deno:{serve:f=>{handler=f;},env:{get:()=>"fixture"}},createClient:()=>supabase,Request,Response,console});
const req=(token="fixture",after=null)=>handler(new Request("https://ops.test/admin", {
  method:"POST",headers:{"Authorization":"Bearer "+token},body:JSON.stringify({action:"list",after})}));
reads=0;
assert.equal((await req("invalid")).status,401);
for (const role of ["customer","supplier","operator","overseas_agent","admin"]) {
  caller={role,active:role!=="admin"};
  assert.equal((await req()).status,403);
}
assert.equal(reads,0);
caller={role:"admin",active:true};
const first=await (await req()).json();
assert.equal(first.users.length,20);
assert.equal(first.next,ids[19]);
assert.equal(first.users[0].email,ids[0]+"@example.test");
const second=await (await req("fixture",first.next)).json();
assert.deepEqual(second.users.map(x=>x.id),ids.slice(20));
assert.equal(second.next,null);
outage=true;
assert.equal((await req()).status,502);
console.log("PASS: rejected non-admin/inactive accounts, active-admin pagination, and provider outage");
