-- Disposable local PostgreSQL only. psql -X -d empty_local_db -f tests/ops-review.sql
\set ON_ERROR_STOP on
begin;
create role authenticated;
create role anon;
create schema storage;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select md5(current_setting('test.user'))::uuid $$;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text,owner_id text,primary key(bucket_id,name));
alter table storage.objects enable row level security;
create table public.customers(id uuid,name text);
create table public.user_profiles(id uuid primary key,role text,customer_id uuid,active boolean,display_name text,full_name text,company_name text,email text);
create view public.user_profiles_view as select * from public.user_profiles;
create function public.current_user_role() returns text language sql stable as $$ select role from public.user_profiles where id=auth.uid() $$;
create function public.current_user_overseas_agent_name() returns text language sql stable as $$ select 'agent'::text $$;
create table public.shipments(id uuid primary key,shipment_type text default 'Console',order_no text,parent_id uuid,
  vessel text default 'SEA',voyage text default '26E',pol text default 'CN',pod text,created_at timestamptz default now(),
  overseas_agent text,customer text,customer_po text,supplier text,po text,hbl_no text,hbl_status text,mbl_no text,
  booking_no text,mbl_status text,finance_status text,lifecycle text,atd date,etd date,eta date,atd_carrier date,
  etd_carrier date,eta_carrier date,space_status text,booking_confirmed_at timestamptz,space_released_at timestamptz,
  qc_status text,has_hbl boolean,container_no text,internal_note text default 'sensitive');
create table public.cargo_items(shipment_id uuid,container_no text);
create table public.shipment_containers(shipment_id uuid,container_no text);
create table public.spot_booking_cancellations(shipment_id uuid,created_at timestamptz);
do $$ declare rel text; begin
  foreach rel in array array['shipment_attachments','shipment_documents','shipment_notifications','shipments_audit',
     'audit_logs','container_items','containers','loading_details','notes','quotes','charges','bills','invoices'] loop
    execute format('create table public.%I(id uuid)',rel);
  end loop;
end $$;
alter table public.shipments enable row level security;
create policy legacy on public.shipments using (true);
grant usage on schema auth,storage,public to authenticated;
grant select on public.shipments,public.user_profiles to authenticated;
grant select,insert,update,delete on storage.objects to authenticated;
\ir ../migrations/046_shipment_review_workspace.sql
\ir ../migrations/047_review_policy_lookup.sql
insert into public.customers values(md5('co')::uuid,'Company');
insert into public.user_profiles select md5(account)::uuid,role,md5('co')::uuid,true,account,null,null,account||'@test'
 from (values('agent','overseas_agent'),('op','operator'),('buyer','customer'),('other','customer'),('fac','supplier'),('fac2','supplier')) u(account,role);
insert into public.shipments(id,order_no,booking_no,overseas_agent) values
 (md5('M')::uuid,'M','A',null),(md5('A')::uuid,'M-1','A','agent'),
 (md5('N')::uuid,'N','B',null),(md5('B')::uuid,'N-1','B',null);
update public.shipments set space_released_at=now(),space_status='Booked' where order_no='M';
insert into public.spot_booking_cancellations values(md5('M')::uuid,now());
set local role authenticated;
do $$
declare sid uuid := md5('A')::uuid; master uuid:=md5('M')::uuid; prop jsonb; report jsonb;
  path text; doc uuid; old_doc uuid; other_part uuid; rev int:=0; item text;
