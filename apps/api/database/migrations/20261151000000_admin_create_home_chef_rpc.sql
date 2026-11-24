-- =============================================================================
-- Aahaa — Admin create home chef atomic RPC + least-privilege grants
-- Migration: 20261151000000_admin_create_home_chef_rpc
-- Target: Supabase PostgreSQL
--
-- - Atomic cook + kitchen insert in one transaction (function body)
-- - Duplicate kitchen name rejected (case-insensitive trim match)
-- - is_verified forced false for admin-created catalogue cooks
-- - Revoke broad DELETE on cooks from 20261150000000
-- - EXECUTE granted only to service_role; search_path pinned to public
-- Nest: AuthGuard + AdminGuard + service_role. Do not apply from the agent.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Least privilege: drop broad DELETE; keep create-capable grants
-- -----------------------------------------------------------------------------
REVOKE DELETE ON TABLE public.cooks FROM service_role;

GRANT SELECT, INSERT ON TABLE public.cooks TO service_role;
GRANT SELECT, INSERT ON TABLE public.kitchens TO service_role;

-- -----------------------------------------------------------------------------
-- 2. Atomic create RPC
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
  v_cook_id UUID;
  v_kitchen_id UUID;
  v_created_at TIMESTAMPTZ;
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

  IF EXISTS (
    SELECT 1
    FROM public.kitchens k
    WHERE lower(btrim(k.name)) = lower(v_kitchen_name)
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
  'Admin catalogue create: inserts cooks + kitchens atomically. service_role only. Forces is_verified=false and account_id=null.';

COMMIT;
