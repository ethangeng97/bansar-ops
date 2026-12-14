-- Deliberate per-ticket grants. The legacy commissioning customer can be the
-- factory. Never infer the buyer or the reviewer from a matching company name.
set local lock_timeout = '4s';
create schema ops_review;
revoke all on schema ops_review from public, anon, authenticated;
grant usage on schema ops_review to authenticated;

create table ops_review.tickets (
  shipment uuid primary key references public.shipments(id) on delete cascade,
  buyer uuid, buyer_org uuid,
  loaded date, arrived date,
  revision int not null default 0,
  check ((buyer is null) = (buyer_org is null)),
  check (arrived >= loaded)
);
-- A ticket has one HBL and one or more independent customs declarations.
-- The first declaration uses the shipment id, including before the first save.
create table ops_review.parts (
  id uuid primary key,
  shipment uuid not null references ops_review.tickets on delete cascade,
  label text check (length(label) between 1 and 100),
  factory uuid, factory_org uuid,
  fee text not null default 'unknown' check (fee in ('unknown','unpaid','partial','verifying','paid','na')),
  check ((factory is null) = (factory_org is null)),
  unique (shipment,id)
);
create index review_buyer on ops_review.tickets(buyer);
create index review_factory on ops_review.parts(factory);

create table ops_review.versions (
  id uuid primary key default gen_random_uuid(),
  shipment uuid not null, part uuid not null,
  foreign key (shipment,part) references ops_review.parts(shipment,id) on delete cascade,
  kind text not null check (kind in ('pack','customs','hbl')),
  check (kind <> 'hbl' or shipment=part),
  number int not null, current_version boolean not null default true,
  unique(part,kind,number),
  publisher uuid not null, published_at timestamptz not null default now(),
  recipient uuid, recipient_org uuid, due timestamptz,
  state text not null check (state in ('draft','received','pending','approved','changes')),
  decided_by uuid, decided_name text, decided_at timestamptz,
  feedback text check (length(feedback)<=1500),
  check ((recipient is null) = (recipient_org is null))
);
create unique index one_review_version on ops_review.versions(part,kind) where current_version;
create index review_shipments on ops_review.versions(shipment,part);
create table ops_review.files (
  path text primary key,
  version uuid not null references ops_review.versions on delete cascade,
  name text not null check (length(name) between 1 and 220)
);
create index review_files on ops_review.files(version);
alter table ops_review.tickets enable row level security;
alter table ops_review.parts enable row level security;
alter table ops_review.versions enable row level security;
alter table ops_review.files enable row level security;
revoke all on all tables in schema ops_review from public, anon, authenticated;

