-- =============================================================================
-- Aahaa - Least-privilege Home Chef meal writes and protected deletion
-- Migration: 20261158000000_admin_home_chef_service_role_permissions
--
-- Migration 570's invoker RPCs need INSERT on meal columns and UPDATE on
-- cooks.has_menu. Keep those permissions column-scoped.
-- The hard-delete path runs as the trusted postgres function owner rather than
-- restoring DELETE permissions to service_role on cooks or kitchens.
-- Do not apply from the agent.
-- =============================================================================

BEGIN;

GRANT INSERT (kitchen_id, category_id, code, name, price, description, is_available, sort_order)
  ON TABLE public.dishes TO service_role;
GRANT INSERT (dish_id, label, sort_order)
  ON TABLE public.dish_tags TO service_role;
GRANT INSERT (dish_id, url, image_kind, label, sort_order)
  ON TABLE public.dish_images TO service_role;
GRANT UPDATE (has_menu)
  ON TABLE public.cooks TO service_role;

CREATE OR REPLACE FUNCTION public.admin_delete_or_archive_kitchen(
  p_kitchen_id UUID,
  p_admin_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_kitchen public.kitchens%ROWTYPE;
  v_cook public.cooks%ROWTYPE;
  v_has_orders BOOLEAN := false;
  v_has_dishes BOOLEAN := false;
  v_has_reviews BOOLEAN := false;
  v_has_order_items BOOLEAN := false;
  v_has_cook_pickup_stops BOOLEAN := false;
BEGIN
  IF p_kitchen_id IS NULL THEN
    RAISE EXCEPTION 'kitchen_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_admin_id IS NULL THEN
    RAISE EXCEPTION 'admin_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_kitchen
  FROM public.kitchens
  WHERE id = p_kitchen_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'kitchen not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_cook
  FROM public.cooks
  WHERE id = v_kitchen.cook_id
  FOR UPDATE;

  SELECT EXISTS(SELECT 1 FROM public.orders WHERE kitchen_id = p_kitchen_id LIMIT 1) INTO v_has_orders;
  SELECT EXISTS(SELECT 1 FROM public.dishes WHERE kitchen_id = p_kitchen_id LIMIT 1) INTO v_has_dishes;
  SELECT EXISTS(SELECT 1 FROM public.reviews WHERE kitchen_id = p_kitchen_id LIMIT 1) INTO v_has_reviews;
  SELECT EXISTS(
    SELECT 1
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE o.kitchen_id = p_kitchen_id
    LIMIT 1
  ) INTO v_has_order_items;
  SELECT EXISTS(SELECT 1 FROM public.cook_pickup_stops WHERE cook_id = v_kitchen.cook_id LIMIT 1) INTO v_has_cook_pickup_stops;

  IF v_has_orders OR v_has_order_items OR v_has_dishes OR v_has_reviews OR v_has_cook_pickup_stops OR NOT COALESCE(v_kitchen.is_active, true) THEN
    UPDATE public.kitchens
    SET is_active = false,
        archived_at = COALESCE(archived_at, now())
    WHERE id = p_kitchen_id;

    RETURN jsonb_build_object(
      'action', 'archived',
      'kitchenId', p_kitchen_id,
      'kitchenName', v_kitchen.name,
      'photoUrl', v_cook.photo_url,
      'hadOrders', v_has_orders,
      'hadDishes', v_has_dishes,
      'hadReviews', v_has_reviews,
      'hadCookPickupStops', v_has_cook_pickup_stops
    );
  END IF;

  -- Safe hard delete: no orders/dishes/reviews/pickup-stop history.
  DELETE FROM public.kitchens WHERE id = p_kitchen_id;
  IF v_cook.id IS NOT NULL THEN
    DELETE FROM public.cooks WHERE id = v_cook.id;
  END IF;

  RETURN jsonb_build_object(
    'action', 'deleted',
    'kitchenId', p_kitchen_id,
    'kitchenName', v_kitchen.name,
    'photoUrl', v_cook.photo_url,
    'hadOrders', false,
    'hadDishes', false,
    'hadReviews', false,
    'hadCookPickupStops', false
  );
END;
$$;

ALTER FUNCTION public.admin_delete_or_archive_kitchen(UUID, UUID) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.admin_delete_or_archive_kitchen(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_or_archive_kitchen(UUID, UUID)
  TO service_role;

COMMENT ON FUNCTION public.admin_delete_or_archive_kitchen(UUID, UUID) IS
  'Admin-only secure kitchen removal. Runs as trusted postgres owner; archives when historical/dependent records exist and hard-deletes only when safe. service_role EXECUTE only.';

COMMIT;
