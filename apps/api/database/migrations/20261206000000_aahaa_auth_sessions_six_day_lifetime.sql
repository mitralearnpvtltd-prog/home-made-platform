-- Tighten existing Aahaa session rows to a fixed six-day maximum.
-- Applying this migration never extends a session's current expiration.

BEGIN;

ALTER TABLE public.aahaa_auth_sessions
  DROP CONSTRAINT IF EXISTS aahaa_auth_sessions_max_seven_days,
  DROP CONSTRAINT IF EXISTS aahaa_auth_sessions_max_six_days;

-- A registry timestamp is not authoritative for an existing Supabase session.
-- Revoke rows without a valid provider record rather than retaining an expiry
-- that cannot be anchored to the original login time.
UPDATE public.aahaa_auth_sessions AS existing
SET revoked_at = COALESCE(existing.revoked_at, now()),
    refresh_token_hash = NULL,
    max_expires_at = LEAST(
      COALESCE(
        existing.max_expires_at,
        existing.issued_at + interval '1 microsecond'
      ),
      existing.issued_at + interval '6 days'
    )
WHERE NOT EXISTS (
  SELECT 1
  FROM auth.sessions AS s
  WHERE s.id = existing.session_id
    AND s.user_id = existing.user_id
    AND s.created_at IS NOT NULL
    AND s.created_at <= now()
    AND (s.not_after IS NULL OR s.not_after > s.created_at)
    AND LEAST(
      COALESCE(
        existing.max_expires_at,
        s.created_at + interval '6 days'
      ),
      s.created_at + interval '6 days',
      COALESCE(s.not_after, s.created_at + interval '6 days')
    ) > s.created_at
);

UPDATE public.aahaa_auth_sessions AS existing
SET issued_at = s.created_at,
    max_expires_at = LEAST(
      COALESCE(
        existing.max_expires_at,
        s.created_at + interval '6 days'
      ),
      s.created_at + interval '6 days',
      COALESCE(s.not_after, s.created_at + interval '6 days')
    )
FROM auth.sessions AS s
WHERE s.id = existing.session_id
  AND s.user_id = existing.user_id
  AND s.created_at IS NOT NULL
  AND s.created_at <= now()
  AND (s.not_after IS NULL OR s.not_after > s.created_at)
  AND LEAST(
    COALESCE(
      existing.max_expires_at,
      s.created_at + interval '6 days'
    ),
    s.created_at + interval '6 days',
    COALESCE(s.not_after, s.created_at + interval '6 days')
  ) > s.created_at;

INSERT INTO public.aahaa_auth_sessions (
  session_id,
  user_id,
  refresh_token_hash,
  issued_at,
  max_expires_at
)
SELECT
  s.id,
  s.user_id,
  NULL,
  s.created_at,
  LEAST(
    s.created_at + interval '6 days',
    COALESCE(s.not_after, s.created_at + interval '6 days')
  )
FROM auth.sessions AS s
JOIN public.profiles AS p ON p.id = s.user_id
WHERE s.created_at IS NOT NULL
  AND s.created_at > now() - interval '6 days'
  AND s.created_at <= now()
  AND (s.not_after IS NULL OR s.not_after > now())
ON CONFLICT (session_id) DO NOTHING;

ALTER TABLE public.aahaa_auth_sessions
  ALTER COLUMN max_expires_at SET NOT NULL,
  ADD CONSTRAINT aahaa_auth_sessions_max_six_days CHECK (
    max_expires_at <= issued_at + interval '6 days'
  );

CREATE OR REPLACE FUNCTION public.aahaa_auth_session_details(
  p_session_id uuid,
  p_user_id uuid
)
RETURNS TABLE (
  session_id uuid,
  user_id uuid,
  created_at timestamptz,
  not_after timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.id, s.user_id, s.created_at, s.not_after
  FROM auth.sessions AS s
  JOIN public.profiles AS p ON p.id = s.user_id
  WHERE s.id = p_session_id
    AND s.user_id = p_user_id
$$;

REVOKE ALL ON FUNCTION public.aahaa_auth_session_details(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aahaa_auth_session_details(uuid, uuid)
  TO service_role;

COMMIT;
