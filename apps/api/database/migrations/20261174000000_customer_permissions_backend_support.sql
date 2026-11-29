-- Additive persistence and atomic operations for the remaining Customer
-- permission APIs. This migration must be reviewed and applied only after the
-- existing profiles, cart, order, kitchen, dish, and Terms schemas are present.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.profiles') IS NULL
     OR to_regclass('public.kitchens') IS NULL
     OR to_regclass('public.dishes') IS NULL
     OR to_regclass('public.carts') IS NULL
     OR to_regclass('public.cart_items') IS NULL
     OR to_regclass('public.orders') IS NULL
     OR to_regclass('public.order_items') IS NULL
     OR to_regclass('public.customer_terms_acceptances') IS NULL THEN
    RAISE EXCEPTION
      'Customer permission backend support requires migrations 20261111000000, 20261119000000, 20261122000000, and 20261173000000';
  END IF;
END;
$$;

-- Keep Customer lifecycle state separate from profiles so existing profile
-- INSERT/UPDATE grants and client profile editing remain unchanged.
CREATE TABLE public.customer_account_deactivations (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  deactivated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.customer_account_deactivations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_account_deactivations FORCE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.customer_account_deactivations
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.customer_account_deactivations TO service_role;

CREATE TABLE public.customer_delivery_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,
  address_label TEXT NOT NULL DEFAULT 'Home'
    CHECK (char_length(btrim(address_label)) BETWEEN 1 AND 40),
  recipient_name TEXT NOT NULL
    CHECK (char_length(btrim(recipient_name)) BETWEEN 1 AND 120),
  recipient_phone TEXT NOT NULL
    CHECK (char_length(btrim(recipient_phone)) BETWEEN 1 AND 24),
  address_line1 TEXT NOT NULL
    CHECK (char_length(btrim(address_line1)) BETWEEN 1 AND 240),
  address_line2 TEXT
    CHECK (address_line2 IS NULL OR char_length(address_line2) <= 240),
  city TEXT NOT NULL CHECK (char_length(btrim(city)) BETWEEN 1 AND 100),
  state TEXT NOT NULL CHECK (char_length(btrim(state)) BETWEEN 1 AND 100),
  postal_code TEXT NOT NULL
    CHECK (char_length(btrim(postal_code)) BETWEEN 1 AND 16),
  delivery_instructions TEXT
    CHECK (
      delivery_instructions IS NULL
      OR char_length(delivery_instructions) <= 500
    ),
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX customer_delivery_addresses_profile_id_idx
  ON public.customer_delivery_addresses (profile_id);
CREATE UNIQUE INDEX customer_delivery_addresses_one_default_uidx
  ON public.customer_delivery_addresses (profile_id)
  WHERE is_default;

CREATE TRIGGER customer_delivery_addresses_set_updated_at
  BEFORE UPDATE ON public.customer_delivery_addresses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.customer_delivery_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_delivery_addresses FORCE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.customer_delivery_addresses
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.customer_delivery_addresses TO service_role;

-- Address writes are atomic and owner-scoped; no application role can directly
-- insert, update, or delete an address row.
CREATE OR REPLACE FUNCTION public.customer_save_delivery_address(
  p_profile_id UUID,
  p_address_id UUID,
  p_address_label TEXT,
  p_recipient_name TEXT,
  p_recipient_phone TEXT,
  p_address_line1 TEXT,
  p_address_line2 TEXT,
  p_city TEXT,
  p_state TEXT,
  p_postal_code TEXT,
  p_delivery_instructions TEXT,
  p_is_default BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_address public.customer_delivery_addresses%ROWTYPE;
BEGIN
  IF p_profile_id IS NULL THEN
    RAISE EXCEPTION 'Profile is required' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.profiles AS p
  WHERE p.id = p_profile_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found' USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(p_is_default, false) THEN
    UPDATE public.customer_delivery_addresses AS a
    SET is_default = false
    WHERE a.profile_id = p_profile_id
      AND a.is_default
      AND a.id IS DISTINCT FROM p_address_id;
  END IF;

  IF p_address_id IS NULL THEN
    INSERT INTO public.customer_delivery_addresses (
      profile_id, address_label, recipient_name, recipient_phone,
      address_line1, address_line2, city, state, postal_code,
      delivery_instructions, is_default
    )
    VALUES (
      p_profile_id, p_address_label, p_recipient_name, p_recipient_phone,
      p_address_line1, p_address_line2, p_city, p_state, p_postal_code,
      p_delivery_instructions, COALESCE(p_is_default, false)
    )
    RETURNING * INTO v_address;
  ELSE
    UPDATE public.customer_delivery_addresses AS a
    SET address_label = p_address_label,
        recipient_name = p_recipient_name,
        recipient_phone = p_recipient_phone,
        address_line1 = p_address_line1,
        address_line2 = p_address_line2,
        city = p_city,
        state = p_state,
        postal_code = p_postal_code,
        delivery_instructions = p_delivery_instructions,
        is_default = COALESCE(p_is_default, false)
    WHERE a.id = p_address_id
      AND a.profile_id = p_profile_id
    RETURNING * INTO v_address;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Delivery address not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  RETURN pg_catalog.to_jsonb(v_address);
END;
$$;

CREATE OR REPLACE FUNCTION public.customer_delete_delivery_address(
  p_profile_id UUID,
  p_address_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_profile_id IS NULL OR p_address_id IS NULL THEN
    RAISE EXCEPTION 'Profile and address are required' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.customer_delivery_addresses AS a
  WHERE a.id = p_address_id
    AND a.profile_id = p_profile_id;

  RETURN FOUND;
END;
$$;

-- Reorder only completed/cancelled orders. It locks and revalidates every
-- current dish, never copies prices/payment data, and refuses to discard a
-- populated cart for a different kitchen.
CREATE OR REPLACE FUNCTION public.customer_reorder_from_order(
  p_customer_profile_id UUID,
  p_order_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_item RECORD;
  v_cart_id UUID;
  v_cart_kitchen_id UUID;
  v_cart_item_count INTEGER;
  v_order_item_count INTEGER;
  v_valid_item_count INTEGER := 0;
  v_kitchen_active BOOLEAN;
  v_availability_start TIME;
  v_availability_end TIME;
BEGIN
  IF p_customer_profile_id IS NULL OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'Customer and order are required' USING ERRCODE = '22023';
  END IF;

  SELECT o.* INTO v_order
  FROM public.orders AS o
  WHERE o.id = p_order_id
    AND o.user_id = p_customer_profile_id
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_order.status NOT IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Only completed or cancelled orders can be reordered'
      USING ERRCODE = '22023';
  END IF;

  SELECT k.is_active, k.availability_start, k.availability_end
  INTO v_kitchen_active, v_availability_start, v_availability_end
  FROM public.kitchens AS k
  WHERE k.id = v_order.kitchen_id
  FOR SHARE;
  IF NOT FOUND OR NOT COALESCE(v_kitchen_active, false) THEN
    RAISE EXCEPTION 'The original kitchen is unavailable'
      USING ERRCODE = '22023';
  END IF;

  IF v_availability_start IS NOT NULL
     AND NOT (
       (statement_timestamp() AT TIME ZONE 'Asia/Kolkata')::time >= v_availability_start
       AND (statement_timestamp() AT TIME ZONE 'Asia/Kolkata')::time < v_availability_end
     ) THEN
    RAISE EXCEPTION 'The original kitchen is outside its availability window'
      USING ERRCODE = '22023';
  END IF;

  SELECT pg_catalog.count(*)::INTEGER INTO v_order_item_count
  FROM public.order_items AS oi
  WHERE oi.order_id = p_order_id;
  IF v_order_item_count = 0 THEN
    RAISE EXCEPTION 'Order has no items to reorder' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN
    SELECT oi.dish_id, oi.quantity, d.kitchen_id, d.is_available
    FROM public.order_items AS oi
    JOIN public.dishes AS d ON d.id = oi.dish_id
    WHERE oi.order_id = p_order_id
    ORDER BY oi.id
    FOR SHARE OF d
  LOOP
    v_valid_item_count := v_valid_item_count + 1;
    IF v_item.kitchen_id IS DISTINCT FROM v_order.kitchen_id
       OR NOT COALESCE(v_item.is_available, false) THEN
      RAISE EXCEPTION 'One or more dishes are unavailable'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF v_valid_item_count <> v_order_item_count THEN
    RAISE EXCEPTION 'One or more dishes are unavailable'
      USING ERRCODE = '22023';
  END IF;

  v_cart_id := public.cart_lock_active_cart(p_customer_profile_id);
  SELECT c.kitchen_id INTO v_cart_kitchen_id
  FROM public.carts AS c
  WHERE c.id = v_cart_id;
  SELECT pg_catalog.count(*)::INTEGER INTO v_cart_item_count
  FROM public.cart_items AS ci
  WHERE ci.cart_id = v_cart_id;

  IF v_cart_item_count > 0
     AND v_cart_kitchen_id IS DISTINCT FROM v_order.kitchen_id THEN
    RAISE EXCEPTION 'Clear your current cart before reordering from another kitchen'
      USING ERRCODE = '22023';
  END IF;

  IF v_cart_kitchen_id IS DISTINCT FROM v_order.kitchen_id THEN
    UPDATE public.carts AS c
    SET kitchen_id = v_order.kitchen_id
    WHERE c.id = v_cart_id;
  END IF;

  INSERT INTO public.cart_items (cart_id, dish_id, quantity)
  SELECT v_cart_id, oi.dish_id, oi.quantity
  FROM public.order_items AS oi
  WHERE oi.order_id = p_order_id
  ON CONFLICT (cart_id, dish_id) DO UPDATE
    SET quantity = LEAST(
          99,
          public.cart_items.quantity + EXCLUDED.quantity
        ),
        updated_at = pg_catalog.now();

  RETURN pg_catalog.jsonb_build_object(
    'cartId', v_cart_id,
    'kitchenId', v_order.kitchen_id,
    'itemsAdded', v_order_item_count
  );
END;
$$;

ALTER FUNCTION public.customer_save_delivery_address(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN
) OWNER TO postgres;
ALTER FUNCTION public.customer_delete_delivery_address(UUID, UUID)
  OWNER TO postgres;
ALTER FUNCTION public.customer_reorder_from_order(UUID, UUID)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.customer_save_delivery_address(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.customer_delete_delivery_address(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.customer_reorder_from_order(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.customer_save_delivery_address(
  UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN
) TO service_role;
GRANT EXECUTE ON FUNCTION public.customer_delete_delivery_address(UUID, UUID)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.customer_reorder_from_order(UUID, UUID)
  TO service_role;

-- Terms history remains append-only; only the backend service can read it.
GRANT SELECT ON TABLE public.customer_terms_acceptances TO service_role;

COMMENT ON TABLE public.customer_account_deactivations IS
  'Service-role-only reversible Customer deactivation state; absence means active.';
COMMENT ON TABLE public.customer_delivery_addresses IS
  'Customer-owned delivery addresses. Application writes are restricted to owner-checked service RPCs.';

COMMIT;
