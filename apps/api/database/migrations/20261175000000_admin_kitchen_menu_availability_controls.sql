-- Admin kitchen availability controls and order-time availability enforcement.
-- Prerequisites: 20261156000000_admin_home_chef_workflow_completion and
-- 20261155000000_cod_orders_payment_method.
-- Additive only: does not modify existing status, verification, meal, or order data.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.kitchens') IS NULL
     OR to_regclass('public.carts') IS NULL
     OR to_regclass('public.cart_items') IS NULL
     OR to_regclass('public.dishes') IS NULL
     OR to_regclass('public.orders') IS NULL
     OR to_regclass('public.user_roles') IS NULL
     OR to_regclass('public.roles') IS NULL THEN
    RAISE EXCEPTION 'Required kitchen, cart, order, and role tables are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'kitchens'
      AND column_name = 'is_active'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'kitchens'
      AND column_name = 'archived_at'
  ) THEN
    RAISE EXCEPTION 'Kitchen workflow migration 20261156000000 is required';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_kitchen_active(
  p_kitchen_id UUID,
  p_admin_id UUID,
  p_is_active BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_admin BOOLEAN := false;
  v_is_active BOOLEAN;
  v_archived_at TIMESTAMPTZ;
BEGIN
  IF p_kitchen_id IS NULL OR p_admin_id IS NULL OR p_is_active IS NULL THEN
    RAISE EXCEPTION 'kitchen_id, admin_id, and is_active are required'
      USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles AS ur
    JOIN public.roles AS r ON r.id = ur.role_id
    WHERE ur.profile_id = p_admin_id
      AND r.code = 'admin'
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'admin authorization required' USING ERRCODE = '42501';
  END IF;

  SELECT k.archived_at
  INTO v_archived_at
  FROM public.kitchens AS k
  WHERE k.id = p_kitchen_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'kitchen not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'archived kitchen cannot be enabled or disabled'
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.kitchens AS k
  SET is_active = p_is_active
  WHERE k.id = p_kitchen_id
    AND k.archived_at IS NULL
  RETURNING k.is_active, k.archived_at
  INTO v_is_active, v_archived_at;

  RETURN jsonb_build_object(
    'id', p_kitchen_id,
    'isActive', v_is_active,
    'archivedAt', v_archived_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_kitchen_active(UUID, UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_kitchen_active(UUID, UUID, BOOLEAN)
  TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_cart_item_availability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cart_kitchen_id UUID;
  v_dish_kitchen_id UUID;
  v_kitchen_active BOOLEAN;
  v_dish_available BOOLEAN;
BEGIN
  SELECT c.kitchen_id, d.kitchen_id, k.is_active, d.is_available
  INTO v_cart_kitchen_id, v_dish_kitchen_id, v_kitchen_active, v_dish_available
  FROM public.carts AS c
  JOIN public.kitchens AS k ON k.id = c.kitchen_id
  JOIN public.dishes AS d ON d.id = NEW.dish_id
  WHERE c.id = NEW.cart_id
  FOR SHARE OF c, k, d;

  IF NOT FOUND OR v_cart_kitchen_id IS DISTINCT FROM v_dish_kitchen_id THEN
    RAISE EXCEPTION 'dish not found for kitchen' USING ERRCODE = 'P0002';
  END IF;
  IF NOT COALESCE(v_kitchen_active, false) THEN
    RAISE EXCEPTION 'kitchen is unavailable' USING ERRCODE = '22023';
  END IF;
  IF NOT COALESCE(v_dish_available, false) THEN
    RAISE EXCEPTION 'dish is unavailable' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_cart_item_availability()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_cart_item_availability()
  TO service_role;

CREATE TRIGGER cart_items_enforce_availability
  BEFORE INSERT OR UPDATE ON public.cart_items
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_cart_item_availability();

CREATE OR REPLACE FUNCTION public.enforce_order_kitchen_availability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kitchen_active BOOLEAN;
BEGIN
  SELECT k.is_active
  INTO v_kitchen_active
  FROM public.kitchens AS k
  WHERE k.id = NEW.kitchen_id
  FOR SHARE;

  IF NOT FOUND OR NOT COALESCE(v_kitchen_active, false) THEN
    RAISE EXCEPTION 'kitchen is unavailable' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_order_kitchen_availability()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_order_kitchen_availability()
  TO service_role;

CREATE TRIGGER orders_enforce_kitchen_availability
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_order_kitchen_availability();

COMMIT;
