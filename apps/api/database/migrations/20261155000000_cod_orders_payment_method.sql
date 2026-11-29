-- Migration: 20261155000000_cod_orders_payment_method
-- Purpose:
--   - Add normalized payment method storage and COD collection audit fields on orders.
--   - Evolve order_create_from_cart to support explicit Cash on Delivery creation.
--   - Prevent Cashfree session/result RPCs from mutating COD orders.
--   - Add an atomic, authorized COD cash-collection confirmation RPC.
--
-- Safety:
--   Forward-only migration. Do not apply automatically. No existing migration files edited.
--   Preserves existing online/Cashfree behavior and existing RPC callers via legacy wrappers.
--
-- Apply manually in Supabase SQL editor after review.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. ORDER PAYMENT METHOD + COD COLLECTION AUDIT
-- -----------------------------------------------------------------------------

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS cashfree_payment_group TEXT,
  ADD COLUMN IF NOT EXISTS cashfree_payment_method TEXT,
  ADD COLUMN IF NOT EXISTS payment_collected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_collected_by UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS payment_collection_source TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_payment_method_valid'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_payment_method_valid
      CHECK (
        payment_method IS NULL
        OR payment_method IN (
          'cash_on_delivery',
          'phonepe',
          'google_pay',
          'paytm',
          'upi',
          'net_banking',
          'card'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_payment_collection_source_valid'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_payment_collection_source_valid
      CHECK (
        payment_collection_source IS NULL
        OR payment_collection_source IN ('rider', 'admin')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_cod_collection_audit_consistent'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_cod_collection_audit_consistent
      CHECK (
        (
          payment_collected_at IS NULL
          AND payment_collected_by IS NULL
          AND payment_collection_source IS NULL
        )
        OR (
          payment_collected_at IS NOT NULL
          AND payment_collected_by IS NOT NULL
          AND payment_collection_source IS NOT NULL
        )
      );
  END IF;
END $$;

COMMENT ON COLUMN public.orders.payment_method IS
  'Normalized payment method. NULL means unknown/not available. Do not guess old orders.';
COMMENT ON COLUMN public.orders.cashfree_payment_group IS
  'Raw Cashfree payment group when available from authoritative Cashfree response/webhook.';
COMMENT ON COLUMN public.orders.cashfree_payment_method IS
  'Raw Cashfree payment method/instrument label when available. Not authoritative for old orders.';
COMMENT ON COLUMN public.orders.payment_collected_at IS
  'Timestamp when COD cash collection was confirmed. Set only by authorized collection flow.';
COMMENT ON COLUMN public.orders.payment_collected_by IS
  'Profile that confirmed COD cash collection (assigned rider or authorized admin).';
COMMENT ON COLUMN public.orders.payment_collection_source IS
  'Source that confirmed COD collection: rider or admin.';

CREATE INDEX IF NOT EXISTS orders_payment_method_idx
  ON public.orders (payment_method);

CREATE INDEX IF NOT EXISTS orders_payment_status_method_idx
  ON public.orders (payment_status, payment_method);

-- -----------------------------------------------------------------------------
-- 2. ORDER CREATE FROM CART: explicit payment method support
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.order_create_from_cart(
  p_user_id UUID,
  p_idempotency_key TEXT,
  p_collector_name TEXT,
  p_collector_phone TEXT,
  p_collection_point TEXT,
  p_kitchen_note TEXT,
  p_pickup_note TEXT,
  p_pickup_stop_name TEXT,
  p_pickup_time TEXT,
  p_journey_from TEXT,
  p_journey_to TEXT,
  p_journey_date DATE,
  p_bus_number TEXT,
  p_seat_number TEXT,
  p_payment_method TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_existing UUID;
  v_cart_id UUID;
  v_kitchen_id UUID;
  v_order_id UUID;
  v_subtotal NUMERIC(12, 2);
  v_pickup_fee NUMERIC(12, 2) := 0.00;
  v_tax NUMERIC(12, 2);
  v_total NUMERIC(12, 2);
  v_order_number TEXT;
  v_item_count INTEGER;
  v_unavailable INTEGER;
  v_wrong_kitchen INTEGER;
  v_missing_code INTEGER;
  v_payment_method TEXT := NULLIF(lower(trim(COALESCE(p_payment_method, ''))), '');
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(trim(p_idempotency_key)) = 0 THEN
    RAISE EXCEPTION 'idempotency_key is required' USING ERRCODE = '22023';
  END IF;
  IF p_collector_name IS NULL OR char_length(trim(p_collector_name)) = 0 THEN
    RAISE EXCEPTION 'collector_name is required' USING ERRCODE = '22023';
  END IF;
  IF p_collector_phone IS NULL OR char_length(trim(p_collector_phone)) = 0 THEN
    RAISE EXCEPTION 'collector_phone is required' USING ERRCODE = '22023';
  END IF;
  IF p_pickup_stop_name IS NULL OR char_length(trim(p_pickup_stop_name)) = 0 THEN
    RAISE EXCEPTION 'pickup_stop_name is required' USING ERRCODE = '22023';
  END IF;

  IF v_payment_method IN ('cashfree', 'online', 'cashfree_online') THEN
    v_payment_method := NULL;
  END IF;
  IF v_payment_method IS NOT NULL AND v_payment_method NOT IN ('cash_on_delivery') THEN
    RAISE EXCEPTION 'unsupported payment_method: %', p_payment_method
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::TEXT, 0)
  );

  SELECT o.id
  INTO v_existing
  FROM public.orders AS o
  WHERE o.user_id = p_user_id
    AND o.idempotency_key = trim(p_idempotency_key);

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_cart_id := public.cart_lock_active_cart(p_user_id);

  SELECT c.kitchen_id
  INTO v_kitchen_id
  FROM public.carts AS c
  WHERE c.id = v_cart_id
  FOR UPDATE;

  IF NOT FOUND OR v_kitchen_id IS NULL THEN
    RAISE EXCEPTION 'cart is empty' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::INTEGER
  INTO v_item_count
  FROM public.cart_items AS ci
  WHERE ci.cart_id = v_cart_id;

  IF v_item_count IS NULL OR v_item_count < 1 THEN
    RAISE EXCEPTION 'cart is empty' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.cart_items AS ci
  INNER JOIN public.dishes AS d ON d.id = ci.dish_id
  WHERE ci.cart_id = v_cart_id
  FOR SHARE OF d;

  SELECT count(*)::INTEGER
  INTO v_unavailable
  FROM public.cart_items AS ci
  LEFT JOIN public.dishes AS d ON d.id = ci.dish_id
  WHERE ci.cart_id = v_cart_id
    AND (d.id IS NULL OR NOT COALESCE(d.is_available, false));

  IF v_unavailable > 0 THEN
    RAISE EXCEPTION 'one or more dishes are unavailable' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::INTEGER
  INTO v_missing_code
  FROM public.cart_items AS ci
  INNER JOIN public.dishes AS d ON d.id = ci.dish_id
  WHERE ci.cart_id = v_cart_id
    AND (d.code IS NULL OR char_length(trim(d.code)) = 0);

  IF v_missing_code > 0 THEN
    RAISE EXCEPTION 'one or more dishes are missing a dish code' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::INTEGER
  INTO v_wrong_kitchen
  FROM public.cart_items AS ci
  INNER JOIN public.dishes AS d ON d.id = ci.dish_id
  WHERE ci.cart_id = v_cart_id
    AND d.kitchen_id <> v_kitchen_id;

  IF v_wrong_kitchen > 0 THEN
    RAISE EXCEPTION 'cart contains dishes from another kitchen' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(SUM(d.price * ci.quantity), 0)::NUMERIC(12, 2)
  INTO v_subtotal
  FROM public.cart_items AS ci
  INNER JOIN public.dishes AS d ON d.id = ci.dish_id
  WHERE ci.cart_id = v_cart_id;

  v_tax := round((v_subtotal * 0.18)::numeric, 2);
  v_total := (v_subtotal + v_pickup_fee + v_tax)::NUMERIC(12, 2);

  v_order_number :=
    'AHA-'
    || pg_catalog.to_char(pg_catalog.timezone('UTC', pg_catalog.now()), 'YYYYMMDD')
    || '-'
    || pg_catalog.lpad(pg_catalog.nextval('public.order_number_seq'::REGCLASS)::TEXT, 6, '0');

  INSERT INTO public.orders (
    order_number,
    user_id,
    kitchen_id,
    source_cart_id,
    status,
    payment_status,
    payment_method,
    collector_name,
    collector_phone,
    collection_point,
    kitchen_note,
    pickup_note,
    pickup_stop_name,
    pickup_time,
    journey_from,
    journey_to,
    journey_date,
    bus_number,
    seat_number,
    subtotal,
    pickup_service_fee,
    tax_amount,
    total,
    idempotency_key
  )
  VALUES (
    v_order_number,
    p_user_id,
    v_kitchen_id,
    v_cart_id,
    'placed',
    'pending',
    v_payment_method,
    trim(p_collector_name),
    trim(p_collector_phone),
    NULLIF(trim(COALESCE(p_collection_point, '')), ''),
    NULLIF(trim(COALESCE(p_kitchen_note, '')), ''),
    NULLIF(trim(COALESCE(p_pickup_note, '')), ''),
    trim(p_pickup_stop_name),
    NULLIF(trim(COALESCE(p_pickup_time, '')), ''),
    NULLIF(trim(COALESCE(p_journey_from, '')), ''),
    NULLIF(trim(COALESCE(p_journey_to, '')), ''),
    p_journey_date,
    NULLIF(trim(COALESCE(p_bus_number, '')), ''),
    NULLIF(trim(COALESCE(p_seat_number, '')), ''),
    v_subtotal,
    v_pickup_fee,
    v_tax,
    v_total,
    trim(p_idempotency_key)
  )
  RETURNING id INTO v_order_id;

  INSERT INTO public.order_items (
    order_id,
    dish_id,
    dish_code,
    dish_name,
    unit_price,
    quantity,
    line_total
  )
  SELECT
    v_order_id,
    d.id,
    trim(d.code),
    d.name,
    d.price::NUMERIC(12, 2),
    ci.quantity,
    (d.price * ci.quantity)::NUMERIC(12, 2)
  FROM public.cart_items AS ci
  INNER JOIN public.dishes AS d ON d.id = ci.dish_id
  WHERE ci.cart_id = v_cart_id
  ORDER BY ci.created_at ASC, ci.id ASC;

  DELETE FROM public.cart_items AS ci WHERE ci.cart_id = v_cart_id;

  UPDATE public.carts AS c
  SET status = 'converted', kitchen_id = NULL
  WHERE c.id = v_cart_id;

  INSERT INTO public.carts (user_id, status, kitchen_id)
  VALUES (p_user_id, 'active', NULL);

  RETURN v_order_id;
EXCEPTION
  WHEN unique_violation THEN
    SELECT o.id INTO v_existing
    FROM public.orders AS o
    WHERE o.user_id = p_user_id
      AND o.idempotency_key = trim(p_idempotency_key);

    IF FOUND THEN
      RETURN v_existing;
    END IF;
    RAISE;
END;
$function$;

ALTER FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT
) OWNER TO postgres;

COMMENT ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT
) IS
  'Atomically creates an order from the active cart. Supports explicit COD (p_payment_method=cash_on_delivery) or online flow (NULL/cashfree/online). COD orders remain payment_status=pending and are never marked paid by this RPC. Preserves existing cart validation, GST/pricing, item snapshots, idempotency, and cart conversion.';