-- The retired portal queried entire rows, including internal notes and amounts.
-- A restrictive policy also covers the old permissive name-based policies.
do $$
declare rel text;
begin
  foreach rel in array array['shipments','shipment_attachments','shipment_documents',
    'shipment_containers','shipment_notifications','shipments_audit','audit_logs',
    'cargo_items','container_items','containers','loading_details','notes','quotes',
    'charges','bills','invoices'] loop
    execute format('create policy ops_external_projection on public.%I as restrictive
      for all to authenticated using (
        (select public.current_user_role()) not in (''supplier'',''customer'')
        and (select exists(select 1 from public.user_profiles where id=auth.uid() and active is true))
      )',rel);
  end loop;
end $$;

-- All privileged functions are private and explicitly scoped. Public entry
-- points are invoker wrappers, with no table grants to API clients.
create function ops_review.is_staff() returns boolean language sql stable
security definer set search_path='' as $$
  select exists(select from public.user_profiles where id=auth.uid()
    and active is true and role in ('admin','operator'))
$$;

create function ops_review.may_review(v ops_review.versions) returns boolean
language sql stable security definer set search_path='' as $$
  select v.current_version and v.recipient=auth.uid() and exists (
    select from public.user_profiles u
    join ops_review.tickets t on t.shipment=v.shipment
    join ops_review.parts p on p.id=v.part and p.shipment=t.shipment
    where u.id=auth.uid() and u.active and u.customer_id=v.recipient_org and (
      (v.kind='customs' and u.role='supplier' and p.factory=u.id and p.factory_org=u.customer_id)
      or (v.kind='hbl' and u.role='customer' and t.buyer=u.id and t.buyer_org=u.customer_id)
    )
  )
$$;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('ops-review','ops-review',false,20971520,array['application/pdf','image/jpeg','image/png',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.ms-excel',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword']);

create function ops_review.read_file(object_path text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (
    ops_review.is_staff() or exists (
      select from ops_review.files f join ops_review.versions v on v.id=f.version
      where f.path=object_path and ops_review.may_review(v)
    )
  )
$$;
create policy review_read on storage.objects for select to authenticated
using (bucket_id='ops-review' and ops_review.read_file(name));
-- The retired portal's invoice/voucher paths used the company id alone.
-- They must not expose billing files to a newly provisioned progress account.
create policy ops_external_billing_files on storage.objects as restrictive
for select to authenticated using (
  bucket_id not in ('invoice-files','vouchers') or
  (select public.current_user_role()) not in ('supplier','customer')
);
create policy review_upload on storage.objects for insert to authenticated
with check (bucket_id='ops-review' and (select ops_review.is_staff())
  and split_part(name,'/',1)=(select auth.uid())::text
  and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|xlsx?|docx?)$');
-- No update/delete policy: a reviewed file can never be overwritten.

create function ops_review.change(sid uuid, expected int, action text, payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor public.user_profiles%rowtype;
  s public.shipments%rowtype;
  t ops_review.tickets%rowtype;
  p ops_review.parts%rowtype;
  v ops_review.versions%rowtype;
  pid uuid := coalesce((payload->>'part')::uuid,sid);
  buyer_id uuid := (payload->>'buyer')::uuid;
  factory_id uuid := (payload->>'factory')::uuid;
  co_buyer uuid; co_factory uuid;
  k text := payload->>'kind';
  feedback_text text := nullif(btrim(payload->>'feedback'),'');
  item jsonb;
  result uuid;
begin
  select * into strict actor from public.user_profiles where id=auth.uid() and active;
  if action is distinct from 'decide' and not ops_review.is_staff() then raise exception 'access denied'; end if;
  if action='decide' and not exists (select from ops_review.versions d
    where d.id=(payload->>'version')::uuid and d.shipment=sid and ops_review.may_review(d)) then
    raise exception 'review unavailable';
  end if;

  -- Serialize upload, reassignment and decision. A stale editor never replaces
  -- a colleague's work. Different reviewers may sign independent current files.
  select * into strict s from public.shipments where id=sid for update;
  if action <> 'revoke' and s.lifecycle in ('已关闭','已完结') then raise exception 'order locked'; end if;
  if action='decide' then
    select * into v from ops_review.versions d where d.id=(payload->>'version')::uuid
      and d.shipment=sid and d.state='pending' and ops_review.may_review(d) for update;
    if not found or (payload->>'decision') is null or payload->>'decision' not in ('approved','changes')
      or (payload->>'decision'='changes' and feedback_text is null) then raise exception 'review unavailable'; end if;
    update ops_review.versions set state=payload->>'decision', feedback=feedback_text,
      decided_by=actor.id, decided_name=coalesce(actor.display_name,actor.full_name,actor.id::text),
      decided_at=now() where id=v.id;
    update ops_review.tickets set revision=revision+1 where shipment=sid;
    return v.id;
  end if;

  insert into ops_review.tickets(shipment) values(sid) on conflict do nothing;
  insert into ops_review.parts(id,shipment) values(sid,sid) on conflict do nothing;
  update ops_review.tickets set revision=revision+1 where shipment=sid and revision=expected returning * into t;
  if not found then raise exception 'stale revision'; end if;
  if action='add' then
    if nullif(btrim(payload->>'label'),'') is null then raise exception 'label required'; end if;
    insert into ops_review.parts(id,shipment,label) values(gen_random_uuid(),sid,btrim(payload->>'label')) returning id into result;
    update ops_review.versions set current_version=false where shipment=sid and kind='hbl' and current_version;
    return result;
  end if;
  select * into strict p from ops_review.parts where id=pid and shipment=sid;

  if action in ('settings','revoke') then
    if action='revoke' then
      buyer_id:=null; factory_id:=null;
    else
      if buyer_id is not null then
        select customer_id into strict co_buyer from public.user_profiles
          where id=buyer_id and active and role='customer' and customer_id is not null;
      end if;
      if factory_id is not null then
        select customer_id into strict co_factory from public.user_profiles
          where id=factory_id and active and role='supplier' and customer_id is not null;
      end if;
      if (payload->>'loaded')::date > (now() at time zone 'Asia/Shanghai')::date
        or (payload->>'arrived')::date > (now() at time zone 'Asia/Shanghai')::date then
        raise exception 'invalid actual dates';
      end if;
      update ops_review.tickets set loaded=(payload->>'loaded')::date, arrived=(payload->>'arrived')::date where shipment=sid;
      update ops_review.parts set fee=payload->>'fee',label=nullif(btrim(payload->>'label'),'') where id=pid;
    end if;
    if (t.buyer,t.buyer_org) is distinct from (buyer_id,co_buyer) then
      update ops_review.versions set current_version=false where shipment=sid and kind='hbl' and current_version and recipient is not null;
    end if;
    if (p.factory,p.factory_org) is distinct from (factory_id,co_factory) or action='revoke' then
      update ops_review.versions set current_version=false where shipment=sid and (part=pid or action='revoke') and kind='customs' and current_version and recipient is not null;
    end if;
    update ops_review.tickets set buyer=buyer_id,buyer_org=co_buyer where shipment=sid;
    update ops_review.parts set factory=factory_id,factory_org=co_factory where shipment=sid and (id=pid or action='revoke');
    return pid;
  elsif action in ('stage','publish','release') then
    if k is null or k not in ('pack','customs','hbl') or (k='hbl' and pid<>sid)
      or (k='pack' and action<>'publish') then raise exception 'invalid publication'; end if;
    if action<>'stage' and k<>'pack' then
      if k='customs' then v.recipient:=p.factory; v.recipient_org:=p.factory_org;
      else v.recipient:=t.buyer; v.recipient_org:=t.buyer_org; end if;
      if not exists (select from public.user_profiles u where u.id=v.recipient and active
        and u.customer_id=v.recipient_org and u.role=case when k='customs' then 'supplier' else 'customer' end) then
        raise exception 'assign recipient first';
      end if;
    end if;
    if action='release' then
      update ops_review.versions set recipient=v.recipient,recipient_org=v.recipient_org,
        due=(payload->>'due')::timestamptz,publisher=actor.id,published_at=now(),state='pending'
        where shipment=sid and part=pid and kind=k and id=(payload->>'version')::uuid
          and state='draft' and current_version returning id into strict result;
      return result;
    end if;
    if jsonb_typeof(payload->'files') is distinct from 'array'
      or jsonb_array_length(payload->'files') not between 1 and 12 then raise exception 'invalid files'; end if;
    -- A replacement source pack invalidates its customs draft and the shared
    -- HBL. First receipt does not silently discard an existing draft.
    if k='pack' and exists(select from ops_review.versions where part=pid and kind=k) then
      update ops_review.versions set current_version=false where shipment=sid and current_version
        and (kind='hbl' or (kind='customs' and part=pid));
    end if;
    update ops_review.versions set current_version=false where part=pid and kind=k and current_version;
    insert into ops_review.versions(shipment,part,kind,number,publisher,recipient,recipient_org,due,state)
      select sid,pid,k,coalesce(max(number),0)+1,actor.id,v.recipient,v.recipient_org,
        (payload->>'due')::timestamptz,case when k='pack' then 'received' when action='stage' then 'draft' else 'pending' end
      from ops_review.versions where part=pid and kind=k returning id into result;
    for item in select * from jsonb_array_elements(payload->'files') loop
      if not exists(select from storage.objects o where o.bucket_id='ops-review' and o.name=item->>'path'
        and o.owner_id=actor.id::text and split_part(o.name,'/',1)=actor.id::text
        and split_part(o.name,'/',2)=sid::text) then raise exception 'file unavailable'; end if;
      insert into ops_review.files(path,version,name) values(item->>'path',result,item->>'name');
    end loop;
    return result;
  end if;
  raise exception 'unknown operation';
end $$;

-- The caller gets a minimal projection. Customer sees document progress for
-- each declaration, but no supplier files, comments or contact details.
create function ops_review.board(anchor uuid, voyage_scope boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  actor public.user_profiles%rowtype;
  staff boolean:=ops_review.is_staff();
  base public.shipments%rowtype;
  agent text;
  rows jsonb;
  accounts jsonb;
begin
  select * into strict actor from public.user_profiles where id=auth.uid() and active;
  if staff then
    select * into strict base from public.shipments where id=anchor;
    select jsonb_agg(jsonb_build_object('id',u.id,'role',u.role,
      'name',concat_ws(' · ',coalesce(c.name,u.company_name),coalesce(u.display_name,u.full_name),u.email))
      order by u.role,c.name,u.display_name) into accounts
    from public.user_profiles_view u join public.customers c on c.id=u.customer_id
    where u.active and u.role in ('supplier','customer');
  elsif actor.role not in ('customer','supplier','overseas_agent') or anchor is not null then
    raise exception 'access denied';
  elsif actor.role='overseas_agent' then
    agent:=nullif(public.current_user_overseas_agent_name(),'');
  end if;

  with scoped as (
    select s.id as sid, p.id as part_id, s.order_no, p.label, p.fee,
      t.buyer, p.factory, t.revision, t.loaded,t.arrived,
      coalesce(m.id,s.id) as route_id, m.order_no as master_no
    from public.shipments s
    left join ops_review.tickets t on t.shipment=s.id
    left join ops_review.parts p on p.shipment=s.id
    left join public.shipments m on s.shipment_type='Console' and s.order_no ~ '-[0-9]+$'
      and m.shipment_type='Console' and m.order_no=regexp_replace(s.order_no,'-[0-9]+$','')
      and (m.id=s.parent_id or (s.parent_id is null and
        (nullif(m.booking_no,'')=s.booking_no or nullif(m.mbl_no,'')=s.mbl_no)))
    where (staff and (s.id=base.id or m.id=base.id or (
      voyage_scope and s.shipment_type='Console' and base.shipment_type='Console'
      and nullif(btrim(base.vessel),'')=btrim(coalesce(m.vessel,s.vessel))
      and nullif(btrim(base.voyage),'')=btrim(coalesce(m.voyage,s.voyage))
      and nullif(btrim(base.pol),'')=btrim(coalesce(m.pol,s.pol))
    )))
    or (actor.role='customer' and t.buyer=actor.id and t.buyer_org=actor.customer_id)
    or (actor.role='supplier' and p.factory=actor.id and p.factory_org=actor.customer_id)
    or (actor.role='overseas_agent' and s.overseas_agent=agent and (p.id is null or p.id=s.id))
  ), authorized as (
    select a.* from scoped a
    where not (staff and exists(select from scoped z where z.route_id=a.sid and z.sid<>a.sid))
  )
  select jsonb_agg(
    jsonb_build_object(
      'id',s.id,'part',coalesce(a.part_id,s.id),'order',s.order_no,
      'po',coalesce(nullif(s.po,''),nullif(s.customer_po::text,''),s.order_no),
      'supplier',coalesce(a.label,nullif(s.supplier,''),case when staff then s.customer end),
      'locked',coalesce(s.lifecycle in ('已关闭','已完结'),false),
      'pol',coalesce(r.pol,s.pol),'pod',coalesce(s.pod,r.pod),'vessel',coalesce(r.vessel,s.vessel),
      'voyage',coalesce(r.voyage,s.voyage),'etd',coalesce(r.etd,r.etd_carrier,s.etd,s.etd_carrier),
      'eta',coalesce(r.eta,r.eta_carrier,s.eta,s.eta_carrier),
      'atd',coalesce(r.atd,r.atd_carrier,s.atd,s.atd_carrier),
      'loaded',a.loaded,'arrived',a.arrived,
      'cancelled',coalesce(r.space_status='Cancelled' or s.space_status='Cancelled',false),
      'booked',coalesce(r.space_status in ('Booked','Released') or r.booking_confirmed_at is not null,false),
      'released',coalesce(r.space_status='Released' or
        (r.space_released_at is not null and not exists(
          select from public.spot_booking_cancellations c where c.shipment_id=r.id
            and c.created_at >= r.space_released_at - interval '2 seconds')),false)
    )
    || case when staff or actor.role='customer' then jsonb_build_object(
      'qc',s.qc_status,'fee',coalesce(a.fee,'unknown'),'hbl',s.hbl_no,
      'bl',s.hbl_status,'hasHbl',s.has_hbl or nullif(s.hbl_no,'') is not null
        or exists(select from ops_review.versions h where h.shipment=s.id and h.kind='hbl')
    ) else '{}'::jsonb end
    || case when staff then jsonb_build_object(
      'master',a.master_no,'buyer',a.buyer,'factory',a.factory,'revision',coalesce(a.revision,0),
      'mbl',r.mbl_status,'finance',s.finance_status,'label',a.label,
      'containers',coalesce((
        select string_agg(distinct btrim(box),', ' order by btrim(box)) from (
          select container_no box from public.cargo_items where shipment_id=s.id
          union all select container_no from public.shipment_containers where shipment_id=s.id
        ) b where nullif(btrim(box),'') is not null
      ),nullif(s.container_no,''),(
        select min(container_no) from public.shipment_containers where shipment_id=r.id
        having count(distinct nullif(container_no,''))=1
      ))
    ) else '{}'::jsonb end
    || jsonb_build_object('docs',coalesce((
      select jsonb_agg(
        jsonb_build_object('kind',d.kind,'number',d.number,'current',d.current_version,'state',d.state)
        || case when staff or (d.recipient=actor.id and d.recipient_org=actor.customer_id and
               ((actor.role='customer' and d.kind='hbl') or (actor.role='supplier' and d.kind='customs'))) then
          jsonb_build_object('id',d.id,'due',d.due,'published',d.published_at,'feedback',d.feedback,
            'decided',d.decided_at,'by',d.decided_name)
          || case when staff or ops_review.may_review(d) then jsonb_build_object('files',
            (select jsonb_agg(jsonb_build_object('name',f.name,'path',f.path) order by f.name)
             from ops_review.files f where f.version=d.id))
             else '{}'::jsonb end
        else '{}'::jsonb end
        || case when staff then jsonb_build_object('recipient',d.recipient,'publisher',d.publisher,'reviewer',d.decided_by)
          else '{}'::jsonb end
        order by d.published_at desc,d.number desc)
      from ops_review.versions d
      where d.shipment=s.id and d.part=a.part_id and (
        staff or (actor.role='customer' and d.current_version and d.state<>'draft')
        or (d.recipient=actor.id and d.recipient_org=actor.customer_id
          and (d.current_version or d.decided_at is not null)
          and ((actor.role='supplier' and d.kind='customs') or (actor.role='customer' and d.kind='hbl')))
      )
    ),'[]'::jsonb)) order by s.created_at desc,s.order_no,a.part_id=s.id desc,a.label
  ) into rows from authorized a join public.shipments s on s.id=a.sid join public.shipments r on r.id=a.route_id;
  return jsonb_build_object('rows',coalesce(rows,'[]'::jsonb),'accounts',coalesce(accounts,'[]'::jsonb));
end $$;

create function public.ops_review_board(anchor uuid default null, voyage_scope boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
  select ops_review.board(anchor,voyage_scope)
$$;
create function public.ops_review_change(sid uuid, expected int, action text, payload jsonb)
returns uuid language sql security invoker set search_path='' as $$
  select ops_review.change(sid,expected,action,payload)
$$;

revoke execute on all functions in schema ops_review from public,anon,authenticated;
revoke execute on function public.ops_review_board(uuid,boolean),
  public.ops_review_change(uuid,int,text,jsonb) from public,anon,authenticated;
grant execute on function ops_review.board(uuid,boolean), ops_review.change(uuid,int,text,jsonb),
  ops_review.is_staff(), ops_review.read_file(text), public.ops_review_board(uuid,boolean),
  public.ops_review_change(uuid,int,text,jsonb) to authenticated;
