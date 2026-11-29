-- =============================================================================
-- Aahaa - Admin Home Chef workflow completion
-- Migration: 20261156000000_admin_home_chef_workflow_completion
-- Target: Supabase PostgreSQL
--
-- Adds kitchen workflow fields, updates admin create RPCs to accept them,
-- and provides a secure admin delete/archive RPC. Forward-only; do not
-- edit previously applied migrations. Do not apply from the agent.
-- =============================================================================

BEGIN;

ALTER TABLE public.kitchens
  ADD COLUMN IF NOT EXISTS food_categories TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  ADD COLUMN IF NOT EXISTS availability_start TIME,
  ADD COLUMN IF NOT EXISTS availability_end TIME,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

ALTER TABLE public.kitchens
  DROP CONSTRAINT IF EXISTS kitchens_food_categories_valid;
ALTER TABLE public.kitchens
  ADD CONSTRAINT kitchens_food_categories_valid CHECK (
    food_categories <@ ARRAY['Meals','Snacks','Breakfast','Lunch','Dinner','Beverages']::TEXT[]
  );

ALTER TABLE public.kitchens
  DROP CONSTRAINT IF EXISTS kitchens_availability_range_valid;
ALTER TABLE public.kitchens
  ADD CONSTRAINT kitchens_availability_range_valid CHECK (
    (availability_start IS NULL AND availability_end IS NULL)
    OR (
      availability_start IS NOT NULL
      AND availability_end IS NOT NULL
      AND availability_end > availability_start
    )
  );

CREATE INDEX IF NOT EXISTS kitchens_is_active_idx ON public.kitchens (is_active);

COMMENT ON COLUMN public.kitchens.food_categories IS
  'Admin-selected kitchen food categories displayed on customer listing.';
COMMENT ON COLUMN public.kitchens.availability_start IS
  'Kitchen availability start time (local wall-clock time).';
COMMENT ON COLUMN public.kitchens.availability_end IS
  'Kitchen availability end time (local wall-clock time).';
COMMENT ON COLUMN public.kitchens.is_active IS
  'False when kitchen is archived/deactivated by admin; archived kitchens are hidden from public listing.';

