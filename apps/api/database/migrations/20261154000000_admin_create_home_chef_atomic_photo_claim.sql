-- =============================================================================
-- Aahaa - Atomic admin home chef create + photo upload consume
-- Migration: 20261154000000_admin_create_home_chef_atomic_photo_claim
-- Target: Supabase PostgreSQL
--
-- Fixes the high-severity defect where createKitchen could succeed but consume
-- fail/crash, leaving a claimed upload recoverable to cleanup_pending and
-- deleting a storage object already referenced by a kitchen.
--
-- This RPC performs kitchen creation and upload consumption in one PostgreSQL
-- transaction. It locks the claimed upload row, validates token hash/admin/claim/
-- lease, creates cook+kitchen (reusing admin_create_home_chef), and marks the
-- upload consumed with consumed_by_kitchen_id and consumed_claim_id. All steps
-- commit or roll back together.
--
-- Idempotent retry: if the same admin+token hash+claim already consumed the
-- upload for a kitchen, return that existing kitchen (no duplicate create).
-- A different admin or claim ID never receives that result.
--
-- Do not apply from the agent.
-- =============================================================================

BEGIN;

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

  -- Lock upload row for the entire transaction. This prevents concurrent
  -- cleanup/release/recovery transitions while create+consume is in progress.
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

  -- Safe retry for lost response after committed create+consume. Only the same
  -- proven claim/admin can receive the already-created kitchen.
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

  -- Active uploads are claimed atomically within this same transaction by
  -- proceeding to create+consume; no intermediate claimed state is committed.
  IF v_upload.expires_at <= now() THEN
    RAISE EXCEPTION 'upload token expired' USING ERRCODE = 'P0005';
  END IF;
  IF v_upload.bucket <> 'kitchen-photos'
     OR v_upload.storage_path NOT LIKE 'admin-uploads/%'
     OR position('..' in v_upload.storage_path) > 0
     OR position(E'\\' in v_upload.storage_path) > 0 THEN
    RAISE EXCEPTION 'stored upload record is invalid' USING ERRCODE = '22023';
  END IF;

  -- Reuse existing kitchen creation logic. This call executes in the same
  -- PostgreSQL transaction and uses the same SECURITY INVOKER caller (service_role
  -- only, granted on both functions). Its advisory lock/duplicate checks and
  -- photo URL validation remain in effect. Use the trusted stored upload URL;
  -- never trust caller-supplied photo URLs.
  v_kitchen := public.admin_create_home_chef(
    p_kitchen_name,
    p_chef_name,
    p_tagline,
    p_blurb,
    p_offer_label,
    p_offer_type,
    p_from_price,
    v_upload.photo_url,
    p_is_vegetarian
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

REVOKE ALL ON FUNCTION public.admin_create_home_chef_with_photo_claim(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_home_chef_with_photo_claim(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) TO service_role;

COMMENT ON FUNCTION public.admin_create_home_chef_with_photo_claim(
  TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, BOOLEAN
) IS
  'Atomic admin create+consume: locks claimed upload, validates ownership/claim/lease, calls admin_create_home_chef in same tx, marks upload consumed with kitchen id/claim id; idempotent same-claim retry returns existing kitchen. service_role only.';

COMMIT;
