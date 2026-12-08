-- ═══════════════════════════════════════════════════════════════
-- 042_website_enquiries.sql
-- 官网询盘：内部员工在 OPS 查看、维护状态及备注。
-- 手动应用到与 OPS 共用的 Supabase 项目；幂等，可重复执行。
--
-- 公开写入由 bansargroup.com 的 Cloudflare Worker 在服务端使用
-- service role 完成；密钥只放 Worker secret，禁止进入浏览器或本仓库。
-- 本 migration 不接线官网表单，不提供 anon/authenticated INSERT，
-- 不创建发邮件的触发器或服务。
-- 依赖：现有 is_admin() / current_user_role() / internal_roles() / roles。
-- ═══════════════════════════════════════════════════════════════

BEGIN;

-- ── 1) 表与索引 ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.website_enquiries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  purpose      text NOT NULL CHECK (purpose IN ('shipment', 'intro')),
  email        text NOT NULL,
  origin       text,
  destination  text,
  ready        text,
  equipment    text,
  details      text,
  page         text,
  utm_source   text,
  utm_medium   text,
  utm_campaign text,
  country      text,
  status       text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'archived')),
  notes        text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_enquiries_created_at
  ON public.website_enquiries (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_website_enquiries_status
  ON public.website_enquiries (status);
CREATE INDEX IF NOT EXISTS idx_website_enquiries_purpose
  ON public.website_enquiries (purpose);

CREATE OR REPLACE FUNCTION public.tg_website_enquiries_updated_at()
  RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS website_enquiries_updated_at ON public.website_enquiries;
CREATE TRIGGER website_enquiries_updated_at
  BEFORE UPDATE ON public.website_enquiries
  FOR EACH ROW EXECUTE FUNCTION public.tg_website_enquiries_updated_at();

-- ── 2) 内部读/改；无公开插入或删除策略 ────────────────────────
ALTER TABLE public.website_enquiries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS website_enquiries_internal_select ON public.website_enquiries;
CREATE POLICY website_enquiries_internal_select ON public.website_enquiries
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.current_user_role() = ANY (public.internal_roles())
      AND public.current_user_role() NOT IN ('customer', 'supplier', 'overseas_agent')
    )
  );

DROP POLICY IF EXISTS website_enquiries_internal_update ON public.website_enquiries;
CREATE POLICY website_enquiries_internal_update ON public.website_enquiries
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (
      public.current_user_role() = ANY (public.internal_roles())
      AND public.current_user_role() NOT IN ('customer', 'supplier', 'overseas_agent')
    )
  )
  WITH CHECK (
    public.is_admin()
    OR (
      public.current_user_role() = ANY (public.internal_roles())
      AND public.current_user_role() NOT IN ('customer', 'supplier', 'overseas_agent')
    )
  );

-- 回收 Supabase 默认表授权；仅 service_role 可插入，内部会话另受 RLS 限制。
REVOKE ALL ON public.website_enquiries FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.website_enquiries TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.website_enquiries TO service_role;

-- ── 3) 为系统种子角色追加入口，不覆盖已有配置/自定义角色 ──────
UPDATE public.roles
   SET page_access = array_append(COALESCE(page_access, '{}'::text[]), 'website_enquiries')
 WHERE key IN ('admin', 'sales', 'operator')
   AND is_system
   AND is_internal
   AND NOT ('website_enquiries' = ANY (COALESCE(page_access, '{}'::text[])));

COMMIT;
