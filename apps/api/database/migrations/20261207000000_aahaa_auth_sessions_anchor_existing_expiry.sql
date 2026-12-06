-- Anchor registered session lifetimes to Supabase's original session time.
-- Reapplying this migration cannot increase an existing expiry.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.aahaa_auth_sessions') IS NULL THEN
    RAISE EXCEPTION
      'Required table public.aahaa_auth_sessions is missing; apply the preceding auth-session migrations first.';
  END IF;
END;
$$;

UPDATE public.aahaa_auth_sessions AS existing
SET issued_at = s.created_at,
    max_expires_at = LEAST(
      COALESCE(
        existing.max_expires_at,
        s.created_at + interval '6 days'
      ),
      s.created_at + interval '6 days',
      COALESCE(s.not_after, s.created_at + interval '6 days')
    ),
    revoked_at = COALESCE(existing.revoked_at, now()),
    refresh_token_hash = NULL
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
  ) <= now()
  AND LEAST(
    COALESCE(
      existing.max_expires_at,
      s.created_at + interval '6 days'
    ),
    s.created_at + interval '6 days',
    COALESCE(s.not_after, s.created_at + interval '6 days')
  ) > s.created_at;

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
  ) > s.created_at
  AND LEAST(
    COALESCE(
      existing.max_expires_at,
      s.created_at + interval '6 days'
    ),
    s.created_at + interval '6 days',
    COALESCE(s.not_after, s.created_at + interval '6 days')
  ) > now();

COMMIT;
