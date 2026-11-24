-- =============================================================================
-- Aahaa — customer role assignment (grant + verified backfill)
-- Migration: 20261145000000_customer_role_assignment
-- Target: Supabase PostgreSQL
--
-- Context:
--   Registration created public.profiles (Nest + handle_new_user) but never
--   wrote public.user_roles for roles.code = 'customer'. Admin dashboard and
--   GET /admin/customers therefore reported Total Customers = 0 while orders
--   and profiles existed.
--
-- Phase 2 — permission:
--   GRANT INSERT on public.user_roles to service_role so Nest AuthService
--   can assign the customer role after register. SELECT remains. No UPDATE /
--   DELETE. No anon / authenticated INSERT.
--
-- Phase 1 — backfill:
--   Assign customer role only to the six verified non-admin order-placing
--   profiles from the read-only audit. Admin / delivery-partner account is
--   excluded. Zero-order and duplicate-phone profiles are excluded.
--   Idempotent via ON CONFLICT (profile_id, role_id) DO NOTHING.
--   Extra SQL guards: profile must exist, must have at least one order, must
--   not already hold the admin role.
--
-- Security:
--   - Profile UUIDs only (no phone numbers or PII in this file).
--   - Does not change RLS policies.
--   - Does not revoke existing roles.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- Phase 2: minimum INSERT grant for Nest service-role registration path
-- -----------------------------------------------------------------------------
GRANT INSERT ON TABLE public.user_roles TO service_role;

-- -----------------------------------------------------------------------------
-- Phase 1: backfill six verified customer profiles (order users, non-admin)
-- -----------------------------------------------------------------------------
INSERT INTO public.user_roles (profile_id, role_id)
SELECT p.id, r.id
FROM public.profiles AS p
CROSS JOIN public.roles AS r
WHERE r.code = 'customer'
  AND p.id IN (
    '2fd9cb36-3c21-4e85-8cd6-09d4459b84a0',
    '38532d14-21a5-40c2-9071-52f588e17aa6',
    '580c3a75-226f-4015-9e3b-6067b670b7f8',
    'b05cf59e-07f9-43d4-9332-6730080805f6',
    'd2c313a1-6d2d-4041-b090-797f9407436b',
    'd991b443-519f-40cd-a356-41a90bd4fd61'
  )
  AND EXISTS (
    SELECT 1
    FROM public.orders AS o
    WHERE o.user_id = p.id
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.user_roles AS ur
    INNER JOIN public.roles AS ar ON ar.id = ur.role_id
    WHERE ur.profile_id = p.id
      AND ar.code = 'admin'
  )
ON CONFLICT (profile_id, role_id) DO NOTHING;

COMMIT;
