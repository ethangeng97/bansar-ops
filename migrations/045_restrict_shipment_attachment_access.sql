-- OPS uploads <shipment UUID>/<file> first, then registers shipment_attachments.
-- Apply together in one transaction. Never make the bucket public.
SET LOCAL lock_timeout = '4s';

DO $guard$
BEGIN
  IF NOT EXISTS (SELECT FROM storage.buckets WHERE id = 'shipment-attachments' AND public IS FALSE)
     OR EXISTS (SELECT FROM pg_class WHERE oid IN ('storage.objects'::regclass,
              'public.shipment_attachments'::regclass, 'public.shipments'::regclass)
              AND NOT relrowsecurity) THEN
    RAISE EXCEPTION 'Private bucket and RLS required';
  END IF;
  IF EXISTS (SELECT FROM public.shipment_attachments a
             WHERE split_part(a.storage_path, '/', 1) <> a.shipment_id::text
                OR split_part(a.storage_path, '/', 2) = '') THEN
    RAISE EXCEPTION 'Reconcile inconsistent attachment paths before applying';
  END IF;
END
$guard$;

CREATE UNIQUE INDEX IF NOT EXISTS shipment_attachments_path_uidx
  ON public.shipment_attachments (storage_path);

-- All attachment policies require an active account, including agent reads.
DROP POLICY IF EXISTS sa_active ON public.shipment_attachments;
CREATE POLICY sa_active ON public.shipment_attachments AS RESTRICTIVE
  FOR ALL TO authenticated
  USING (EXISTS (SELECT FROM public.user_profiles p
                 WHERE p.id = (SELECT auth.uid()) AND p.active IS TRUE));

-- Preserve existing internal shipment scope. Customers must match the actual ID,
-- not a similarly named customer. Keep the existing assigned agent scope in
-- the same policy. Do not grant suppliers blanket access.
DROP POLICY IF EXISTS oa_select_shipment_attachments ON public.shipment_attachments;
ALTER POLICY sa_select ON public.shipment_attachments TO authenticated USING (
  EXISTS (
    SELECT FROM public.shipments s
    WHERE s.id = shipment_attachments.shipment_id
      AND (
        ((SELECT public.current_user_role()) IN ('admin','operator','sales')
         AND public.can_see_shipment(s.customer, s.customer_id))
        OR ((SELECT public.current_user_role()) = 'customer'
            AND s.customer_id = (SELECT public.current_user_customer_id()))
        OR ((SELECT public.current_user_role()) = 'overseas_agent'
            AND s.overseas_agent = nullif((SELECT public.current_user_overseas_agent_name()), ''))
      )
  )
);

ALTER POLICY sa_insert ON public.shipment_attachments TO authenticated WITH CHECK (
  (SELECT public.current_user_role()) IN ('admin','operator','sales')
  AND split_part(storage_path, '/', 1) = shipment_id::text
  AND split_part(storage_path, '/', 2) <> ''
  AND EXISTS (SELECT FROM public.shipments s WHERE s.id = shipment_attachments.shipment_id
              AND public.can_see_shipment(s.customer, s.customer_id))
);

-- A client can edit the note only. Moving a file or changing its shipment
-- through a metadata PATCH must never change the authorization boundary.
REVOKE UPDATE ON public.shipment_attachments FROM PUBLIC, anon, authenticated;
GRANT UPDATE (note) ON public.shipment_attachments TO authenticated;
ALTER POLICY sa_update ON public.shipment_attachments TO authenticated
  USING (
    (SELECT public.current_user_role()) IN ('admin','operator','sales')
    AND EXISTS (SELECT FROM public.shipments s WHERE s.id = shipment_attachments.shipment_id
                AND public.can_see_shipment(s.customer, s.customer_id))
  )
  WITH CHECK (
    (SELECT public.current_user_role()) IN ('admin','operator','sales')
    AND EXISTS (SELECT FROM public.shipments s WHERE s.id = shipment_attachments.shipment_id
                AND public.can_see_shipment(s.customer, s.customer_id))
  );
ALTER POLICY sa_delete ON public.shipment_attachments TO authenticated
  USING ((SELECT public.current_user_role()) IN ('admin','operator'));

-- The subquery runs as the caller. Exact object path + binding to an RLS-visible
-- attachment are mandatory for all external reads, including list and signing.
-- An active staff uploader also needs access during upload/failed-insert cleanup.
ALTER POLICY sa_obj_select ON storage.objects TO authenticated USING (
  bucket_id = 'shipment-attachments'
  AND (
    EXISTS (SELECT FROM public.shipment_attachments a
            WHERE a.storage_path = storage.objects.name
              AND a.shipment_id::text = split_part(storage.objects.name, '/', 1))
    OR (
      owner_id = (SELECT auth.uid())::text
      AND EXISTS (SELECT FROM public.user_profiles p
                  WHERE p.id = (SELECT auth.uid()) AND p.active IS TRUE
                    AND p.role IN ('admin','operator','sales'))
      AND EXISTS (SELECT FROM public.shipments s
                  WHERE s.id = CASE WHEN storage.objects.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/.'
                                    THEN split_part(storage.objects.name, '/', 1)::uuid END
                    AND public.can_see_shipment(s.customer, s.customer_id))
    )
  )
);

ALTER POLICY sa_obj_insert ON storage.objects TO authenticated WITH CHECK (
  bucket_id = 'shipment-attachments'
  AND EXISTS (SELECT FROM public.user_profiles p
              WHERE p.id = (SELECT auth.uid()) AND p.active IS TRUE
                AND p.role IN ('admin','operator','sales'))
  AND split_part(storage.objects.name, '/', 2) <> ''
  AND EXISTS (SELECT FROM public.shipments s
              WHERE s.id = CASE WHEN storage.objects.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/.'
                                THEN split_part(storage.objects.name, '/', 1)::uuid END
                AND public.can_see_shipment(s.customer, s.customer_id))
);

ALTER POLICY sa_obj_delete ON storage.objects TO authenticated USING (
  bucket_id = 'shipment-attachments'
  AND EXISTS (SELECT FROM public.user_profiles p
              WHERE p.id = (SELECT auth.uid()) AND p.active IS TRUE
                AND p.role IN ('admin','operator'))
);

DO $verify$
BEGIN
  IF has_column_privilege('authenticated','public.shipment_attachments','storage_path','UPDATE')
     OR has_column_privilege('authenticated','public.shipment_attachments','shipment_id','UPDATE')
     OR NOT has_column_privilege('authenticated','public.shipment_attachments','note','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected attachment column privileges';
  END IF;
END
$verify$;
