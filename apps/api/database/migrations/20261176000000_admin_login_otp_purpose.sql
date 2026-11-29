-- Add a dedicated OTP challenge purpose for Admin Console sign-in.
-- Prerequisite: 20261129000000_auth_otp_challenges.
-- No existing challenge data is changed.

BEGIN;

ALTER TABLE public.auth_otp_challenges
  DROP CONSTRAINT IF EXISTS auth_otp_challenges_purpose_check;

ALTER TABLE public.auth_otp_challenges
  ADD CONSTRAINT auth_otp_challenges_purpose_check
  CHECK (purpose IN ('login', 'register', 'admin_login'));

COMMENT ON COLUMN public.auth_otp_challenges.purpose IS
  'OTP flow purpose: customer login, customer registration, or Admin Console login.';

COMMIT;
