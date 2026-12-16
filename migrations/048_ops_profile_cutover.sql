-- Compatibility cutover. Keep the old view until deployed clients have migrated.
BEGIN;

-- Append only self-profile fields the live OPS UI still needs. The source
-- stays private, self-scoped and does not join auth.users.
CREATE OR REPLACE VIEW ops_profile_private.my_profile WITH (security_barrier = true) AS
SELECT p.id, p.role, p.full_name, c.name AS customer_name,
       p.active, p.display_name, p.company_name
FROM public.user_profiles p
LEFT JOIN public.customers c ON c.id = p.customer_id
WHERE p.id = (SELECT auth.uid());

CREATE OR REPLACE VIEW public.ops_my_profile WITH (security_invoker = true) AS
SELECT id, role, full_name, customer_name, active, display_name, company_name
FROM ops_profile_private.my_profile;

-- Keep the board signature, ACL, authorization and response unchanged.
CREATE OR REPLACE FUNCTION ops_review.board(anchor uuid, voyage_scope boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'name',concat_ws(' · ',coalesce(c.name,u.company_name),coalesce(u.display_name,u.full_name),au.email))
      order by u.role,c.name,u.display_name) into accounts
    from public.user_profiles u join public.customers c on c.id=u.customer_id
    left join auth.users au on au.id=u.id
    where u.active and u.role in ('supplier','customer')
      and (u.id=auth.uid() or public.current_user_role()=any(public.internal_roles()));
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
end $function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