begin
  perform set_config('test.user','op',true);
  report:=public.ops_review_board(master,false);
  assert jsonb_array_length(report->'rows')=1 and jsonb_array_length(report->'accounts')=4;
  assert report#>>'{rows,0,released}'='false';
  assert jsonb_array_length(public.ops_review_board(master,true)->'rows')=2;
  prop:=jsonb_build_object('buyer',md5('buyer')::uuid,'factory',md5('fac')::uuid,'fee','partial');
  perform public.ops_review_change(sid,rev,'settings',prop); rev:=rev+1;
  other_part:=public.ops_review_change(sid,rev,'add','{"label":"Second factory"}'); rev:=rev+1;
  perform public.ops_review_change(sid,rev,'settings',prop||jsonb_build_object('part',other_part,'factory',md5('fac2')::uuid)); rev:=rev+1;
  foreach item in array array['pack','customs','hbl','customs','pack'] loop
    path:=auth.uid()||'/'||sid||'/'||gen_random_uuid()||'.pdf';
    insert into storage.objects values('ops-review',path,auth.uid()::text);
    doc:=public.ops_review_change(sid,rev,'publish',jsonb_build_object('kind',item,'files',
      jsonb_build_array(jsonb_build_object('path',path,'name',item||'.pdf'))));
    rev:=rev+1;
    if rev=5 then
      old_doc:=doc;
      perform set_config('test.user','fac2',true);
      assert (select count(*) from storage.objects)=0;
      assert jsonb_array_length(public.ops_review_board()->'rows')=1;
      begin
        perform public.ops_review_change(sid,null,'decide',jsonb_build_object('version',doc,'decision','approved'));
        raise exception 'cross factory decision';
      exception when raise_exception then assert sqlerrm='review unavailable'; end;
      perform set_config('test.user','fac',true);
      assert (select count(*) from storage.objects)=1;
      assert (select count(*) from public.shipments)=0;
      assert public.ops_review_board()::text !~ '"fee"|buyer|sensitive|pack.pdf';
      perform public.ops_review_change(sid,null,'decide',jsonb_build_object('version',doc,'decision','approved')); rev:=rev+1;
      begin
        perform public.ops_review_change(sid,null,'decide',jsonb_build_object('version',doc,'decision','changes','feedback','update'));
        raise exception 'double decision';
      exception when raise_exception then assert sqlerrm='review unavailable'; end;
    elsif item='hbl' then
      perform set_config('test.user','other',true);
      assert public.ops_review_board()->'rows'='[]'::jsonb;
      assert (select count(*) from storage.objects)=0;
      perform set_config('test.user','buyer',true);
      report:=public.ops_review_board();
      assert report::text ~ 'partial' and report::text ~ 'hbl.pdf' and report::text !~ 'pack.pdf|customs.pdf|finance|sensitive';
      assert (select count(*) from storage.objects)=1;
      begin
        perform public.ops_review_change(sid,rev,'settings',prop);
        raise exception 'unauthorized edit';
      exception when raise_exception then assert sqlerrm='access denied'; end;
      perform public.ops_review_change(sid,null,'decide',jsonb_build_object('version',doc,'decision','changes','feedback','Correct weight')); rev:=rev+1;
    elsif item='customs' then
      perform set_config('test.user','fac',true);
      assert (select count(*) from storage.objects)=1 and (select name from storage.objects)=path;
      assert public.ops_review_board()::text ~ 'approved';
      begin
        perform public.ops_review_change(sid,null,'decide',jsonb_build_object('version',old_doc,'decision','approved'));
        raise exception 'stale approval';
      exception when raise_exception then assert sqlerrm='review unavailable'; end;
    end if;
    perform set_config('test.user','op',true);
  end loop;
  perform set_config('test.user','fac',true);
  assert (select count(*) from storage.objects)=0;
  perform set_config('test.user','buyer',true);
  assert (select count(*) from storage.objects)=0;
  perform set_config('test.user','op',true);
  assert public.ops_review_board(master,false)::text ~ 'Correct weight';
  perform public.ops_review_change(sid,rev,'revoke','{}'); rev:=rev+1;
  perform set_config('test.user','buyer',true);
  assert public.ops_review_board()->'rows'='[]'::jsonb;
  perform set_config('test.user','op',true);
  path:=auth.uid()||'/'||sid||'/'||gen_random_uuid()||'.pdf';
  insert into storage.objects values('ops-review',path,auth.uid()::text);
  doc:=public.ops_review_change(sid,rev,'stage',jsonb_build_object('kind','hbl','files',
    jsonb_build_array(jsonb_build_object('path',path,'name','new-hbl.pdf')))); rev:=rev+1;
  perform public.ops_review_change(sid,rev,'settings',prop); rev:=rev+1;
  perform set_config('test.user','buyer',true);
  assert public.ops_review_board()::text !~ 'new-hbl.pdf|draft';
  assert (select count(*) from storage.objects)=0;
  perform set_config('test.user','op',true);
  perform public.ops_review_change(sid,rev,'release',jsonb_build_object('kind','hbl','version',doc)); rev:=rev+1;
  perform set_config('test.user','buyer',true);
  assert public.ops_review_board()::text ~ 'new-hbl.pdf';
  assert (select count(*) from storage.objects)=1;
  perform set_config('test.user','op',true);
  perform public.ops_review_change(sid,rev,'settings',prop||jsonb_build_object('buyer',md5('other')::uuid));
  perform set_config('test.user','buyer',true);
  assert (select count(*) from storage.objects)=0;
  assert public.ops_review_board()->'rows'='[]'::jsonb;
  perform set_config('test.user','other',true);
  assert (select count(*) from storage.objects)=0;
  raise notice 'PASS: scoped voyage, multiple factories, payment projection, versions, decisions, revocation and private files';
end $$;
rollback;
