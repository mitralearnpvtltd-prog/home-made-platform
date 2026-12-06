-- Server-owned auth session registry for rotating Supabase refresh tokens.
-- Every session has a fixed six-day lifetime; refresh never extends it.
-- Apply only after reviewing and with explicit approval; this file is never
-- automatically applied to the production Supabase project.

BEGIN;

CREATE TABLE IF NOT EXISTS public.aahaa_auth_sessions (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  refresh_token_hash text NULL UNIQUE,
  issued_at timestamptz NOT NULL,
  max_expires_at timestamptz NOT NULL,
  last_refreshed_at timestamptz NULL,
  revoked_at timestamptz NULL,
  CONSTRAINT aahaa_auth_sessions_expiry_after_issue CHECK (
    max_expires_at > issued_at
  ),
  CONSTRAINT aahaa_auth_sessions_max_six_days CHECK (
    max_expires_at <= issued_at + interval '6 days'
  )
);

CREATE INDEX IF NOT EXISTS aahaa_auth_sessions_user_active_idx
  ON public.aahaa_auth_sessions (user_id, max_expires_at)
  WHERE revoked_at IS NULL;

ALTER TABLE public.aahaa_auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.aahaa_auth_sessions FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'aahaa_auth_sessions'
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.aahaa_auth_sessions',
      pol.policyname
    );
  END LOOP;
END;
$$;

REVOKE ALL ON TABLE public.aahaa_auth_sessions FROM PUBLIC;
REVOKE ALL ON TABLE public.aahaa_auth_sessions FROM anon;
REVOKE ALL ON TABLE public.aahaa_auth_sessions FROM authenticated;
REVOKE ALL ON TABLE public.aahaa_auth_sessions FROM service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.aahaa_auth_sessions TO service_role;

COMMENT ON TABLE public.aahaa_auth_sessions IS
  'Server-owned Aahaa session lifetime and refresh-token rotation registry. Only SHA-256 refresh-token hashes are stored; access is API service-role only.';

COMMENT ON COLUMN public.aahaa_auth_sessions.issued_at IS
  'Original Supabase auth.sessions.created_at timestamp; refresh never changes it.';

COMMIT;
