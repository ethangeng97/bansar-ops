-- psql -X -v ON_ERROR_STOP=1 -d <empty disposable local DB> -f tests/shipment-attachment-rls.sql
-- A synthetic storage schema only. Do not run on a Supabase instance.
\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE storage.buckets(id text PRIMARY KEY, name text, public boolean);
CREATE TABLE storage.objects(bucket_id text, name text, owner_id text, PRIMARY KEY(bucket_id, name));
CREATE TABLE public.user_profiles(id uuid PRIMARY KEY, role text, customer_id uuid, agent text, active boolean);
CREATE TABLE public.shipments(id uuid PRIMARY KEY, customer_id uuid, customer text, overseas_agent text);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
CREATE FUNCTION public.current_user_role() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT role FROM public.user_profiles WHERE id=auth.uid() $$;
CREATE FUNCTION public."current_role"() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT public.current_user_role() $$;
CREATE FUNCTION public.current_user_customer_id() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT customer_id FROM public.user_profiles WHERE id=auth.uid() $$;
CREATE FUNCTION public.current_user_overseas_agent_name() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT agent FROM public.user_profiles WHERE id=auth.uid() AND role='overseas_agent' $$;
-- Simulate a legacy name match on two companies. Only the ID match is valid for attachment reads.
CREATE FUNCTION public.can_see_shipment(text,uuid) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT public.current_user_role() IN ('admin','operator')
        OR (public.current_user_role()='sales' AND $2=public.current_user_customer_id())
        OR (public.current_user_role()='customer' AND $1='Shared name') $$;
ALTER TABLE public.shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY self_read ON public.user_profiles FOR SELECT USING(id=auth.uid());
CREATE POLICY visible ON public.shipments FOR SELECT USING (
  public.can_see_shipment(customer,customer_id) OR overseas_agent=public.current_user_overseas_agent_name()
  OR (public.current_user_role()='supplier' AND customer_id=public.current_user_customer_id()));
GRANT USAGE ON SCHEMA public,storage,auth TO authenticated,anon;
GRANT SELECT ON public.user_profiles,public.shipments TO authenticated,anon;
GRANT SELECT,INSERT,UPDATE,DELETE ON storage.objects TO authenticated,anon;
\ir ../migrations/013_shipment_attachments.sql
CREATE POLICY oa_select_shipment_attachments ON public.shipment_attachments FOR SELECT TO authenticated
  USING (EXISTS (SELECT FROM public.shipments s WHERE s.id=shipment_id
    AND s.overseas_agent=public.current_user_overseas_agent_name()));
GRANT SELECT,UPDATE ON public.shipment_attachments TO anon;
INSERT INTO public.user_profiles SELECT md5(r)::uuid,r,md5('company-a')::uuid,'A',true
  FROM unnest(ARRAY['admin','operator','sales','customer','supplier','overseas_agent','finance_ar']) AS r;
INSERT INTO public.user_profiles VALUES
  (md5('disabled')::uuid,'operator',NULL,NULL,false),
  (md5('unbound')::uuid,'customer',NULL,NULL,true),
  (md5('second')::uuid,'customer',md5('company-b')::uuid,NULL,true);
INSERT INTO public.shipments VALUES
  (md5('a')::uuid,md5('company-a')::uuid,'Shared name','A'),
  (md5('b')::uuid,md5('company-b')::uuid,'Shared name','B'),
  (md5('c')::uuid,NULL,'Shared name',NULL);
INSERT INTO public.shipment_attachments(shipment_id,filename,storage_path)
  SELECT id,'a.pdf',id::text||'/a.pdf' FROM public.shipments;
INSERT INTO storage.objects SELECT 'shipment-attachments',storage_path,NULL FROM public.shipment_attachments;
INSERT INTO storage.objects VALUES ('shipment-attachments',md5('a')::uuid::text||'/unregistered',md5('customer')::uuid::text),
  ('another-bucket',md5('a')::uuid::text||'/a.pdf',NULL);
