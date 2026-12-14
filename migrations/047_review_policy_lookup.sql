-- Evaluate the active user's account once per statement instead of checking
-- the JWT on every row. The existing permissive policies still scope all rows.
set local lock_timeout = '4s';
create function ops_review.legacy_access() returns boolean language sql stable
security invoker set search_path='' as $$
  select exists (select from public.user_profiles u where u.id=(select auth.uid())
    and u.active is true and u.role not in ('customer','supplier'))
$$;
revoke execute on function ops_review.legacy_access() from public, anon, authenticated;
grant execute on function ops_review.legacy_access() to authenticated;

do $$
declare rel text;
begin
  foreach rel in array array['shipments','shipment_attachments','shipment_documents',
    'shipment_containers','shipment_notifications','shipments_audit','audit_logs',
    'cargo_items','container_items','containers','loading_details','notes','quotes',
    'charges','bills','invoices'] loop
    execute format('alter policy ops_external_projection on public.%I
      using ((select ops_review.legacy_access()))',rel);
  end loop;
end $$;
