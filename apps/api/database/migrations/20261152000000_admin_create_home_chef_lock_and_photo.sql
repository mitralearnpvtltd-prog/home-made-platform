-- =============================================================================
-- Aahaa — Admin create home chef: concurrent name lock + RPC photo validation
-- Migration: 20261152000000_admin_create_home_chef_lock_and_photo
-- Target: Supabase PostgreSQL
--
-- - Replaces admin_create_home_chef body (same signature)
-- - Transaction-scoped advisory lock on normalized kitchen name, then duplicate check
-- - No UNIQUE constraint (safe if legacy duplicate names already exist)
-- - Does not UPDATE/DELETE existing kitchens
-- - Validates p_photo_url inside the RPC (HTTPS + *.supabase.co storage paths)
-- - Preserves: atomic inserts, is_verified=false, service_role EXECUTE only
-- Nest: AuthGuard + AdminGuard + service_role. Do not apply from the agent.
-- =============================================================================

BEGIN;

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
DECLARE
  v_kitchen_name TEXT := btrim(COALESCE(p_kitchen_name, ''));
  v_chef_name TEXT := btrim(COALESCE(p_chef_name, ''));
  v_tagline TEXT := NULLIF(btrim(COALESCE(p_tagline, '')), '');
  v_blurb TEXT := NULLIF(btrim(COALESCE(p_blurb, '')), '');
  v_offer_label TEXT := NULLIF(btrim(COALESCE(p_offer_label, '')), '');
  v_offer_type TEXT := NULLIF(btrim(COALESCE(p_offer_type, '')), '');
  v_photo_url TEXT := NULLIF(btrim(COALESCE(p_photo_url, '')), '');
  v_name_key TEXT;
  v_cook_id UUID;
  v_kitchen_id UUID;
  v_created_at TIMESTAMPTZ;
  -- Fixed advisory-lock namespace for kitchen-name serialization (not a table OID).
  c_lock_ns CONSTANT INTEGER := 611520001;
BEGIN
  IF char_length(v_kitchen_name) < 2 THEN
    RAISE EXCEPTION 'kitchen_name is required'
      USING ERRCODE = '22023';
  END IF;
  IF char_length(v_chef_name) < 2 THEN
    RAISE EXCEPTION 'chef_name is required'
      USING ERRCODE = '22023';
  END IF;

  IF v_offer_type IS NOT NULL
     AND v_offer_type NOT IN ('meals-snacks', 'snacks') THEN
    RAISE EXCEPTION 'offer_type must be meals-snacks or snacks'
      USING ERRCODE = '22023';
  END IF;

  IF p_from_price IS NOT NULL AND p_from_price < 0 THEN
    RAISE EXCEPTION 'from_price must be non-negative'
      USING ERRCODE = '22023';
  END IF;

  -- RPC-owned photo validation (do not rely only on Nest DTO).
  IF v_photo_url IS NOT NULL THEN
    IF v_photo_url !~* '^https://([a-z0-9-]+\.)*([a-z0-9-]+)\.supabase\.co/storage/v1/object/public/(kitchen-photos|food-images)/.+' THEN
      RAISE EXCEPTION 'photo_url must be an https URL on an approved Supabase storage host (kitchen-photos or food-images)'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Serialize creates for the same normalized kitchen name within this transaction.
  -- Lock is released automatically on commit/rollback. No UNIQUE constraint added.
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
    tagline
  )
  VALUES (
    v_cook_id,
    v_kitchen_name,
    v_tagline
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
    'tagline', v_tagline
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_create_home_chef(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_create_home_chef(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) TO service_role;

COMMENT ON FUNCTION public.admin_create_home_chef(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) IS
  'Admin catalogue create: atomic cook+kitchen insert; advisory lock on normalized kitchen name; RPC photo_url validation; is_verified=false; service_role only.';

COMMIT;
