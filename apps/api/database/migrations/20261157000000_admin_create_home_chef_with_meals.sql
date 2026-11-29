-- =============================================================================
-- Aahaa - Admin Home Chef create with menu meals (atomic)
-- Migration: 20261157000000_admin_create_home_chef_with_meals
-- Target: Supabase PostgreSQL
--
-- Adds atomic kitchen+meals creation. Meals are inserted into dishes with
-- dish_tags (Veg/Non-Veg) and dish_images (gallery) as provided. Optional meal
-- photo upload tokens are claimed/consumed in the same transaction using the
-- existing admin_kitchen_photo_uploads registry.
--
-- Forward-only; do not edit previously applied migrations. Do not apply from agent.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_meals(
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
  p_availability_end TIME DEFAULT NULL,
  p_meals JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_kitchen JSONB;
  v_kitchen_id UUID;
  v_meal JSONB;
  v_meal_name TEXT;
  v_meal_description TEXT;
  v_meal_price NUMERIC;
  v_meal_category_code TEXT;
  v_meal_is_veg BOOLEAN;
  v_meal_photo_url TEXT;
  v_meal_sort_order INTEGER := 0;
  v_category_id UUID;
  v_dish_id UUID;
  v_code TEXT;
  v_code_base TEXT;
  v_code_try TEXT;
  v_suffix INTEGER;
  v_created_count INTEGER := 0;
BEGIN
  v_kitchen := public.admin_create_home_chef(
    p_kitchen_name,
    p_chef_name,
    p_tagline,
    p_blurb,
    p_offer_label,
    p_offer_type,
    p_from_price,
    p_photo_url,
    p_is_vegetarian,
    p_food_categories,
    p_availability_start,
    p_availability_end
  );

  v_kitchen_id := NULLIF(btrim(COALESCE(v_kitchen->>'id', '')), '')::UUID;
  IF v_kitchen_id IS NULL THEN
    RAISE EXCEPTION 'kitchen creation did not return id' USING ERRCODE = 'P0006';
  END IF;

  IF p_meals IS NULL THEN
    p_meals := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(p_meals) <> 'array' THEN
    RAISE EXCEPTION 'meals must be an array' USING ERRCODE = '22023';
  END IF;

  FOR v_meal IN SELECT value FROM jsonb_array_elements(p_meals)
  LOOP
    v_meal_name := NULLIF(btrim(COALESCE(v_meal->>'name', '')), '');
    IF v_meal_name IS NULL OR char_length(v_meal_name) < 1 THEN
      RAISE EXCEPTION 'meal name is required' USING ERRCODE = '22023';
    END IF;
    IF char_length(v_meal_name) > 160 THEN
      RAISE EXCEPTION 'meal name must be at most 160 characters' USING ERRCODE = '22023';
    END IF;

    v_meal_description := NULLIF(btrim(COALESCE(v_meal->>'description', '')), '');
    IF v_meal_description IS NOT NULL AND char_length(v_meal_description) > 2000 THEN
      RAISE EXCEPTION 'meal description must be at most 2000 characters' USING ERRCODE = '22023';
    END IF;

    IF v_meal->>'price' IS NULL OR btrim(v_meal->>'price') = '' THEN
      RAISE EXCEPTION 'meal price is required' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_meal_price := (v_meal->>'price')::NUMERIC;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'meal price must be a number' USING ERRCODE = '22023';
    END;
    IF v_meal_price <= 0 THEN
      RAISE EXCEPTION 'meal price must be greater than zero' USING ERRCODE = '22023';
    END IF;

    v_meal_category_code := NULLIF(lower(btrim(COALESCE(v_meal->>'categoryCode', ''))), '');
    IF v_meal_category_code IS NULL THEN
      RAISE EXCEPTION 'meal food category is required' USING ERRCODE = '22023';
    END IF;
    SELECT id INTO v_category_id
    FROM public.food_categories
    WHERE code = v_meal_category_code;
    IF v_category_id IS NULL THEN
      RAISE EXCEPTION 'meal food category is invalid: %', v_meal_category_code USING ERRCODE = '22023';
    END IF;

    IF v_meal ? 'isVegetarian' THEN
      IF jsonb_typeof(v_meal->'isVegetarian') = 'boolean' THEN
        v_meal_is_veg := (v_meal->>'isVegetarian')::BOOLEAN;
      ELSE
        RAISE EXCEPTION 'meal isVegetarian must be boolean' USING ERRCODE = '22023';
      END IF;
    ELSE
      v_meal_is_veg := NULL;
    END IF;

    v_meal_photo_url := NULLIF(btrim(COALESCE(v_meal->>'photoUrl', '')), '');
    IF v_meal_photo_url IS NOT NULL THEN
      IF v_meal_photo_url !~* '^https://([a-z0-9-]+\.)*([a-z0-9-]+)\.supabase\.co/storage/v1/object/public/(kitchen-photos|food-images)/.+' THEN
        RAISE EXCEPTION 'meal photo_url must be an https URL on an approved Supabase storage host (kitchen-photos or food-images)'
          USING ERRCODE = '22023';
      END IF;
    END IF;

    -- Generate a stable, unique dish code (required by orders/catalogue).
    v_code_base := regexp_replace(lower(btrim(v_meal_name)), '[^a-z0-9]+', '-', 'g');
    v_code_base := regexp_replace(v_code_base, '(^-+|-+$)', '', 'g');
    IF v_code_base = '' THEN
      v_code_base := 'meal';
    END IF;
    v_code_base := left(v_code_base, 48);
    v_code_try := v_code_base;
    v_suffix := 1;
    WHILE EXISTS (
      SELECT 1 FROM public.dishes WHERE kitchen_id = v_kitchen_id AND code = v_code_try
    ) LOOP
      v_suffix := v_suffix + 1;
      v_code_try := left(v_code_base, 48) || '-' || v_suffix::TEXT;
    END LOOP;
    v_code := v_code_try;

    INSERT INTO public.dishes (
      kitchen_id, category_id, code, name, price, description,
      is_available, sort_order
    )
    VALUES (
      v_kitchen_id, v_category_id, v_code, v_meal_name, v_meal_price, v_meal_description,
      true, v_meal_sort_order
    )
    RETURNING id INTO v_dish_id;

    IF v_meal_is_veg IS NOT NULL THEN
      INSERT INTO public.dish_tags (dish_id, label, sort_order)
      VALUES (v_dish_id, CASE WHEN v_meal_is_veg THEN 'Veg' ELSE 'Non-Veg' END, 0)
      ON CONFLICT (dish_id, label) DO NOTHING;
    END IF;

    IF v_meal_photo_url IS NOT NULL THEN
      INSERT INTO public.dish_images (dish_id, url, image_kind, label, sort_order)
      VALUES (v_dish_id, v_meal_photo_url, 'gallery', 'Main image', 0);
    END IF;

    v_meal_sort_order := v_meal_sort_order + 1;
    v_created_count := v_created_count + 1;
  END LOOP;

  IF v_created_count > 0 THEN
    UPDATE public.cooks
    SET has_menu = true
    WHERE id = NULLIF(btrim(COALESCE(v_kitchen->>'cookId', '')), '')::UUID;
  END IF;

  RETURN v_kitchen || jsonb_build_object(
    'mealsCreated', v_created_count,
    'hasMenu', (v_created_count > 0 OR COALESCE((v_kitchen->>'hasMenu')::BOOLEAN, false))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_meals(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_meals(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB
) TO service_role;

-- Atomic create + kitchen photo claim + meal photo claims + meals.
CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_photo_claim_with_meals(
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
  p_availability_end TIME DEFAULT NULL,
  p_meals JSONB DEFAULT '[]'::jsonb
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
  v_meal JSONB;
  v_meal_photo_token_hash TEXT;
  v_meal_photo_claim_id UUID;
  v_meal_upload public.admin_kitchen_photo_uploads%ROWTYPE;
  v_claimed_meal_upload_ids UUID[] := '{}'::UUID[];
  v_claimed_meal_claim_ids UUID[] := '{}'::UUID[];
  v_meals_resolved JSONB := '[]'::jsonb;
  v_meal_resolved JSONB;
  v_idx INTEGER := 0;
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

  IF p_meals IS NULL THEN p_meals := '[]'::jsonb; END IF;
  IF jsonb_typeof(p_meals) <> 'array' THEN
    RAISE EXCEPTION 'meals must be an array' USING ERRCODE = '22023';
  END IF;

  -- Lock kitchen photo upload row.
  SELECT * INTO v_upload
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
      'id', k.id, 'kitchenName', k.name, 'cookId', k.cook_id, 'chefName', c.display_name,
      'isVerified', COALESCE(c.is_verified, false), 'hasMenu', COALESCE(c.has_menu, false),
      'isVegetarian', c.is_vegetarian, 'rating', c.rating, 'reviewCount', COALESCE(c.review_count, 0),
      'fromPrice', c.from_price, 'photoUrl', c.photo_url, 'createdAt', k.created_at,
      'tagline', k.tagline, 'description', c.blurb,
      'foodCategories', to_jsonb(COALESCE(k.food_categories, '{}'::TEXT[])),
      'availabilityStart', k.availability_start::TEXT, 'availabilityEnd', k.availability_end::TEXT,
      'isActive', COALESCE(k.is_active, true), 'alreadyCreated', true
    )
    INTO v_existing
    FROM public.kitchens k JOIN public.cooks c ON c.id = k.cook_id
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

  -- Pre-claim meal photo uploads so they are consumed atomically with create.
  FOR v_meal IN SELECT value FROM jsonb_array_elements(p_meals)
  LOOP
    v_meal_resolved := v_meal;
    v_meal_photo_token_hash := NULLIF(btrim(COALESCE(v_meal->>'photoTokenHash', '')), '');
    v_meal_photo_claim_id := NULL;
    IF v_meal->>'photoClaimId' IS NOT NULL AND btrim(v_meal->>'photoClaimId') <> '' THEN
      BEGIN
        v_meal_photo_claim_id := (v_meal->>'photoClaimId')::UUID;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'meal photo claim id is invalid' USING ERRCODE = '22023';
      END;
    END IF;

    IF v_meal_photo_token_hash IS NOT NULL THEN
      IF v_meal_photo_claim_id IS NULL THEN
        RAISE EXCEPTION 'meal photo claim id is required' USING ERRCODE = '22023';
      END IF;

      SELECT * INTO v_meal_upload
      FROM public.admin_kitchen_photo_uploads
      WHERE token_hash = v_meal_photo_token_hash
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'meal upload not found' USING ERRCODE = 'P0002';
      END IF;
      IF v_meal_upload.admin_id <> p_admin_id THEN
        RAISE EXCEPTION 'meal upload not owned by admin' USING ERRCODE = '42501';
      END IF;
      IF v_meal_upload.status NOT IN ('active', 'claimed') THEN
        RAISE EXCEPTION 'meal upload cannot be consumed' USING ERRCODE = 'P0006';
      END IF;
      IF v_meal_upload.status = 'claimed' THEN
        IF v_meal_upload.claim_id IS DISTINCT FROM v_meal_photo_claim_id THEN
          RAISE EXCEPTION 'meal upload claim mismatch' USING ERRCODE = 'P0006';
        END IF;
        IF v_meal_upload.claim_expires_at IS NULL OR v_meal_upload.claim_expires_at <= now() THEN
          RAISE EXCEPTION 'meal upload claim expired' USING ERRCODE = 'P0005';
        END IF;
      END IF;
      IF v_meal_upload.expires_at <= now() THEN
        RAISE EXCEPTION 'meal upload token expired' USING ERRCODE = 'P0005';
      END IF;
      IF v_meal_upload.bucket <> 'kitchen-photos'
         OR v_meal_upload.storage_path NOT LIKE 'admin-uploads/%'
         OR position('..' in v_meal_upload.storage_path) > 0
         OR position(E'\\' in v_meal_upload.storage_path) > 0 THEN
        RAISE EXCEPTION 'stored meal upload record is invalid' USING ERRCODE = '22023';
      END IF;

      v_meal_resolved := v_meal_resolved || jsonb_build_object('photoUrl', v_meal_upload.photo_url);
      v_claimed_meal_upload_ids := array_append(v_claimed_meal_upload_ids, v_meal_upload.id);
      v_claimed_meal_claim_ids := array_append(v_claimed_meal_claim_ids, v_meal_photo_claim_id);
    END IF;

    v_meals_resolved := v_meals_resolved || jsonb_build_array(v_meal_resolved);
    v_idx := v_idx + 1;
  END LOOP;

  v_kitchen := public.admin_create_home_chef_with_meals(
    p_kitchen_name, p_chef_name, p_tagline, p_blurb, p_offer_label, p_offer_type,
    p_from_price, v_upload.photo_url, p_is_vegetarian, p_food_categories,
    p_availability_start, p_availability_end, v_meals_resolved
  );

  v_kitchen_id := NULLIF(btrim(COALESCE(v_kitchen->>'id', '')), '')::UUID;
  IF v_kitchen_id IS NULL THEN
    RAISE EXCEPTION 'kitchen creation did not return id' USING ERRCODE = 'P0006';
  END IF;

  UPDATE public.admin_kitchen_photo_uploads
  SET status = 'consumed', consumed_at = now(), consumed_by_kitchen_id = v_kitchen_id,
      consumed_claim_id = p_claim_id, claim_id = NULL, claim_expires_at = NULL
  WHERE id = v_upload.id
    AND admin_id = p_admin_id
    AND ((status = 'claimed' AND claim_id = p_claim_id) OR status = 'active');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'upload consume state changed' USING ERRCODE = '40001';
  END IF;

  -- Consume meal photo uploads.
  FOR v_idx IN 1..COALESCE(array_length(v_claimed_meal_upload_ids, 1), 0)
  LOOP
    UPDATE public.admin_kitchen_photo_uploads
    SET status = 'consumed', consumed_at = now(), consumed_by_kitchen_id = v_kitchen_id,
        consumed_claim_id = v_claimed_meal_claim_ids[v_idx], claim_id = NULL, claim_expires_at = NULL
    WHERE id = v_claimed_meal_upload_ids[v_idx]
      AND admin_id = p_admin_id
      AND ((status = 'claimed' AND claim_id = v_claimed_meal_claim_ids[v_idx]) OR status = 'active');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'meal upload consume state changed' USING ERRCODE = '40001';
    END IF;
  END LOOP;

  RETURN v_kitchen || jsonb_build_object('alreadyCreated', false);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_photo_claim_with_meals(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_photo_claim_with_meals(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB
) TO service_role;

-- No kitchen photo, but meals may include photo upload claims.
CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_meal_photo_claims(
  p_admin_id UUID,
  p_kitchen_name TEXT,
  p_chef_name TEXT,
  p_tagline TEXT DEFAULT NULL,
  p_blurb TEXT DEFAULT NULL,
  p_offer_label TEXT DEFAULT NULL,
  p_offer_type TEXT DEFAULT NULL,
  p_from_price NUMERIC DEFAULT NULL,
  p_is_vegetarian BOOLEAN DEFAULT NULL,
  p_food_categories TEXT[] DEFAULT NULL,
  p_availability_start TIME DEFAULT NULL,
  p_availability_end TIME DEFAULT NULL,
  p_meals JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_kitchen JSONB;
  v_kitchen_id UUID;
  v_meal JSONB;
  v_meal_photo_token_hash TEXT;
  v_meal_photo_claim_id UUID;
  v_meal_upload public.admin_kitchen_photo_uploads%ROWTYPE;
  v_claimed_meal_upload_ids UUID[] := '{}'::UUID[];
  v_claimed_meal_claim_ids UUID[] := '{}'::UUID[];
  v_meals_resolved JSONB := '[]'::jsonb;
  v_meal_resolved JSONB;
  v_idx INTEGER := 0;
BEGIN
  IF p_admin_id IS NULL THEN
    RAISE EXCEPTION 'admin_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_meals IS NULL THEN p_meals := '[]'::jsonb; END IF;
  IF jsonb_typeof(p_meals) <> 'array' THEN
    RAISE EXCEPTION 'meals must be an array' USING ERRCODE = '22023';
  END IF;

  FOR v_meal IN SELECT value FROM jsonb_array_elements(p_meals)
  LOOP
    v_meal_resolved := v_meal;
    v_meal_photo_token_hash := NULLIF(btrim(COALESCE(v_meal->>'photoTokenHash', '')), '');
    v_meal_photo_claim_id := NULL;
    IF v_meal->>'photoClaimId' IS NOT NULL AND btrim(v_meal->>'photoClaimId') <> '' THEN
      BEGIN
        v_meal_photo_claim_id := (v_meal->>'photoClaimId')::UUID;
      EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'meal photo claim id is invalid' USING ERRCODE = '22023';
      END;
    END IF;

    IF v_meal_photo_token_hash IS NOT NULL THEN
      IF v_meal_photo_claim_id IS NULL THEN
        RAISE EXCEPTION 'meal photo claim id is required' USING ERRCODE = '22023';
      END IF;
      SELECT * INTO v_meal_upload
      FROM public.admin_kitchen_photo_uploads
      WHERE token_hash = v_meal_photo_token_hash
      FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'meal upload not found' USING ERRCODE = 'P0002'; END IF;
      IF v_meal_upload.admin_id <> p_admin_id THEN RAISE EXCEPTION 'meal upload not owned by admin' USING ERRCODE = '42501'; END IF;
      IF v_meal_upload.status NOT IN ('active', 'claimed') THEN RAISE EXCEPTION 'meal upload cannot be consumed' USING ERRCODE = 'P0006'; END IF;
      IF v_meal_upload.status = 'claimed' THEN
        IF v_meal_upload.claim_id IS DISTINCT FROM v_meal_photo_claim_id THEN RAISE EXCEPTION 'meal upload claim mismatch' USING ERRCODE = 'P0006'; END IF;
        IF v_meal_upload.claim_expires_at IS NULL OR v_meal_upload.claim_expires_at <= now() THEN RAISE EXCEPTION 'meal upload claim expired' USING ERRCODE = 'P0005'; END IF;
      END IF;
      IF v_meal_upload.expires_at <= now() THEN RAISE EXCEPTION 'meal upload token expired' USING ERRCODE = 'P0005'; END IF;
      IF v_meal_upload.bucket <> 'kitchen-photos'
         OR v_meal_upload.storage_path NOT LIKE 'admin-uploads/%'
         OR position('..' in v_meal_upload.storage_path) > 0
         OR position(E'\\' in v_meal_upload.storage_path) > 0 THEN
        RAISE EXCEPTION 'stored meal upload record is invalid' USING ERRCODE = '22023';
      END IF;
      v_meal_resolved := v_meal_resolved || jsonb_build_object('photoUrl', v_meal_upload.photo_url);
      v_claimed_meal_upload_ids := array_append(v_claimed_meal_upload_ids, v_meal_upload.id);
      v_claimed_meal_claim_ids := array_append(v_claimed_meal_claim_ids, v_meal_photo_claim_id);
    END IF;
    v_meals_resolved := v_meals_resolved || jsonb_build_array(v_meal_resolved);
  END LOOP;

  v_kitchen := public.admin_create_home_chef_with_meals(
    p_kitchen_name, p_chef_name, p_tagline, p_blurb, p_offer_label, p_offer_type,
    p_from_price, NULL, p_is_vegetarian, p_food_categories,
    p_availability_start, p_availability_end, v_meals_resolved
  );

  v_kitchen_id := NULLIF(btrim(COALESCE(v_kitchen->>'id', '')), '')::UUID;
  IF v_kitchen_id IS NULL THEN
    RAISE EXCEPTION 'kitchen creation did not return id' USING ERRCODE = 'P0006';
  END IF;

  FOR v_idx IN 1..COALESCE(array_length(v_claimed_meal_upload_ids, 1), 0)
  LOOP
    UPDATE public.admin_kitchen_photo_uploads
    SET status = 'consumed', consumed_at = now(), consumed_by_kitchen_id = v_kitchen_id,
        consumed_claim_id = v_claimed_meal_claim_ids[v_idx], claim_id = NULL, claim_expires_at = NULL
    WHERE id = v_claimed_meal_upload_ids[v_idx]
      AND admin_id = p_admin_id
      AND ((status = 'claimed' AND claim_id = v_claimed_meal_claim_ids[v_idx]) OR status = 'active');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'meal upload consume state changed' USING ERRCODE = '40001';
    END IF;
  END LOOP;

  RETURN v_kitchen || jsonb_build_object('alreadyCreated', false);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_meal_photo_claims(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, BOOLEAN, TEXT[], TIME, TIME, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_meal_photo_claims(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, BOOLEAN, TEXT[], TIME, TIME, JSONB
) TO service_role;

COMMIT;
