-- =============================================================================
-- Aahaa - Bind photo-claim retries to their original admin-rating payload
-- Migration: 20261161000000_admin_home_chef_photo_rating_retry_binding
--
-- Stores the exact rating submitted by the first atomic photo update. A consumed
-- claim can be retried only with the same kitchen, claim, and rating payload.
-- =============================================================================

BEGIN;

ALTER TABLE public.admin_kitchen_photo_uploads
  ADD COLUMN IF NOT EXISTS consumed_admin_rating NUMERIC(2, 1),
  ADD COLUMN IF NOT EXISTS consumed_admin_rating_recorded BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'admin_kitchen_photo_uploads_consumed_admin_rating_check'
      AND conrelid = 'public.admin_kitchen_photo_uploads'::regclass
  ) THEN
    ALTER TABLE public.admin_kitchen_photo_uploads
      ADD CONSTRAINT admin_kitchen_photo_uploads_consumed_admin_rating_check
      CHECK (
        NOT consumed_admin_rating_recorded
        OR consumed_admin_rating IS NULL
        OR (
          consumed_admin_rating >= 0
          AND consumed_admin_rating <= 5
          AND consumed_admin_rating * 10 = trunc(consumed_admin_rating * 10)
        )
      );
  END IF;
END;
$$;

COMMENT ON COLUMN public.admin_kitchen_photo_uploads.consumed_admin_rating IS
  'Admin rating submitted by the first atomic photo update using this upload claim.';
COMMENT ON COLUMN public.admin_kitchen_photo_uploads.consumed_admin_rating_recorded IS
  'True when consumed_admin_rating was recorded, including an intentional NULL rating.';

