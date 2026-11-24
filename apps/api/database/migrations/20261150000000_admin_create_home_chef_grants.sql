-- =============================================================================
-- Aahaa — Admin create home chef (catalogue kitchen) service_role grants
-- Migration: 20261150000000_admin_create_home_chef_grants
-- Target: Supabase PostgreSQL
--
-- Nest AdminGuard POST /admin/kitchens inserts cooks + kitchens via
-- SUPABASE_SERVICE_ROLE_KEY. Catalogue cooks may have account_id NULL
-- (see 20261114000000_seed_initial_kitchens). Public listing already SELECTs
-- kitchens/cooks for anon; this only widens service_role writes.
-- =============================================================================

BEGIN;

GRANT SELECT, INSERT, DELETE ON TABLE public.cooks TO service_role;
GRANT SELECT, INSERT ON TABLE public.kitchens TO service_role;

COMMIT;
