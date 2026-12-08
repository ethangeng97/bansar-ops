-- ═══════════════════════════════════════════════════════════════
-- 044_website_enquiry_followups.sql
-- 官网询盘：负责人、跟进状态、追加跟进记录。
-- 手动应用到与 OPS 共用的 Supabase 项目；幂等，可重复执行。
--
-- 不修改 submit_website_enquiry。公开提交仍写入 status = new，
-- assigned_to 为空。已有 notes 保留为内部备注，不删除、不搬迁。
-- 现有 status = read 改为 in_progress。
-- ═══════════════════════════════════════════════════════════════

BEGIN;

-- ── 1) 负责人 ────────────────────────────────────────────────
ALTER TABLE public.website_enquiries
  ADD COLUMN IF NOT EXISTS assigned_to uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'website_enquiries_assigned_to_fkey'
      AND conrelid = 'public.website_enquiries'::regclass
  ) THEN
    ALTER TABLE public.website_enquiries
      ADD CONSTRAINT website_enquiries_assigned_to_fkey
      FOREIGN KEY (assigned_to) REFERENCES public.user_profiles(id) ON DELETE SET NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.website_enquiries.assigned_to IS
  '跟进负责人，指向 user_profiles.id。可空表示未分配。';

CREATE INDEX IF NOT EXISTS idx_website_enquiries_assigned_to
  ON public.website_enquiries (assigned_to);

-- ── 2) 状态：read → in_progress，并放宽取值 ─────────────────
ALTER TABLE public.website_enquiries
  DROP CONSTRAINT IF EXISTS website_enquiries_status_check;

UPDATE public.website_enquiries
   SET status = 'in_progress'
 WHERE status = 'read';

ALTER TABLE public.website_enquiries
  ADD CONSTRAINT website_enquiries_status_check
  CHECK (status IN ('new', 'in_progress', 'quoted', 'won', 'lost', 'archived'));

-- 首次从空分配到某人，且状态仍是新询盘时，改为跟进中。
-- 同一次更新里如果已经写成其它状态，则保留该状态。
CREATE OR REPLACE FUNCTION public.tg_website_enquiries_assign_status()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.assigned_to IS NOT NULL
     AND OLD.assigned_to IS NULL
     AND NEW.status = 'new' THEN
    NEW.status := 'in_progress';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS website_enquiries_assign_status ON public.website_enquiries;
CREATE TRIGGER website_enquiries_assign_status
  BEFORE UPDATE ON public.website_enquiries
  FOR EACH ROW EXECUTE FUNCTION public.tg_website_enquiries_assign_status();

-- ── 3) 跟进时间线。只追加，不提供改删策略。 ────────────────
CREATE TABLE IF NOT EXISTS public.website_enquiry_followups (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enquiry_id uuid NOT NULL REFERENCES public.website_enquiries(id) ON DELETE CASCADE,
  author_id  uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_enquiry_followups_enquiry
  ON public.website_enquiry_followups (enquiry_id, created_at);

-- 登录用户插入时，作者固定为 auth.uid()，避免冒充他人。
-- 迁移或 service 上下文没有 auth.uid() 时保留传入值（可为 null）。
CREATE OR REPLACE FUNCTION public.tg_website_enquiry_followups_author()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
DECLARE
  cleaned text;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.author_id := auth.uid();
  END IF;
  cleaned := btrim(COALESCE(NEW.body, ''));
  IF cleaned = '' THEN
    RAISE EXCEPTION 'empty_followup' USING ERRCODE = '22023';
  END IF;
  NEW.body := left(cleaned, 4000);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS website_enquiry_followups_author ON public.website_enquiry_followups;
CREATE TRIGGER website_enquiry_followups_author
  BEFORE INSERT ON public.website_enquiry_followups
  FOR EACH ROW EXECUTE FUNCTION public.tg_website_enquiry_followups_author();

ALTER TABLE public.website_enquiry_followups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS website_enquiry_followups_internal_select ON public.website_enquiry_followups;
CREATE POLICY website_enquiry_followups_internal_select ON public.website_enquiry_followups
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.current_user_role() = ANY (public.internal_roles())
      AND public.current_user_role() NOT IN ('customer', 'supplier', 'overseas_agent')
    )
  );

DROP POLICY IF EXISTS website_enquiry_followups_internal_insert ON public.website_enquiry_followups;
CREATE POLICY website_enquiry_followups_internal_insert ON public.website_enquiry_followups
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      public.current_user_role() = ANY (public.internal_roles())
      AND public.current_user_role() NOT IN ('customer', 'supplier', 'overseas_agent')
    )
  );

REVOKE ALL ON public.website_enquiry_followups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.website_enquiry_followups TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.website_enquiry_followups TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
