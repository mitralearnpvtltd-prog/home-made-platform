-- =============================================================================
-- Aahaa — grant Nest service_role read access to cooks
-- Migration: 20261144000000_cooks_service_role_select_grant
-- Target: Supabase PostgreSQL
--
-- Root cause fixed:
--   Admin GET /admin/kitchens embeds kitchens → cooks via service_role.
--   public.kitchens already had SELECT for service_role, but public.cooks
--   did not, so PostgREST returned permission denied and Nest surfaced
--   "Unable to load admin kitchens." Dashboard kitchen counts still worked
--   because they only query public.kitchens.
--
-- Security:
--   - SELECT only for service_role (Nest after AuthGuard + AdminGuard).
--   - No anon / authenticated GRANTs added here.
--   - Does not grant INSERT/UPDATE/DELETE; does not change RLS policies.
-- =============================================================================

BEGIN;

GRANT SELECT ON TABLE public.cooks TO service_role;

COMMIT;