-- -----------------------------------------------------------------------------
-- Replace admin_create_home_chef with workflow fields.
-- Keep old 9-arg signature delegating to new implementation for compatibility.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_create_home_chef(
  p_kitchen_name TEXT,
  p_chef_name TEXT,
  p_tagline TEXT DEFAULT NULL,
  p_blurb TEXT DEFAULT NULL,
  p_offer_label TEXT DEFAULT NULL,
  p_offer_type TEXT DEFAULT NULL,
  p_from_price NUMERIC DEFAULT NULL,
  p_photo_url TEXT DEFAULT NULL,
  p_is_vegetarian BOOLEAN DEFAULT NULL,
  p_food_categories TEXT[] DEFAULT NULL,
  p_availability_start TIME DEFAULT NULL,
  p_availability_end TIME DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_kitchen_name TEXT := btrim(COALESCE(p_kitchen_name, ''));
  v_chef_name TEXT := btrim(COALESCE(p_chef_name, ''));
  v_tagline TEXT := NULLIF(btrim(COALESCE(p_tagline, '')), '');
  v_blurb TEXT := NULLIF(btrim(COALESCE(p_blurb, '')), '');
  v_offer_label TEXT := NULLIF(btrim(COALESCE(p_offer_label, '')), '');
  v_offer_type TEXT := NULLIF(btrim(COALESCE(p_offer_type, '')), '');
  v_photo_url TEXT := NULLIF(btrim(COALESCE(p_photo_url, '')), '');
  v_food_categories TEXT[] := COALESCE(p_food_categories, '{}'::TEXT[]);
  v_name_key TEXT;
  v_cook_id UUID;
  v_kitchen_id UUID;
  v_created_at TIMESTAMPTZ;
  c_lock_ns CONSTANT INTEGER := 611520001;
  v_allowed_categories CONSTANT TEXT[] := ARRAY['Meals','Snacks','Breakfast','Lunch','Dinner','Beverages']::TEXT[];
  v_category TEXT;
BEGIN
  IF char_length(v_kitchen_name) < 2 THEN
    RAISE EXCEPTION 'kitchen_name is required' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_chef_name) < 2 THEN
    RAISE EXCEPTION 'chef_name is required' USING ERRCODE = '22023';
  END IF;

  IF v_offer_type IS NOT NULL
     AND v_offer_type NOT IN ('meals-snacks', 'snacks') THEN
    RAISE EXCEPTION 'offer_type must be meals-snacks or snacks' USING ERRCODE = '22023';
  END IF;

  IF p_from_price IS NOT NULL AND p_from_price < 0 THEN
    RAISE EXCEPTION 'from_price must be non-negative' USING ERRCODE = '22023';
  END IF;

  IF v_photo_url IS NOT NULL THEN
    IF v_photo_url !~* '^https://([a-z0-9-]+\.)*([a-z0-9-]+)\.supabase\.co/storage/v1/object/public/(kitchen-photos|food-images)/.+' THEN
      RAISE EXCEPTION 'photo_url must be an https URL on an approved Supabase storage host (kitchen-photos or food-images)'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF COALESCE(array_length(v_food_categories, 1), 0) > 0 THEN
    FOREACH v_category IN ARRAY v_food_categories LOOP
      IF NOT (v_category = ANY(v_allowed_categories)) THEN
        RAISE EXCEPTION 'food_categories contains unsupported value: %', v_category USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;

  IF (p_availability_start IS NULL) <> (p_availability_end IS NULL) THEN
    RAISE EXCEPTION 'availability_start and availability_end must both be provided' USING ERRCODE = '22023';
  END IF;
  IF p_availability_start IS NOT NULL AND p_availability_end IS NOT NULL
     AND p_availability_end <= p_availability_start THEN
    RAISE EXCEPTION 'availability_end must be after availability_start' USING ERRCODE = '22023';
  END IF;

  v_name_key := lower(v_kitchen_name);
  PERFORM pg_advisory_xact_lock(c_lock_ns, hashtext(v_name_key));

  IF EXISTS (
    SELECT 1
    FROM public.kitchens k
    WHERE lower(btrim(k.name)) = v_name_key
  ) THEN
    RAISE EXCEPTION 'A kitchen with this name already exists'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.cooks (
    account_id,
    display_name,
    blurb,
    offer_label,
    offer_type,
    from_price,
    photo_url,
    has_menu,
    is_verified,
    is_vegetarian,
    rating,
    review_count
  )
  VALUES (
    NULL,
    v_chef_name,
    v_blurb,
    v_offer_label,
    v_offer_type,
    p_from_price,
    v_photo_url,
    false,
    false,
    p_is_vegetarian,
    NULL,
    0
  )
  RETURNING id INTO v_cook_id;

  INSERT INTO public.kitchens (
    cook_id,
    name,
    tagline,
    food_categories,
    availability_start,
    availability_end,
    is_active
  )
  VALUES (
    v_cook_id,
    v_kitchen_name,
    v_tagline,
    v_food_categories,
    p_availability_start,
    p_availability_end,
    true
  )
  RETURNING id, created_at INTO v_kitchen_id, v_created_at;

  RETURN jsonb_build_object(
    'id', v_kitchen_id,
    'kitchenName', v_kitchen_name,
    'cookId', v_cook_id,
    'chefName', v_chef_name,
    'isVerified', false,
    'hasMenu', false,
    'isVegetarian', p_is_vegetarian,
    'rating', NULL,
    'reviewCount', 0,
    'fromPrice', p_from_price,
    'photoUrl', v_photo_url,
    'createdAt', v_created_at,
    'tagline', v_tagline,
    'description', v_blurb,
    'foodCategories', to_jsonb(v_food_categories),
    'availabilityStart', p_availability_start::TEXT,
    'availabilityEnd', p_availability_end::TEXT,
    'isActive', true
  );
END;
$$;

