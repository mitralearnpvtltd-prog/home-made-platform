-- Add public rating and review-count inputs to admin kitchen creation.
-- Creation wrappers keep the existing atomic photo and meal flows intact.
-- Do not apply from the agent.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_attach_kitchen_review_summary(
  p_kitchen JSONB,
  p_rating NUMERIC,
  p_review_count INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cook_id UUID;
  v_review_count INTEGER := COALESCE(p_review_count, 0);
BEGIN
  IF p_rating IS NOT NULL
     AND (p_rating < 0 OR p_rating > 5 OR p_rating <> round(p_rating, 1)) THEN
    RAISE EXCEPTION 'rating must be between 0 and 5 with at most one decimal place'
      USING ERRCODE = '22023';
  END IF;
  IF v_review_count < 0 THEN
    RAISE EXCEPTION 'review_count must be non-negative' USING ERRCODE = '22023';
  END IF;
  IF p_kitchen IS NULL THEN
    RAISE EXCEPTION 'kitchen creation returned no result' USING ERRCODE = 'P0006';
  END IF;
  IF COALESCE((p_kitchen->>'alreadyCreated')::BOOLEAN, false) THEN
    RETURN p_kitchen;
  END IF;

  v_cook_id := NULLIF(btrim(COALESCE(p_kitchen->>'cookId', '')), '')::UUID;
  IF v_cook_id IS NULL THEN
    RAISE EXCEPTION 'kitchen creation did not return cook id' USING ERRCODE = 'P0006';
  END IF;

  UPDATE public.cooks
  SET rating = p_rating,
      review_count = v_review_count
  WHERE id = v_cook_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'created cook was not found' USING ERRCODE = 'P0006';
  END IF;

  RETURN p_kitchen || jsonb_build_object(
    'rating', p_rating,
    'reviewCount', v_review_count
  );
END;
$$;

ALTER FUNCTION public.admin_attach_kitchen_review_summary(JSONB, NUMERIC, INTEGER)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_attach_kitchen_review_summary(JSONB, NUMERIC, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_review_summary(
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
  p_rating NUMERIC DEFAULT NULL,
  p_review_count INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT public.admin_attach_kitchen_review_summary(
    public.admin_create_home_chef(
      p_kitchen_name, p_chef_name, p_tagline, p_blurb, p_offer_label,
      p_offer_type, p_from_price, p_photo_url, p_is_vegetarian,
      p_food_categories, p_availability_start, p_availability_end
    ),
    p_rating,
    p_review_count
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_photo_claim_review_summary(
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
  p_rating NUMERIC DEFAULT NULL,
  p_review_count INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT public.admin_attach_kitchen_review_summary(
    public.admin_create_home_chef_with_photo_claim(
      p_token_hash, p_admin_id, p_claim_id, p_kitchen_name, p_chef_name,
      p_tagline, p_blurb, p_offer_label, p_offer_type, p_from_price,
      p_photo_url, p_is_vegetarian, p_food_categories,
      p_availability_start, p_availability_end
    ),
    p_rating,
    p_review_count
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_meals_review_summary(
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
  p_meals JSONB DEFAULT '[]'::JSONB,
  p_rating NUMERIC DEFAULT NULL,
  p_review_count INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT public.admin_attach_kitchen_review_summary(
    public.admin_create_home_chef_with_meals(
      p_kitchen_name, p_chef_name, p_tagline, p_blurb, p_offer_label,
      p_offer_type, p_from_price, p_photo_url, p_is_vegetarian,
      p_food_categories, p_availability_start, p_availability_end, p_meals
    ),
    p_rating,
    p_review_count
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_photo_claim_with_meals_review_summary(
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
  p_meals JSONB DEFAULT '[]'::JSONB,
  p_rating NUMERIC DEFAULT NULL,
  p_review_count INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT public.admin_attach_kitchen_review_summary(
    public.admin_create_home_chef_with_photo_claim_with_meals(
      p_token_hash, p_admin_id, p_claim_id, p_kitchen_name, p_chef_name,
      p_tagline, p_blurb, p_offer_label, p_offer_type, p_from_price,
      p_photo_url, p_is_vegetarian, p_food_categories,
      p_availability_start, p_availability_end, p_meals
    ),
    p_rating,
    p_review_count
  );
$$;

CREATE OR REPLACE FUNCTION public.admin_create_home_chef_with_meal_photo_claims_review_summary(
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
  p_meals JSONB DEFAULT '[]'::JSONB,
  p_rating NUMERIC DEFAULT NULL,
  p_review_count INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE SQL
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT public.admin_attach_kitchen_review_summary(
    public.admin_create_home_chef_with_meal_photo_claims(
      p_admin_id, p_kitchen_name, p_chef_name, p_tagline, p_blurb,
      p_offer_label, p_offer_type, p_from_price, p_is_vegetarian,
      p_food_categories, p_availability_start, p_availability_end, p_meals
    ),
    p_rating,
    p_review_count
  );
$$;

ALTER FUNCTION public.admin_create_home_chef_with_review_summary(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, NUMERIC, INTEGER
) OWNER TO postgres;
ALTER FUNCTION public.admin_create_home_chef_with_photo_claim_review_summary(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, NUMERIC, INTEGER
) OWNER TO postgres;
ALTER FUNCTION public.admin_create_home_chef_with_meals_review_summary(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) OWNER TO postgres;
ALTER FUNCTION public.admin_create_home_chef_with_photo_claim_with_meals_review_summary(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) OWNER TO postgres;
ALTER FUNCTION public.admin_create_home_chef_with_meal_photo_claims_review_summary(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_review_summary(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, NUMERIC, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_review_summary(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, NUMERIC, INTEGER
) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_photo_claim_review_summary(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, NUMERIC, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_photo_claim_review_summary(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, NUMERIC, INTEGER
) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_meals_review_summary(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_meals_review_summary(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_photo_claim_with_meals_review_summary(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_photo_claim_with_meals_review_summary(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_meal_photo_claims_review_summary(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_meal_photo_claims_review_summary(
  UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, BOOLEAN, TEXT[], TIME, TIME, JSONB, NUMERIC, INTEGER
) TO service_role;

COMMIT;