REVOKE ALL ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT
) FROM anon;
REVOKE ALL ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT
) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, TEXT
) TO service_role;

-- Keep old 14-arg signature callable for compatibility by delegating to 15-arg.
CREATE OR REPLACE FUNCTION public.order_create_from_cart(
  p_user_id UUID,
  p_idempotency_key TEXT,
  p_collector_name TEXT,
  p_collector_phone TEXT,
  p_collection_point TEXT DEFAULT NULL,
  p_kitchen_note TEXT DEFAULT NULL,
  p_pickup_note TEXT DEFAULT NULL,
  p_pickup_stop_name TEXT DEFAULT NULL,
  p_pickup_time TEXT DEFAULT NULL,
  p_journey_from TEXT DEFAULT NULL,
  p_journey_to TEXT DEFAULT NULL,
  p_journey_date DATE DEFAULT NULL,
  p_bus_number TEXT DEFAULT NULL,
  p_seat_number TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.order_create_from_cart(
    p_user_id,
    p_idempotency_key,
    p_collector_name,
    p_collector_phone,
    p_collection_point,
    p_kitchen_note,
    p_pickup_note,
    p_pickup_stop_name,
    p_pickup_time,
    p_journey_from,
    p_journey_to,
    p_journey_date,
    p_bus_number,
    p_seat_number,
    NULL
  );
$$;

ALTER FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) FROM anon;
REVOKE ALL ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.order_create_from_cart(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) TO service_role;

