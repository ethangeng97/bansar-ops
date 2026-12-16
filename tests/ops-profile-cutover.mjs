import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(process.env.PGLITE_MODULE ? pathToFileURL(process.env.PGLITE_MODULE).href : "@electric-sql/pglite");
const db = new PGlite();
const file = (path) => readFile(new URL(path,import.meta.url), "utf8");
let fixture = (await file("./ops-review.sql")).replace(/^\\set .*$/m,"");
const migrations = Object.fromEntries(await Promise.all(["046_shipment_review_workspace", "047_review_policy_lookup"].map(async name => [name, await file("../migrations/"+name+".sql")])));
for (const name of ["046_shipment_review_workspace","047_review_policy_lookup"]) {
  fixture = fixture.replace("\\ir ../migrations/"+name+".sql", () => migrations[name]);
}
const migration=(await file("../migrations/048_ops_profile_cutover.sql")).replace(/^BEGIN;$/mi,"").replace(/^COMMIT;$/mi,"");
const seed = `
create table auth.users(id uuid primary key,email text);
insert into auth.users select id,email from public.user_profiles;
create function public.internal_roles() returns text[] language sql stable as $$ select array['admin','operator']::text[] $$;
create schema ops_profile_private;
create view ops_profile_private.my_profile with (security_barrier=true) as
  select p.id,p.role,p.full_name,c.name customer_name from public.user_profiles p left join public.customers c on c.id=p.customer_id where p.id=(select auth.uid());
create view public.ops_my_profile with (security_invoker=true) as select * from ops_profile_private.my_profile;
grant select on ops_profile_private.my_profile,public.ops_my_profile to authenticated;
select set_config('test.user','op',true);
create temporary table before_cutover as select ops_review.board(md5('M')::uuid,false) body;
`;
const check = `
do $$ begin
  assert (select body from before_cutover)=ops_review.board(md5('M')::uuid,false);
  assert to_regclass('public.user_profiles_view') is not null;
  assert position('user_profiles_view' in pg_get_functiondef('ops_review.board(uuid,boolean)'::regprocedure))=0;
  assert not has_table_privilege('authenticated','auth.users','SELECT');
  assert not has_schema_privilege('authenticated','ops_profile_private','USAGE');
  assert not has_table_privilege('anon','public.ops_my_profile','SELECT');
end $$;
set local role authenticated;
do $$ begin
  perform set_config('test.user','op',true);
  assert (select count(*) from public.ops_my_profile)=1;
  assert (select active and display_name='op' from public.ops_my_profile);
  perform set_config('test.user','buyer',true);
  assert (select count(*) from public.ops_my_profile where display_name='op')=0;
  assert (select customer_name='Company' from public.ops_my_profile);
  assert coalesce(jsonb_array_length(public.ops_review_board()->'accounts'),0)=0;
end $$;
reset role;
`;
fixture=fixture.replace("set local role authenticated;", () => seed+"\n"+migration+"\n"+check+"\nset local role authenticated;");
try {
  await db.exec(fixture);
  assert.ok(true);
  console.log("PASS: self-profile isolation, grants, board output parity, and existing staff/customer/supplier review scenarios");
} catch (error) {
  console.error(error.message, error.where || "", error.detail || "");
  process.exitCode=1;
} finally { await db.close(); }