-- A consumed claim created before this migration has no trustworthy rating snapshot.
-- Do not infer it from cooks.admin_rating because a later rating edit may have changed it.
CREATE OR REPLACE FUNCTION public.admin_update_home_chef_photo_and_rating(
  p_kitchen_id UUID,
  p_admin_id UUID,
  p_admin_rating NUMERIC,
  p_token_hash TEXT DEFAULT NULL,
  p_claim_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_kitchen public.kitchens%ROWTYPE;
  v_cook public.cooks%ROWTYPE;
  v_upload public.admin_kitchen_photo_uploads%ROWTYPE;
  v_result JSONB;
  v_already_updated BOOLEAN := false;
BEGIN
  IF p_kitchen_id IS NULL OR p_admin_id IS NULL THEN
    RAISE EXCEPTION 'kitchen_id and admin_id are required' USING ERRCODE = '22023';
  END IF;
  IF p_admin_rating IS NOT NULL
     AND (p_admin_rating < 0 OR p_admin_rating > 5 OR p_admin_rating * 10 <> trunc(p_admin_rating * 10)) THEN
    RAISE EXCEPTION 'admin_rating must be between 0 and 5 with at most one decimal place'
      USING ERRCODE = '22023';
  END IF;
  IF (p_token_hash IS NULL) <> (p_claim_id IS NULL) THEN
    RAISE EXCEPTION 'photo token hash and claim id must be provided together'
      USING ERRCODE = '22023';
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

  IF NOT FOUND THEN
    RAISE EXCEPTION 'kitchen cook not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_token_hash IS NOT NULL THEN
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
      IF v_upload.consumed_claim_id IS DISTINCT FROM p_claim_id
         OR v_upload.consumed_by_kitchen_id IS DISTINCT FROM p_kitchen_id THEN
        RAISE EXCEPTION 'upload consume claim mismatch' USING ERRCODE = 'P0006';
      END IF;
      IF NOT v_upload.consumed_admin_rating_recorded THEN
        RAISE EXCEPTION
          'legacy consumed photo claim cannot validate the original rating; refresh kitchen details'
          USING ERRCODE = 'P0007';
      END IF;
      IF v_upload.consumed_admin_rating IS DISTINCT FROM p_admin_rating THEN
        RAISE EXCEPTION
          'photo update retry payload mismatch; retry the original save before changing the rating'
          USING ERRCODE = 'P0006';
      END IF;
      v_already_updated := true;
    ELSIF v_upload.status = 'active' THEN
      IF v_upload.expires_at <= now() THEN
        RAISE EXCEPTION 'upload token expired' USING ERRCODE = 'P0005';
      END IF;
    ELSIF v_upload.status = 'claimed' THEN
      IF v_upload.claim_id IS DISTINCT FROM p_claim_id
         OR v_upload.claim_expires_at IS NULL
         OR v_upload.claim_expires_at <= now()
         OR v_upload.expires_at <= now() THEN
        RAISE EXCEPTION 'upload claim is invalid or expired' USING ERRCODE = 'P0005';
      END IF;
    ELSE
      RAISE EXCEPTION 'upload cannot be consumed' USING ERRCODE = 'P0006';
    END IF;

    IF v_upload.bucket <> 'kitchen-photos'
       OR v_upload.storage_path NOT LIKE 'admin-uploads/%'
       OR position('..' in v_upload.storage_path) > 0
       OR position(E'\\' in v_upload.storage_path) > 0 THEN
      RAISE EXCEPTION 'stored upload record is invalid' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NOT v_already_updated THEN
    UPDATE public.cooks
    SET admin_rating = p_admin_rating,
        photo_url = CASE
          WHEN p_token_hash IS NOT NULL THEN v_upload.photo_url
          ELSE photo_url
        END,
        updated_at = now()
    WHERE id = v_cook.id
    RETURNING * INTO v_cook;

    IF p_token_hash IS NOT NULL THEN
      UPDATE public.admin_kitchen_photo_uploads
      SET status = 'consumed',
          consumed_at = now(),
          consumed_by_kitchen_id = p_kitchen_id,
          consumed_claim_id = p_claim_id,
          consumed_admin_rating = p_admin_rating,
          consumed_admin_rating_recorded = true,
          claim_id = NULL,
          claim_expires_at = NULL
      WHERE id = v_upload.id
        AND admin_id = p_admin_id
        AND (
          (v_upload.status = 'active' AND status = 'active')
          OR
          (v_upload.status = 'claimed' AND status = 'claimed' AND claim_id = p_claim_id)
        );

      IF NOT FOUND THEN
        RAISE EXCEPTION 'upload consume state changed' USING ERRCODE = '40001';
      END IF;
    END IF;
  END IF;

  SELECT jsonb_build_object(
    'id', k.id,
    'kitchenName', k.name,
    'cookId', c.id,
    'chefName', c.display_name,
    'isVerified', COALESCE(c.is_verified, false),
    'hasMenu', COALESCE(c.has_menu, false),
    'isVegetarian', c.is_vegetarian,
    'rating', c.rating,
    'adminRating', c.admin_rating,
    'reviewCount', COALESCE(c.review_count, 0),
    'fromPrice', c.from_price,
    'photoUrl', c.photo_url,
    'createdAt', k.created_at,
    'tagline', k.tagline,
    'description', c.blurb,
    'foodCategories', to_jsonb(COALESCE(k.food_categories, '{}'::TEXT[])),
    'availabilityStart', k.availability_start,
    'availabilityEnd', k.availability_end,
    'isActive', COALESCE(k.is_active, true),
    'archivedAt', k.archived_at
  )
  INTO v_result
  FROM public.kitchens k
  JOIN public.cooks c ON c.id = k.cook_id
  WHERE k.id = p_kitchen_id;

  RETURN v_result;
END;
$$;

ALTER FUNCTION public.admin_update_home_chef_photo_and_rating(UUID, UUID, NUMERIC, TEXT, UUID)
  OWNER TO postgres;

REVOKE ALL ON FUNCTION public.admin_update_home_chef_photo_and_rating(UUID, UUID, NUMERIC, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_home_chef_photo_and_rating(UUID, UUID, NUMERIC, TEXT, UUID)
  TO service_role;

COMMENT ON FUNCTION public.admin_update_home_chef_photo_and_rating(UUID, UUID, NUMERIC, TEXT, UUID) IS
  'Updates an existing cook admin_rating and photo atomically; consumed photo claims may be retried only with their original payload. service_role EXECUTE only.';

COMMIT;
