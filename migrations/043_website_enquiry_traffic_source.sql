-- ═══════════════════════════════════════════════════════════════
-- 043_website_enquiry_traffic_source.sql
-- 官网询盘：记录原始 referrer 与归一化流量来源（含具体 AI）。
-- 手动应用到与 OPS 共用的 Supabase 项目；幂等，可重复执行。
--
-- 依赖：public.website_enquiries，以及已存在的
-- public.submit_website_enquiry（写密钥比对 private.enquiry_write_config）。
-- 本文件不创建、不改写该密钥。
-- 新参数 referrer / traffic_source 默认 NULL，旧调用可省略。
-- 为避免 PostgREST 在两个重载之间无法选择，先删掉旧的 13 参数签名。
-- ═══════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.website_enquiries
  ADD COLUMN IF NOT EXISTS referrer text,
  ADD COLUMN IF NOT EXISTS traffic_source text;

COMMENT ON COLUMN public.website_enquiries.referrer IS
  '原始 document.referrer 或等价来源 URL，可空。';
COMMENT ON COLUMN public.website_enquiries.traffic_source IS
  '归一化来源，如 ai:chatgpt、ai:perplexity、search:google、direct、other。可空。';

CREATE INDEX IF NOT EXISTS idx_website_enquiries_traffic_source
  ON public.website_enquiries (traffic_source);

-- 旧签名（13 个 text）。新签名多两个带默认值的参数，不能与旧重载并存。
DROP FUNCTION IF EXISTS public.submit_website_enquiry(
  text, text, text, text, text, text, text, text, text, text, text, text, text
);

CREATE OR REPLACE FUNCTION public.submit_website_enquiry(
  write_secret text,
  purpose text,
  email text,
  origin text DEFAULT NULL,
  destination text DEFAULT NULL,
  ready text DEFAULT NULL,
  equipment text DEFAULT NULL,
  details text DEFAULT NULL,
  page text DEFAULT NULL,
  utm_source text DEFAULT NULL,
  utm_medium text DEFAULT NULL,
  utm_campaign text DEFAULT NULL,
  country text DEFAULT NULL,
  referrer text DEFAULT NULL,
  traffic_source text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  expected text;
  new_id uuid;
  purpose_norm text;
  email_norm text;
  provided_hash text;
BEGIN
  SELECT secret_sha256 INTO expected FROM private.enquiry_write_config WHERE id = 1;
  provided_hash := encode(extensions.digest(convert_to(COALESCE(write_secret, ''), 'UTF8'), 'sha256'::text), 'hex');
  IF expected IS NULL OR write_secret IS NULL OR provided_hash IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  purpose_norm := CASE WHEN purpose = 'intro' THEN 'intro' ELSE 'shipment' END;
  email_norm := lower(btrim(email));
  IF email_norm IS NULL OR email_norm = '' OR position('@' in email_norm) = 0 THEN
    RAISE EXCEPTION 'invalid_email' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.website_enquiries (
    purpose, email, origin, destination, ready, equipment, details,
    page, utm_source, utm_medium, utm_campaign, country,
    referrer, traffic_source, status
  ) VALUES (
    purpose_norm,
    left(email_norm, 254),
    NULLIF(left(btrim(COALESCE(origin, '')), 100), ''),
    NULLIF(left(btrim(COALESCE(destination, '')), 150), ''),
    NULLIF(left(btrim(COALESCE(ready, '')), 20), ''),
    NULLIF(left(btrim(COALESCE(equipment, '')), 100), ''),
    NULLIF(left(btrim(COALESCE(details, '')), 1500), ''),
    NULLIF(left(btrim(COALESCE(page, '')), 300), ''),
    NULLIF(left(btrim(COALESCE(utm_source, '')), 120), ''),
    NULLIF(left(btrim(COALESCE(utm_medium, '')), 120), ''),
    NULLIF(left(btrim(COALESCE(utm_campaign, '')), 120), ''),
    NULLIF(left(btrim(COALESCE(country, '')), 2), ''),
    NULLIF(left(btrim(COALESCE(referrer, '')), 2000), ''),
    NULLIF(left(lower(btrim(COALESCE(traffic_source, ''))), 64), ''),
    'new'
  )
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_website_enquiry(
  text, text, text, text, text, text, text, text, text, text, text, text, text, text, text
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_website_enquiry(
  text, text, text, text, text, text, text, text, text, text, text, text, text, text, text
) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