-- Old 9-arg compatibility wrapper (avoids overload ambiguity by explicit args).
CREATE OR REPLACE FUNCTION public.admin_create_home_chef(
  p_kitchen_name TEXT,
  p_chef_name TEXT,
  p_tagline TEXT DEFAULT NULL,
  p_blurb TEXT DEFAULT NULL,
  p_offer_label TEXT DEFAULT NULL,
  p_offer_type TEXT DEFAULT NULL,
  p_from_price NUMERIC DEFAULT NULL,
  p_photo_url TEXT DEFAULT NULL,
  p_is_vegetarian BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RETURN public.admin_create_home_chef(
    p_kitchen_name,
    p_chef_name,
    p_tagline,
    p_blurb,
    p_offer_label,
    p_offer_type,
    p_from_price,
    p_photo_url,
    p_is_vegetarian,
    NULL,
    NULL,
    NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_home_chef(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME
) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_home_chef(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) TO service_role;

-- -----------------------------------------------------------------------------
-- Replace atomic create+consume to pass workflow fields through.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_photo_claim(
  p_token_hash TEXT,
  p_admin_id UUID,
  p_claim_id UUID,
  p_kitchen_name TEXT,
  p_chef_name TEXT,
  p_tagline TEXT DEFAULT NULL,
  p_blurb TEXT DEFAULT NULL,
  p_offer_label TEXT DEFAULT NULL,
  p_offer_type TEXT DEFAULT NULL,
  p_from_price NUMERIC DEFAULT NULL,
  p_photo_url TEXT DEFAULT NULL,
  p_is_vegetarian BOOLEAN DEFAULT NULL,
  p_food_categories TEXT[] DEFAULT NULL,
  p_availability_start TIME DEFAULT NULL,
  p_availability_end TIME DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_upload public.admin_kitchen_photo_uploads%ROWTYPE;
  v_kitchen JSONB;
  v_kitchen_id UUID;
  v_existing JSONB;
BEGIN
  IF p_token_hash IS NULL OR btrim(p_token_hash) = '' THEN
    RAISE EXCEPTION 'token_hash is required' USING ERRCODE = '22023';
  END IF;
  IF p_admin_id IS NULL THEN
    RAISE EXCEPTION 'admin_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_claim_id IS NULL THEN
    RAISE EXCEPTION 'claim_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_upload
  FROM public.admin_kitchen_photo_uploads
  WHERE token_hash = btrim(p_token_hash)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'upload not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_upload.admin_id <> p_admin_id THEN
    RAISE EXCEPTION 'upload not owned by admin' USING ERRCODE = '42501';
  END IF;

  IF v_upload.status = 'consumed' THEN
    IF v_upload.consumed_claim_id IS DISTINCT FROM p_claim_id THEN
      RAISE EXCEPTION 'upload consume claim mismatch' USING ERRCODE = 'P0006';
    END IF;
    IF v_upload.consumed_by_kitchen_id IS NULL THEN
      RAISE EXCEPTION 'consumed upload missing kitchen reference' USING ERRCODE = 'P0006';
    END IF;

    SELECT jsonb_build_object(
      'id', k.id,
      'kitchenName', k.name,
      'cookId', k.cook_id,
      'chefName', c.display_name,
      'isVerified', COALESCE(c.is_verified, false),
      'hasMenu', COALESCE(c.has_menu, false),
      'isVegetarian', c.is_vegetarian,
      'rating', c.rating,
      'reviewCount', COALESCE(c.review_count, 0),
      'fromPrice', c.from_price,
      'photoUrl', c.photo_url,
      'createdAt', k.created_at,
      'tagline', k.tagline,
      'description', c.blurb,
      'foodCategories', to_jsonb(COALESCE(k.food_categories, '{}'::TEXT[])),
      'availabilityStart', k.availability_start::TEXT,
      'availabilityEnd', k.availability_end::TEXT,
      'isActive', COALESCE(k.is_active, true),
      'alreadyCreated', true
    )
    INTO v_existing
    FROM public.kitchens k
    JOIN public.cooks c ON c.id = k.cook_id
    WHERE k.id = v_upload.consumed_by_kitchen_id;

    IF v_existing IS NULL THEN
      RAISE EXCEPTION 'consumed upload kitchen not found' USING ERRCODE = 'P0002';
    END IF;

    RETURN v_existing;
  END IF;

  IF v_upload.status NOT IN ('active', 'claimed') THEN
    RAISE EXCEPTION 'upload cannot be consumed' USING ERRCODE = 'P0006';
  END IF;

  IF v_upload.status = 'claimed' THEN
    IF v_upload.claim_id IS DISTINCT FROM p_claim_id THEN
      RAISE EXCEPTION 'upload claim mismatch' USING ERRCODE = 'P0006';
    END IF;
    IF v_upload.claim_expires_at IS NULL OR v_upload.claim_expires_at <= now() THEN
      RAISE EXCEPTION 'upload claim expired' USING ERRCODE = 'P0005';
    END IF;
  END IF;

  IF v_upload.expires_at <= now() THEN
    RAISE EXCEPTION 'upload token expired' USING ERRCODE = 'P0005';
  END IF;
  IF v_upload.bucket <> 'kitchen-photos'
     OR v_upload.storage_path NOT LIKE 'admin-uploads/%'
     OR position('..' in v_upload.storage_path) > 0
     OR position(E'\\' in v_upload.storage_path) > 0 THEN
    RAISE EXCEPTION 'stored upload record is invalid' USING ERRCODE = '22023';
  END IF;

  v_kitchen := public.admin_create_home_chef(
    p_kitchen_name,
    p_chef_name,
    p_tagline,
    p_blurb,
    p_offer_label,
    p_offer_type,
    p_from_price,
    v_upload.photo_url,
    p_is_vegetarian,
    p_food_categories,
    p_availability_start,
    p_availability_end
  );

  v_kitchen_id := NULLIF(btrim(COALESCE(v_kitchen->>'id', '')), '')::UUID;
  IF v_kitchen_id IS NULL THEN
    RAISE EXCEPTION 'kitchen creation did not return id' USING ERRCODE = 'P0006';
  END IF;

  UPDATE public.admin_kitchen_photo_uploads
  SET status = 'consumed',
      consumed_at = now(),
      consumed_by_kitchen_id = v_kitchen_id,
      consumed_claim_id = p_claim_id,
      claim_id = NULL,
      claim_expires_at = NULL
  WHERE id = v_upload.id
    AND admin_id = p_admin_id
    AND (
      (status = 'claimed' AND claim_id = p_claim_id)
      OR (status = 'active')
    );

  IF NOT FOUND THEN
    RAISE EXCEPTION 'upload consume state changed' USING ERRCODE = '40001';
  END IF;

  RETURN v_kitchen || jsonb_build_object('alreadyCreated', false);
END;
$$;

-- 12-arg compatibility wrapper for old callers.
CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_photo_claim(
  p_token_hash TEXT,
  p_admin_id UUID,
  p_claim_id UUID,
  p_kitchen_name TEXT,
  p_chef_name TEXT,
  p_tagline TEXT DEFAULT NULL,
  p_blurb TEXT DEFAULT NULL,
  p_offer_label TEXT DEFAULT NULL,
  p_offer_type TEXT DEFAULT NULL,
  p_from_price NUMERIC DEFAULT NULL,
  p_photo_url TEXT DEFAULT NULL,
  p_is_vegetarian BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  RETURN public.admin_create_home_chef_with_photo_claim(
    p_token_hash, p_admin_id, p_claim_id, p_kitchen_name, p_chef_name,
    p_tagline, p_blurb, p_offer_label, p_offer_type, p_from_price, p_photo_url, p_is_vegetarian,
    NULL, NULL, NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_photo_claim(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_photo_claim(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME
) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_photo_claim(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_photo_claim(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) TO service_role;

-- -----------------------------------------------------------------------------
-- Secure admin kitchen delete/archive.
-- Archives (deactivates) if historical/dependent records exist; hard-deletes
-- only when safe. Returns action and photo info for backend storage cleanup.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_delete_or_archive_kitchen(
  p_kitchen_id UUID,
  p_admin_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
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

REVOKE ALL ON FUNCTION public.admin_delete_or_archive_kitchen(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_or_archive_kitchen(UUID, UUID) TO service_role;

COMMENT ON FUNCTION public.admin_delete_or_archive_kitchen(UUID, UUID) IS
  'Admin-only secure kitchen removal: archives when historical/dependent records exist, hard-deletes only when safe. service_role only.';

COMMIT;