-- -----------------------------------------------------------------------------
-- 3. CASHFREE RPC GUARDS: COD orders must not enter Cashfree flows
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.order_attach_cashfree_session(
  p_user_id UUID,
  p_order_id UUID,
  p_cashfree_order_id TEXT,
  p_payment_session_id TEXT,
  p_cashfree_cf_order_id TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  IF p_user_id IS NULL OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'user_id and order_id are required';
  END IF;
  IF p_cashfree_order_id IS NULL OR char_length(trim(p_cashfree_order_id)) = 0 THEN
    RAISE EXCEPTION 'cashfree_order_id is required';
  END IF;
  IF p_payment_session_id IS NULL OR char_length(trim(p_payment_session_id)) = 0 THEN
    RAISE EXCEPTION 'payment_session_id is required';
  END IF;

  UPDATE public.orders AS o
  SET
    cashfree_order_id = trim(p_cashfree_order_id),
    cashfree_payment_session_id = trim(p_payment_session_id),
    cashfree_cf_order_id = COALESCE(NULLIF(trim(p_cashfree_cf_order_id), ''), o.cashfree_cf_order_id),
    payment_session_created_at = now()
  WHERE o.id = p_order_id
    AND o.user_id = p_user_id
    AND o.payment_status IN ('pending', 'failed')
    AND COALESCE(o.payment_method, '') <> 'cash_on_delivery';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

ALTER FUNCTION public.order_attach_cashfree_session(UUID, UUID, TEXT, TEXT, TEXT)
  OWNER TO postgres;

COMMENT ON FUNCTION public.order_attach_cashfree_session(UUID, UUID, TEXT, TEXT, TEXT) IS
  'Stores latest Cashfree session on an unpaid/failed non-COD order owned by p_user_id.';

REVOKE ALL ON FUNCTION public.order_attach_cashfree_session(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_attach_cashfree_session(UUID, UUID, TEXT, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.order_attach_cashfree_session(UUID, UUID, TEXT, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.order_attach_cashfree_session(UUID, UUID, TEXT, TEXT, TEXT) TO service_role;

-- Extend order_apply_payment_result with Cashfree method capture args.
-- Keep the original 7-arg call shape working through the legacy wrapper.
-- CRITICAL: replace the legacy 7-arg overload too. PostgreSQL can resolve an exact
-- 7-arg call to the old overload if it still exists, bypassing COD protection.
CREATE OR REPLACE FUNCTION public.order_apply_payment_result(
  p_order_id UUID,
  p_payment_status TEXT,
  p_cashfree_order_id TEXT,
  p_cashfree_payment_id TEXT,
  p_cashfree_cf_order_id TEXT,
  p_expected_total NUMERIC,
  p_expected_currency TEXT,
  p_cashfree_payment_group TEXT,
  p_cashfree_payment_method TEXT
)
RETURNS TABLE (
  applied BOOLEAN,
  order_id UUID,
  payment_status TEXT,
  already_paid BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_new_status TEXT;
  v_order_updates_enabled BOOLEAN := TRUE;
  v_event_key TEXT;
  v_group TEXT := NULLIF(lower(trim(COALESCE(p_cashfree_payment_group, ''))), '');
  v_method_raw TEXT := NULLIF(trim(COALESCE(p_cashfree_payment_method, '')), '');
  v_normalized_method TEXT := NULL;
BEGIN
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'order_id is required';
  END IF;

  v_new_status := LOWER(TRIM(p_payment_status));
  IF v_new_status NOT IN ('pending', 'paid', 'failed', 'refunded') THEN
    RAISE EXCEPTION 'invalid payment_status: %', p_payment_status;
  END IF;

  SELECT *
  INTO v_order
  FROM public.orders AS o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, p_order_id, NULL::TEXT, FALSE;
    RETURN;
  END IF;

  IF COALESCE(v_order.payment_method, '') = 'cash_on_delivery' THEN
    RAISE EXCEPTION 'cash_on_delivery orders cannot be updated by Cashfree payment results';
  END IF;

  IF p_expected_currency IS NOT NULL
     AND UPPER(TRIM(p_expected_currency)) <> UPPER(TRIM(v_order.currency)) THEN
    RAISE EXCEPTION 'currency mismatch for order %', p_order_id;
  END IF;

  IF p_expected_total IS NOT NULL
     AND ROUND(p_expected_total::NUMERIC, 2) <> ROUND(v_order.total::NUMERIC, 2) THEN
    RAISE EXCEPTION 'amount mismatch for order %', p_order_id;
  END IF;

  -- Never downgrade a paid order via webhook/verify retries.
  IF v_order.payment_status = 'paid' THEN
    RETURN QUERY SELECT FALSE, v_order.id, v_order.payment_status, TRUE;
    RETURN;
  END IF;

  IF p_cashfree_order_id IS NOT NULL
     AND v_order.cashfree_order_id IS NOT NULL
     AND TRIM(p_cashfree_order_id) <> TRIM(v_order.cashfree_order_id)
     AND POSITION(v_order.id::TEXT IN TRIM(p_cashfree_order_id)) = 0 THEN
    -- Allow retry merchant order ids that contain the Aahaa order UUID.
    IF POSITION(
      REPLACE(v_order.id::TEXT, '-', '')
      IN REPLACE(TRIM(p_cashfree_order_id), '-', '')
    ) = 0 THEN
      RAISE EXCEPTION 'cashfree_order_id does not belong to order %', p_order_id;
    END IF;
  END IF;

  -- Normalize Cashfree method only when authoritative info is present.
  IF v_group IS NOT NULL OR v_method_raw IS NOT NULL THEN
    IF v_group = 'upi' THEN
      IF v_method_raw ~* 'phonepe' THEN
        v_normalized_method := 'phonepe';
      ELSIF v_method_raw ~* 'google[_ ]?pay|\bgpay\b' THEN
        v_normalized_method := 'google_pay';
      ELSIF v_method_raw ~* 'paytm' THEN
        v_normalized_method := 'paytm';
      ELSE
        v_normalized_method := 'upi';
      END IF;
    ELSIF v_group IN ('netbanking', 'net_banking') THEN
      v_normalized_method := 'net_banking';
    ELSIF v_group IN ('credit_card', 'debit_card', 'card') THEN
      v_normalized_method := 'card';
    END IF;
  END IF;

  UPDATE public.orders AS o
  SET
    payment_status = v_new_status,
    cashfree_order_id = COALESCE(NULLIF(TRIM(p_cashfree_order_id), ''), o.cashfree_order_id),
    cashfree_payment_id = COALESCE(NULLIF(TRIM(p_cashfree_payment_id), ''), o.cashfree_payment_id),
    cashfree_cf_order_id = COALESCE(NULLIF(TRIM(p_cashfree_cf_order_id), ''), o.cashfree_cf_order_id),
    cashfree_payment_group = COALESCE(v_group, o.cashfree_payment_group),
    cashfree_payment_method = COALESCE(v_method_raw, o.cashfree_payment_method),
    payment_method = CASE
      WHEN o.payment_method = 'cash_on_delivery' THEN o.payment_method
      WHEN v_normalized_method IS NOT NULL THEN v_normalized_method
      ELSE o.payment_method
    END,
    payment_verified_at = CASE
      WHEN v_new_status IN ('paid', 'failed', 'refunded') THEN pg_catalog.now()
      ELSE o.payment_verified_at
    END,
    status = CASE
      WHEN v_new_status = 'paid' AND o.status = 'placed' THEN 'confirmed'
      ELSE o.status
    END
  WHERE o.id = p_order_id;

  IF v_new_status = 'paid'
     AND v_order.status = 'placed'
     AND v_order.payment_status IN ('pending', 'failed') THEN
    SELECT preferences.order_updates
    INTO v_order_updates_enabled
    FROM public.notification_preferences AS preferences
    WHERE preferences.user_id = v_order.user_id
    FOR SHARE;

    IF NOT FOUND THEN
      v_order_updates_enabled := TRUE;
    END IF;

    v_event_key := 'payment_confirmed:' || v_order.id::TEXT;
    INSERT INTO public.notification_outbox (
      event_key,
      event_type,
      order_id,
      recipient_user_id,
      order_number,
      order_updates_enabled_at_event,
      status,
      completed_at
    )
    VALUES (
      v_event_key,
      'payment_confirmed',
      v_order.id,
      v_order.user_id,
      v_order.order_number,
      v_order_updates_enabled,
      CASE WHEN v_order_updates_enabled THEN 'pending' ELSE 'suppressed' END,
      CASE WHEN v_order_updates_enabled THEN NULL ELSE pg_catalog.now() END
    )
    ON CONFLICT (event_key) DO NOTHING;
  END IF;

  RETURN QUERY SELECT TRUE, p_order_id, v_new_status, FALSE;
END;
$$;

ALTER FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT)
  OWNER TO postgres;

-- Legacy 7-arg overload must not remain as the vulnerable 420 implementation.
-- Delegate to the protected 9-arg implementation by passing explicit NULLs for
-- the new optional method args. This keeps existing 7-arg callers compatible
-- while ensuring COD protection and a single authoritative implementation.
CREATE OR REPLACE FUNCTION public.order_apply_payment_result(
  p_order_id UUID,
  p_payment_status TEXT,
  p_cashfree_order_id TEXT DEFAULT NULL,
  p_cashfree_payment_id TEXT DEFAULT NULL,
  p_cashfree_cf_order_id TEXT DEFAULT NULL,
  p_expected_total NUMERIC DEFAULT NULL,
  p_expected_currency TEXT DEFAULT 'INR'
)
RETURNS TABLE (
  applied BOOLEAN,
  order_id UUID,
  payment_status TEXT,
  already_paid BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RETURN QUERY
  SELECT *
  FROM public.order_apply_payment_result(
    p_order_id,
    p_payment_status,
    p_cashfree_order_id,
    p_cashfree_payment_id,
    p_cashfree_cf_order_id,
    p_expected_total,
    p_expected_currency,
    NULL::TEXT,
    NULL::TEXT
  );
END;
$$;

ALTER FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT)
  OWNER TO postgres;

COMMENT ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) IS
  'Applies backend-verified Cashfree payment result. Rejects COD orders, never downgrades paid orders, captures authoritative Cashfree payment method when available.';

COMMENT ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) IS
  'Legacy 7-arg Cashfree payment result wrapper. Delegates to protected 9-arg implementation; rejects COD orders.';

REVOKE ALL ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.order_apply_payment_result(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO service_role;

-- -----------------------------------------------------------------------------
-- 4. COD COLLECTION CONFIRMATION (atomic, authorized, idempotent)
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.order_confirm_cod_collection(
  p_order_id UUID,
  p_actor_user_id UUID,
  p_source TEXT
)
RETURNS TABLE (
  applied BOOLEAN,
  order_id UUID,
  payment_status TEXT,
  already_collected BOOLEAN,
  payment_collected_at TIMESTAMPTZ,
  payment_collected_by UUID,
  payment_collection_source TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_source TEXT := lower(trim(COALESCE(p_source, '')));
  v_is_admin BOOLEAN := false;
  v_is_assigned_rider BOOLEAN := false;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'order_id is required';
  END IF;
  IF p_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'actor_user_id is required';
  END IF;
  IF v_source NOT IN ('admin', 'rider') THEN
    RAISE EXCEPTION 'invalid collection source';
  END IF;

  SELECT *
  INTO v_order
  FROM public.orders AS o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order not found';
  END IF;

  IF COALESCE(v_order.payment_method, '') <> 'cash_on_delivery' THEN
    RAISE EXCEPTION 'order is not cash_on_delivery';
  END IF;

  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'cancelled COD order cannot be collected';
  END IF;

  -- Authorization checks use DB state; do not trust client role claims.
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.profile_id = p_actor_user_id
      AND r.code = 'admin'
  ) INTO v_is_admin;

  IF v_source = 'admin' THEN
    IF NOT v_is_admin THEN
      RAISE EXCEPTION 'admin authorization required';
    END IF;
  ELSIF v_source = 'rider' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.order_delivery_assignments a
      JOIN public.delivery_partners dp ON dp.id = a.delivery_partner_id
      WHERE a.order_id = p_order_id
        AND a.status = 'active'
        AND dp.profile_id = p_actor_user_id
    ) INTO v_is_assigned_rider;

    IF NOT v_is_assigned_rider THEN
      RAISE EXCEPTION 'assigned rider authorization required';
    END IF;
  END IF;

  IF v_order.payment_status = 'paid'
     AND v_order.payment_collected_at IS NOT NULL
     AND v_order.payment_collected_by IS NOT NULL
     AND v_order.payment_collection_source IS NOT NULL THEN
    RETURN QUERY SELECT
      false,
      v_order.id,
      v_order.payment_status,
      true,
      v_order.payment_collected_at,
      v_order.payment_collected_by,
      v_order.payment_collection_source;
    RETURN;
  END IF;

  IF v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'COD order is already paid without collection audit';
  END IF;

  IF v_order.payment_status <> 'pending' THEN
    RAISE EXCEPTION 'COD order is not eligible for cash collection';
  END IF;

  UPDATE public.orders AS o
  SET
    payment_status = 'paid',
    payment_verified_at = COALESCE(o.payment_verified_at, v_now),
    payment_collected_at = v_now,
    payment_collected_by = p_actor_user_id,
    payment_collection_source = v_source
  WHERE o.id = p_order_id
    AND o.payment_status = 'pending'
    AND COALESCE(o.payment_method, '') = 'cash_on_delivery'
    AND o.status <> 'cancelled';

  IF NOT FOUND THEN
    -- Concurrent update: re-read for idempotent/safe response.
    SELECT *
    INTO v_order
    FROM public.orders AS o
    WHERE o.id = p_order_id;

    IF v_order.payment_status = 'paid' AND v_order.payment_collected_at IS NOT NULL THEN
      RETURN QUERY SELECT false, v_order.id, v_order.payment_status, true,
        v_order.payment_collected_at, v_order.payment_collected_by, v_order.payment_collection_source;
      RETURN;
    END IF;
    RAISE EXCEPTION 'COD collection could not be applied';
  END IF;

  RETURN QUERY SELECT true, p_order_id, 'paid'::TEXT, false, v_now, p_actor_user_id, v_source;
END;
$$;

ALTER FUNCTION public.order_confirm_cod_collection(UUID, UUID, TEXT)
  OWNER TO postgres;

COMMENT ON FUNCTION public.order_confirm_cod_collection(UUID, UUID, TEXT) IS
  'Atomically confirms COD cash collection. Admins require admin role; riders require active assignment for the order. Sets payment_status=paid only on confirmed collection and records audit fields.';

REVOKE ALL ON FUNCTION public.order_confirm_cod_collection(UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.order_confirm_cod_collection(UUID, UUID, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.order_confirm_cod_collection(UUID, UUID, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.order_confirm_cod_collection(UUID, UUID, TEXT) TO service_role;

COMMIT;
