-- =============================================================================
-- Aahaa — Durable admin kitchen photo upload registry and atomic lifecycle RPCs
-- Migration: 20261153000000_admin_kitchen_photo_uploads
-- Target: Supabase PostgreSQL
--
-- - Replaces process-local upload ownership with durable DB-backed state
-- - Stores only a cryptographic hash of the opaque upload token (never raw token)
-- - Fixed bucket/path: kitchen-photos / admin-uploads/*
-- - Atomic claim/consume/cleanup-intent transitions for concurrent API instances
-- - Cleanup intent is durable; Storage deletion is retried separately by backend
-- - Expired active uploads and expired claims remain discoverable for cleanup
-- - RLS enabled; no anon/authenticated access; service_role only via RPC/table grants
-- Do not apply from the agent.
-- =============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS public.admin_kitchen_photo_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL,
  admin_id UUID NOT NULL,
  bucket TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  photo_url TEXT NOT NULL,
  status TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  claim_id UUID NULL,
  claim_expires_at TIMESTAMPTZ NULL,
  cleanup_requested_at TIMESTAMPTZ NULL,
  cleanup_attempts INTEGER NOT NULL DEFAULT 0,
  last_cleanup_error TEXT NULL,
  last_cleanup_attempt_at TIMESTAMPTZ NULL,
  cleaned_at TIMESTAMPTZ NULL,
  consumed_at TIMESTAMPTZ NULL,
  consumed_claim_id UUID NULL,
  consumed_by_kitchen_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT admin_kitchen_photo_uploads_token_hash_key UNIQUE (token_hash),
  CONSTRAINT admin_kitchen_photo_uploads_status_check CHECK (
    status IN ('active', 'claimed', 'consumed', 'cleanup_pending', 'cleaned')
  ),
  CONSTRAINT admin_kitchen_photo_uploads_bucket_check CHECK (bucket = 'kitchen-photos'),
  CONSTRAINT admin_kitchen_photo_uploads_storage_path_check CHECK (
    storage_path LIKE 'admin-uploads/%'
    AND position('..' in storage_path) = 0
    AND position(E'\\' in storage_path) = 0
  ),
  CONSTRAINT admin_kitchen_photo_uploads_cleanup_attempts_check CHECK (cleanup_attempts >= 0)
);

CREATE INDEX IF NOT EXISTS admin_kitchen_photo_uploads_status_expires_idx
  ON public.admin_kitchen_photo_uploads (status, expires_at);
CREATE INDEX IF NOT EXISTS admin_kitchen_photo_uploads_claim_expires_idx
  ON public.admin_kitchen_photo_uploads (status, claim_expires_at);
CREATE INDEX IF NOT EXISTS admin_kitchen_photo_uploads_cleanup_idx
  ON public.admin_kitchen_photo_uploads (status, cleanup_requested_at, updated_at);
CREATE INDEX IF NOT EXISTS admin_kitchen_photo_uploads_admin_status_idx
  ON public.admin_kitchen_photo_uploads (admin_id, status, created_at DESC);

CREATE OR REPLACE FUNCTION public.admin_kitchen_photo_uploads_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS admin_kitchen_photo_uploads_set_updated_at
  ON public.admin_kitchen_photo_uploads;
CREATE TRIGGER admin_kitchen_photo_uploads_set_updated_at
BEFORE UPDATE ON public.admin_kitchen_photo_uploads
FOR EACH ROW
EXECUTE FUNCTION public.admin_kitchen_photo_uploads_touch_updated_at();

ALTER TABLE public.admin_kitchen_photo_uploads ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_kitchen_photo_uploads FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_kitchen_photo_uploads TO service_role;

REVOKE ALL ON FUNCTION public.admin_kitchen_photo_uploads_touch_updated_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_kitchen_photo_uploads_touch_updated_at() TO service_role;

-- -----------------------------------------------------------------------------
-- Register a newly uploaded temporary photo (active). Backend passes token hash.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_register_kitchen_photo_upload(
  p_token_hash TEXT,
  p_admin_id UUID,
  p_bucket TEXT,
  p_storage_path TEXT,
  p_photo_url TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_row public.admin_kitchen_photo_uploads%ROWTYPE;
BEGIN
  IF p_token_hash IS NULL OR btrim(p_token_hash) = '' THEN
    RAISE EXCEPTION 'token_hash is required' USING ERRCODE = '22023';
  END IF;
  IF p_admin_id IS NULL THEN
    RAISE EXCEPTION 'admin_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_bucket <> 'kitchen-photos' THEN
    RAISE EXCEPTION 'bucket is not allowed' USING ERRCODE = '22023';
  END IF;
  IF p_storage_path IS NULL OR p_storage_path NOT LIKE 'admin-uploads/%'
     OR position('..' in p_storage_path) > 0 OR position(E'\\' in p_storage_path) > 0 THEN
    RAISE EXCEPTION 'storage_path is not allowed' USING ERRCODE = '22023';
  END IF;
  IF p_photo_url IS NULL OR btrim(p_photo_url) = '' THEN
    RAISE EXCEPTION 'photo_url is required' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= now() THEN
    RAISE EXCEPTION 'expires_at must be in the future' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.admin_kitchen_photo_uploads (
    token_hash, admin_id, bucket, storage_path, photo_url, status, expires_at
  )
  VALUES (
    btrim(p_token_hash), p_admin_id, p_bucket, p_storage_path, btrim(p_photo_url), 'active', p_expires_at
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'adminId', v_row.admin_id,
    'bucket', v_row.bucket,
    'storagePath', v_row.storage_path,
    'photoUrl', v_row.photo_url,
    'status', v_row.status,
    'expiresAt', v_row.expires_at
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- Request cleanup intent. Records durable intent before Storage deletion.
-- active -> cleanup_pending (idempotent for cleanup_pending/cleaned responses).
-- Does not permit cleanup while actively claimed with a non-expired lease.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_request_kitchen_photo_upload_cleanup(
  p_token_hash TEXT,
  p_admin_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_row public.admin_kitchen_photo_uploads%ROWTYPE;
  v_updated public.admin_kitchen_photo_uploads%ROWTYPE;
BEGIN
  SELECT * INTO v_row
  FROM public.admin_kitchen_photo_uploads
  WHERE token_hash = btrim(p_token_hash)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'upload not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_row.admin_id <> p_admin_id THEN
    RAISE EXCEPTION 'upload not owned by admin' USING ERRCODE = '42501';
  END IF;

  IF v_row.status = 'cleaned' THEN
    RETURN jsonb_build_object(
      'status', 'cleaned', 'alreadyCleaned', true,
      'bucket', v_row.bucket, 'storagePath', v_row.storage_path,
      'adminId', v_row.admin_id
    );
  END IF;

  IF v_row.status = 'consumed' THEN
    RAISE EXCEPTION 'upload already consumed' USING ERRCODE = 'P0003';
  END IF;

  IF v_row.status = 'claimed' AND v_row.claim_expires_at IS NOT NULL AND v_row.claim_expires_at > now() THEN
    RAISE EXCEPTION 'upload is claimed by an active create operation' USING ERRCODE = 'P0004';
  END IF;

  IF v_row.status = 'cleanup_pending' THEN
    RETURN jsonb_build_object(
      'status', 'cleanup_pending', 'alreadyPending', true,
      'bucket', v_row.bucket, 'storagePath', v_row.storage_path,
      'adminId', v_row.admin_id
    );
  END IF;

  -- active, or claimed with expired lease (recovery safety), or any other retryable case
  UPDATE public.admin_kitchen_photo_uploads
  SET status = 'cleanup_pending',
      cleanup_requested_at = COALESCE(cleanup_requested_at, now()),
      claim_id = NULL,
      claim_expires_at = NULL
  WHERE id = v_row.id
    AND status = v_row.status
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'upload state changed' USING ERRCODE = '40001';
  END IF;

  RETURN jsonb_build_object(
    'status', v_updated.status,
    'alreadyPending', false,
    'bucket', v_updated.bucket,
    'storagePath', v_updated.storage_path,
    'adminId', v_updated.admin_id
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- Atomically claim an active, unexpired, owned upload for create.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_claim_kitchen_photo_upload(
  p_token_hash TEXT,
  p_admin_id UUID,
  p_claim_id UUID,
  p_claim_lease_seconds INTEGER DEFAULT 120
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_lease_seconds INTEGER := GREATEST(COALESCE(p_claim_lease_seconds, 120), 30);
  v_updated public.admin_kitchen_photo_uploads%ROWTYPE;
  v_row public.admin_kitchen_photo_uploads%ROWTYPE;
BEGIN
  IF p_claim_id IS NULL THEN
    RAISE EXCEPTION 'claim_id is required' USING ERRCODE = '22023';
  END IF;

  UPDATE public.admin_kitchen_photo_uploads
  SET status = 'claimed',
      claim_id = p_claim_id,
      claim_expires_at = now() + make_interval(secs => v_lease_seconds)
  WHERE token_hash = btrim(p_token_hash)
    AND admin_id = p_admin_id
    AND status = 'active'
    AND expires_at > now()
    AND bucket = 'kitchen-photos'
    AND storage_path LIKE 'admin-uploads/%'
    AND position('..' in storage_path) = 0
    AND position(E'\\' in storage_path) = 0
  RETURNING * INTO v_updated;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', v_updated.status,
      'adminId', v_updated.admin_id,
      'bucket', v_updated.bucket,
      'storagePath', v_updated.storage_path,
      'photoUrl', v_updated.photo_url,
      'expiresAt', v_updated.expires_at,
      'claimId', v_updated.claim_id,
      'claimExpiresAt', v_updated.claim_expires_at
    );
  END IF;

  SELECT * INTO v_row
  FROM public.admin_kitchen_photo_uploads
  WHERE token_hash = btrim(p_token_hash);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'upload not found or expired' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.admin_id <> p_admin_id THEN
    RAISE EXCEPTION 'upload not owned by admin' USING ERRCODE = '42501';
  END IF;
  IF v_row.expires_at <= now() THEN
    RAISE EXCEPTION 'upload token expired' USING ERRCODE = 'P0005';
  END IF;
  IF v_row.status = 'claimed' THEN
    RAISE EXCEPTION 'upload is already claimed' USING ERRCODE = 'P0004';
  END IF;
  IF v_row.status = 'consumed' THEN
    RAISE EXCEPTION 'upload already consumed' USING ERRCODE = 'P0003';
  END IF;
  IF v_row.status = 'cleanup_pending' OR v_row.status = 'cleaned' THEN
    RAISE EXCEPTION 'upload is not available' USING ERRCODE = 'P0006';
  END IF;
  RAISE EXCEPTION 'upload cannot be claimed' USING ERRCODE = 'P0006';
END;
$$;

-- -----------------------------------------------------------------------------
-- Consume a claimed upload after successful kitchen creation.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_consume_kitchen_photo_upload(
  p_token_hash TEXT,
  p_admin_id UUID,
  p_claim_id UUID,
  p_kitchen_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_updated public.admin_kitchen_photo_uploads%ROWTYPE;
  v_row public.admin_kitchen_photo_uploads%ROWTYPE;
BEGIN
  UPDATE public.admin_kitchen_photo_uploads
  SET status = 'consumed',
      consumed_at = now(),
      consumed_by_kitchen_id = p_kitchen_id,
      consumed_claim_id = p_claim_id,
      claim_id = NULL,
      claim_expires_at = NULL
  WHERE token_hash = btrim(p_token_hash)
    AND admin_id = p_admin_id
    AND status = 'claimed'
    AND claim_id = p_claim_id
    AND (claim_expires_at IS NULL OR claim_expires_at > now())
  RETURNING * INTO v_updated;

  IF FOUND THEN
    RETURN jsonb_build_object('status', 'consumed', 'ok', true, 'id', v_updated.id);
  END IF;

  SELECT * INTO v_row
  FROM public.admin_kitchen_photo_uploads
  WHERE token_hash = btrim(p_token_hash);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'upload not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.status = 'consumed' AND v_row.admin_id = p_admin_id THEN
    -- Idempotent retry is allowed only when it can be proven to belong to the
    -- original claim/consume operation (same token, owner, claim id, kitchen).
    IF v_row.consumed_claim_id IS NULL OR v_row.consumed_claim_id IS DISTINCT FROM p_claim_id THEN
      RAISE EXCEPTION 'upload consume claim mismatch' USING ERRCODE = 'P0006';
    END IF;
    IF p_kitchen_id IS NOT NULL
       AND v_row.consumed_by_kitchen_id IS NOT NULL
       AND v_row.consumed_by_kitchen_id IS DISTINCT FROM p_kitchen_id THEN
      RAISE EXCEPTION 'upload consume claim mismatch' USING ERRCODE = 'P0006';
    END IF;
    RETURN jsonb_build_object('status', 'consumed', 'ok', true, 'alreadyConsumed', true, 'id', v_row.id);
  END IF;
  IF v_row.admin_id <> p_admin_id THEN
    RAISE EXCEPTION 'upload not owned by admin' USING ERRCODE = '42501';
  END IF;
  RAISE EXCEPTION 'upload cannot be consumed' USING ERRCODE = 'P0006';
END;
$$;

-- -----------------------------------------------------------------------------
-- Record durable cleanup intent for a claimed upload after create failure.
-- claimed (matching claim) -> cleanup_pending.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_release_claimed_kitchen_photo_upload_for_cleanup(
  p_token_hash TEXT,
  p_admin_id UUID,
  p_claim_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_updated public.admin_kitchen_photo_uploads%ROWTYPE;
  v_row public.admin_kitchen_photo_uploads%ROWTYPE;
BEGIN
  UPDATE public.admin_kitchen_photo_uploads
  SET status = 'cleanup_pending',
      cleanup_requested_at = COALESCE(cleanup_requested_at, now()),
      claim_id = NULL,
      claim_expires_at = NULL
  WHERE token_hash = btrim(p_token_hash)
    AND admin_id = p_admin_id
    AND status = 'claimed'
    AND claim_id = p_claim_id
  RETURNING * INTO v_updated;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'cleanup_pending',
      'bucket', v_updated.bucket,
      'storagePath', v_updated.storage_path,
      'adminId', v_updated.admin_id
    );
  END IF;

  SELECT * INTO v_row
  FROM public.admin_kitchen_photo_uploads
  WHERE token_hash = btrim(p_token_hash);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'upload not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.admin_id <> p_admin_id THEN
    RAISE EXCEPTION 'upload not owned by admin' USING ERRCODE = '42501';
  END IF;
  IF v_row.status = 'cleanup_pending' OR v_row.status = 'cleaned' THEN
    RETURN jsonb_build_object(
      'status', v_row.status,
      'bucket', v_row.bucket,
      'storagePath', v_row.storage_path,
      'adminId', v_row.admin_id,
      'alreadyPendingOrCleaned', true
    );
  END IF;
  IF v_row.status = 'consumed' THEN
    RAISE EXCEPTION 'upload already consumed' USING ERRCODE = 'P0003';
  END IF;
  RAISE EXCEPTION 'upload claim cannot be released for cleanup' USING ERRCODE = 'P0006';
END;
$$;

-- -----------------------------------------------------------------------------
-- Mark cleanup result. Cleaned only after Storage confirms delete/absent.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_mark_kitchen_photo_upload_cleanup_result(
  p_token_hash TEXT,
  p_admin_id UUID,
  p_cleaned BOOLEAN,
  p_error TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_updated public.admin_kitchen_photo_uploads%ROWTYPE;
  v_row public.admin_kitchen_photo_uploads%ROWTYPE;
  v_err TEXT := NULLIF(btrim(COALESCE(p_error, '')), '');
BEGIN
  IF p_cleaned THEN
    UPDATE public.admin_kitchen_photo_uploads
    SET status = 'cleaned',
        cleaned_at = now(),
        last_cleanup_error = NULL,
        last_cleanup_attempt_at = now(),
        cleanup_attempts = cleanup_attempts + 1
    WHERE token_hash = btrim(p_token_hash)
      AND admin_id = p_admin_id
      AND status = 'cleanup_pending'
    RETURNING * INTO v_updated;

    IF FOUND THEN
      RETURN jsonb_build_object('status', 'cleaned', 'ok', true);
    END IF;

    SELECT * INTO v_row FROM public.admin_kitchen_photo_uploads WHERE token_hash = btrim(p_token_hash);
    IF NOT FOUND THEN RAISE EXCEPTION 'upload not found' USING ERRCODE = 'P0002'; END IF;
    IF v_row.admin_id <> p_admin_id THEN RAISE EXCEPTION 'upload not owned by admin' USING ERRCODE = '42501'; END IF;
    IF v_row.status = 'cleaned' THEN
      RETURN jsonb_build_object('status', 'cleaned', 'ok', true, 'alreadyCleaned', true);
    END IF;
    RAISE EXCEPTION 'upload cannot be marked cleaned' USING ERRCODE = 'P0006';
  ELSE
    UPDATE public.admin_kitchen_photo_uploads
    SET status = 'cleanup_pending',
        last_cleanup_error = LEFT(COALESCE(v_err, 'cleanup failed'), 500),
        last_cleanup_attempt_at = now(),
        cleanup_attempts = cleanup_attempts + 1
    WHERE token_hash = btrim(p_token_hash)
      AND admin_id = p_admin_id
      AND status = 'cleanup_pending'
    RETURNING * INTO v_updated;

    IF FOUND THEN
      RETURN jsonb_build_object('status', 'cleanup_pending', 'ok', true, 'retryable', true);
    END IF;

    SELECT * INTO v_row FROM public.admin_kitchen_photo_uploads WHERE token_hash = btrim(p_token_hash);
    IF NOT FOUND THEN RAISE EXCEPTION 'upload not found' USING ERRCODE = 'P0002'; END IF;
    IF v_row.admin_id <> p_admin_id THEN RAISE EXCEPTION 'upload not owned by admin' USING ERRCODE = '42501'; END IF;
    RAISE EXCEPTION 'upload cleanup result cannot be recorded' USING ERRCODE = 'P0006';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- Recovery: move expired active and expired claimed uploads to cleanup_pending.
-- Records remain discoverable for Storage cleanup (never deleted before cleaned).
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_recover_kitchen_photo_uploads(
  p_limit INTEGER DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_expired_active INTEGER := 0;
  v_expired_claims INTEGER := 0;
BEGIN
  WITH candidates AS (
    SELECT id
    FROM public.admin_kitchen_photo_uploads
    WHERE status = 'active' AND expires_at <= now()
    ORDER BY expires_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  ), updated AS (
    UPDATE public.admin_kitchen_photo_uploads u
    SET status = 'cleanup_pending',
        cleanup_requested_at = COALESCE(u.cleanup_requested_at, now()),
        claim_id = NULL,
        claim_expires_at = NULL
    FROM candidates c
    WHERE u.id = c.id
    RETURNING 1
  )
  SELECT count(*) INTO v_expired_active FROM updated;

  WITH candidates AS (
    SELECT id
    FROM public.admin_kitchen_photo_uploads
    WHERE status = 'claimed' AND claim_expires_at IS NOT NULL AND claim_expires_at <= now()
    ORDER BY claim_expires_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  ), updated AS (
    UPDATE public.admin_kitchen_photo_uploads u
    SET status = 'cleanup_pending',
        cleanup_requested_at = COALESCE(u.cleanup_requested_at, now()),
        claim_id = NULL,
        claim_expires_at = NULL
    FROM candidates c
    WHERE u.id = c.id
    RETURNING 1
  )
  SELECT count(*) INTO v_expired_claims FROM updated;

  RETURN jsonb_build_object(
    'expiredActiveMovedToCleanupPending', v_expired_active,
    'expiredClaimsMovedToCleanupPending', v_expired_claims
  );
END;
$$;

-- -----------------------------------------------------------------------------
-- List pending cleanup uploads (bounded) for backend retry workers/manual retry.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_pending_kitchen_photo_upload_cleanups(
  p_limit INTEGER DEFAULT 25
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
BEGIN
  RETURN COALESCE(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'tokenHash', q.token_hash,
          'adminId', q.admin_id,
          'bucket', q.bucket,
          'storagePath', q.storage_path,
          'status', q.status,
          'cleanupAttempts', q.cleanup_attempts,
          'cleanupRequestedAt', q.cleanup_requested_at,
          'lastCleanupError', q.last_cleanup_error
        )
        ORDER BY q.cleanup_requested_at ASC NULLS LAST, q.updated_at ASC
      )
      FROM (
        SELECT token_hash, admin_id, bucket, storage_path, status,
               cleanup_attempts, cleanup_requested_at, last_cleanup_error, updated_at
        FROM public.admin_kitchen_photo_uploads
        WHERE status = 'cleanup_pending'
        ORDER BY cleanup_requested_at ASC NULLS LAST, updated_at ASC
        LIMIT v_limit
      ) q
    ),
    '[]'::jsonb
  );
END;
$$;

-- Grants: service_role only; revoke from public/anon/authenticated.
REVOKE ALL ON FUNCTION public.admin_register_kitchen_photo_upload(TEXT, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_request_kitchen_photo_upload_cleanup(TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_claim_kitchen_photo_upload(TEXT, UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_consume_kitchen_photo_upload(TEXT, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_release_claimed_kitchen_photo_upload_for_cleanup(TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mark_kitchen_photo_upload_cleanup_result(TEXT, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_recover_kitchen_photo_uploads(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_list_pending_kitchen_photo_upload_cleanups(INTEGER) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_register_kitchen_photo_upload(TEXT, UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_request_kitchen_photo_upload_cleanup(TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_claim_kitchen_photo_upload(TEXT, UUID, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_consume_kitchen_photo_upload(TEXT, UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_release_claimed_kitchen_photo_upload_for_cleanup(TEXT, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_mark_kitchen_photo_upload_cleanup_result(TEXT, UUID, BOOLEAN, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_recover_kitchen_photo_uploads(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_pending_kitchen_photo_upload_cleanups(INTEGER) TO service_role;

COMMENT ON TABLE public.admin_kitchen_photo_uploads IS
  'Durable temporary admin kitchen photo uploads. Stores token hashes only; service_role access only; no anon/authenticated policies.';
COMMENT ON FUNCTION public.admin_claim_kitchen_photo_upload(TEXT, UUID, UUID, INTEGER) IS
  'Atomically claims active unexpired owned upload for create (active->claimed) with lease; prevents duplicate concurrent claims.';
COMMENT ON FUNCTION public.admin_request_kitchen_photo_upload_cleanup(TEXT, UUID) IS
  'Records durable cleanup intent (active/expired-claim->cleanup_pending) before Storage deletion; idempotent; blocked while actively claimed.';
COMMENT ON FUNCTION public.admin_recover_kitchen_photo_uploads(INTEGER) IS
  'Bounded recovery: moves expired active and expired claimed uploads to cleanup_pending so records remain discoverable for Storage cleanup.';

COMMIT;