\ir ../migrations/045_restrict_shipment_attachment_access.sql
\ir ../migrations/045_restrict_shipment_attachment_access.sql
SET LOCAL ROLE anon;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM storage.objects)=0;
  ASSERT (SELECT count(*) FROM public.shipment_attachments)=0;
END $$;
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  r text; expected integer; n integer;
  a uuid:=md5('a')::uuid; b uuid:=md5('b')::uuid; temp_path text:=a::text||'/new.pdf';
BEGIN
  FOR r,expected IN SELECT * FROM (VALUES ('admin',3),('operator',3),('sales',1),('supplier',0),
    ('customer',1),('second',1),('overseas_agent',1),('unbound',0),('disabled',0),
    ('missing',0),('finance_ar',0)) cases LOOP
    PERFORM set_config('test.uid',md5(r)::uuid::text,true);
    ASSERT (SELECT count(*) FROM public.shipment_attachments)=expected, r||' metadata';
    ASSERT (SELECT count(*) FROM storage.objects)=expected, r||' storage';
    IF expected=1 THEN
      ASSERT (SELECT name FROM storage.objects)=(CASE WHEN r='second' THEN b ELSE a END)::text||'/a.pdf', r;
    END IF;
    UPDATE public.shipment_attachments SET note='test';
    GET DIAGNOSTICS n = ROW_COUNT;
    ASSERT n=CASE WHEN r IN ('admin','operator','sales') THEN expected ELSE 0 END, r||' note';
    IF r NOT IN ('admin','operator','sales') THEN
      BEGIN
        INSERT INTO storage.objects VALUES ('shipment-attachments',temp_path,auth.uid()::text);
        RAISE EXCEPTION 'Unexpected file insert for %',r;
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN
        INSERT INTO public.shipment_attachments(shipment_id,filename,storage_path) VALUES (a,'test',temp_path);
        RAISE EXCEPTION 'Unexpected metadata insert for %',r;
      EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      DELETE FROM storage.objects WHERE name=a::text||'/a.pdf';
      ASSERT NOT FOUND,r||' file deletion';
      DELETE FROM public.shipment_attachments WHERE shipment_id=a;
      ASSERT NOT FOUND,r||' metadata deletion';
    END IF;
    RAISE NOTICE 'PASS %',r;
  END LOOP;
  PERFORM set_config('test.uid',md5('sales')::uuid::text,true);
  BEGIN
    INSERT INTO storage.objects VALUES ('shipment-attachments',b::text||'/new.pdf',auth.uid()::text);
    RAISE EXCEPTION 'Unexpected cross-customer upload';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.shipment_attachments(shipment_id,filename,storage_path) VALUES(a,'test',b::text||'/wrong.pdf');
    RAISE EXCEPTION 'Mismatched attachment folder allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('test.uid',md5('operator')::uuid::text,true);
  BEGIN
    UPDATE public.shipment_attachments SET storage_path=b::text||'/wrong.pdf' WHERE shipment_id=a;
    RAISE EXCEPTION 'Rebinding allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO storage.objects VALUES ('shipment-attachments',temp_path,auth.uid()::text) RETURNING 1 INTO n;
  ASSERT n=1;
  PERFORM set_config('test.uid',md5('customer')::uuid::text,true);
  ASSERT NOT EXISTS(SELECT FROM storage.objects WHERE name=temp_path);
  PERFORM set_config('test.uid',md5('operator')::uuid::text,true);
  INSERT INTO public.shipment_attachments(shipment_id,filename,storage_path) VALUES (a,'new',temp_path) RETURNING 1 INTO n;
  ASSERT n=1;
  PERFORM set_config('test.uid',md5('customer')::uuid::text,true);
  ASSERT EXISTS(SELECT FROM storage.objects WHERE name=temp_path);
  PERFORM set_config('test.uid',md5('operator')::uuid::text,true);
  DELETE FROM storage.objects WHERE name=temp_path;
  ASSERT FOUND;
  DELETE FROM public.shipment_attachments WHERE storage_path=temp_path;
  ASSERT FOUND;
  RAISE NOTICE 'PASS upload / register / read / delete, path integrity and role checks';
END $$;
ROLLBACK;
