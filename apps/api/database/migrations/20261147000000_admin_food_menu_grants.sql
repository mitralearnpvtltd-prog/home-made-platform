-- =============================================================================
-- Aahaa — Admin Food / Menu Phase 1 service_role grants
-- Migration: 20261147000000_admin_food_menu_grants
-- Target: Supabase PostgreSQL
--
-- Nest AdminGuard endpoints manage dishes via SUPABASE_SERVICE_ROLE_KEY.
-- dishes already had SELECT for service_role (carts migration); this adds
-- UPDATE/DELETE for availability edits and hard delete.
-- dish_images SELECT powers optional gallery thumbnails in the admin list.
-- =============================================================================

BEGIN;

GRANT SELECT, UPDATE, DELETE ON TABLE public.dishes TO service_role;

GRANT SELECT ON TABLE public.dish_images TO service_role;
GRANT SELECT ON TABLE public.dish_allergens TO service_role;
GRANT SELECT ON TABLE public.dish_ingredients TO service_role;
GRANT SELECT ON TABLE public.dish_tags TO service_role;

-- food_categories already granted SELECT to service_role in carts migration;
-- re-assert idempotently for admin category filters / edit dropdown.
GRANT SELECT ON TABLE public.food_categories TO service_role;

COMMIT;
