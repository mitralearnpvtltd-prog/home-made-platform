-- Production migration: extend the existing role-permission catalogue with
-- Customer-facing modules. Apply only after 20261167000000_admin_users_roles_permissions.
--
-- This one-time migration adds the Customer catalogue and preserves existing
-- Customer access by ensuring only the seven established baseline permissions
-- are granted. Optional Customer permissions remain ungranted.
-- Run through the approved production migration process; do not apply manually
-- or rerun after it has succeeded.

BEGIN;

DO $$
DECLARE
  v_missing_role TEXT;
BEGIN
  IF to_regclass('public.admin_permission_catalog') IS NULL
     OR to_regclass('public.admin_role_permissions') IS NULL
     OR to_regclass('public.admin_access_change_history') IS NULL
     OR to_regclass('public.roles') IS NULL
     OR to_regclass('public.user_roles') IS NULL THEN
    RAISE EXCEPTION
      'Customer role permissions require migration 20261167000000_admin_users_roles_permissions';
  END IF;

  SELECT required.code
  INTO v_missing_role
  FROM (VALUES
    ('admin'),
    ('cook'),
    ('delivery_partner'),
    ('customer')
  ) AS required(code)
  LEFT JOIN public.roles AS existing ON existing.code = required.code
  WHERE existing.id IS NULL
  LIMIT 1;

  IF v_missing_role IS NOT NULL THEN
    RAISE EXCEPTION 'Required existing role is missing: %', v_missing_role;
  END IF;

  IF to_regprocedure(
    'public.admin_save_role_permissions(uuid,text,text[])'
  ) IS NULL THEN
    RAISE EXCEPTION
      'The existing admin_save_role_permissions function is required';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.admin_permission_catalog
    WHERE permission_code IN (
      'customer_onboarding',
      'customer_onboarding.register_account',
      'customer_onboarding.verify_mobile_otp',
      'customer_onboarding.login_logout',
      'customer_onboarding.forgot_reset_password',
      'customer_onboarding.accept_terms',
      'customer_profile_management',
      'customer_profile_management.view_own_profile',
      'customer_profile_management.edit_own_profile',
      'customer_profile_management.manage_delivery_addresses',
      'customer_profile_management.change_password',
      'customer_profile_management.manage_account',
      'customer_orders',
      'customer_orders.browse_kitchens',
      'customer_orders.view_food_menu',
      'customer_orders.place_orders',
      'customer_orders.view_own_orders',
      'customer_orders.track_own_orders',
      'customer_orders.cancel_own_orders',
      'customer_orders.view_order_history',
      'customer_orders.reorder',
      'customer_orders.view_own_payment_details',
      'customer_orders.view_own_reviews'
    )
  ) THEN
    RAISE EXCEPTION
      'Customer permission catalogue entries already exist; do not rerun this one-time migration';
  END IF;
END;
$$;

INSERT INTO public.admin_permission_catalog
  (permission_code, label, parent_code, is_module, sort_order)
VALUES
  ('customer_onboarding', 'Customer Onboarding', NULL, true, 15),
  ('customer_profile_management', 'Customer Profile Management', NULL, true, 16),
  ('customer_orders', 'Customer Orders', NULL, true, 17);

INSERT INTO public.admin_permission_catalog
  (permission_code, label, parent_code, is_module, sort_order)
VALUES
  ('customer_onboarding.register_account', 'Register Account', 'customer_onboarding', false, 1),
  ('customer_onboarding.verify_mobile_otp', 'Verify Mobile / OTP', 'customer_onboarding', false, 2),
  ('customer_onboarding.login_logout', 'Login / Logout', 'customer_onboarding', false, 3),
  ('customer_onboarding.forgot_reset_password', 'Forgot / Reset Password', 'customer_onboarding', false, 4),
  ('customer_onboarding.accept_terms', 'Accept Terms & Conditions', 'customer_onboarding', false, 5),
  ('customer_profile_management.view_own_profile', 'View Own Profile', 'customer_profile_management', false, 1),
  ('customer_profile_management.edit_own_profile', 'Edit Own Profile', 'customer_profile_management', false, 2),
  ('customer_profile_management.manage_delivery_addresses', 'Manage Delivery Addresses', 'customer_profile_management', false, 3),
  ('customer_profile_management.change_password', 'Change Password', 'customer_profile_management', false, 4),
  ('customer_profile_management.manage_account', 'Manage Account', 'customer_profile_management', false, 5),
  ('customer_orders.browse_kitchens', 'Browse Kitchens', 'customer_orders', false, 1),
  ('customer_orders.view_food_menu', 'View Food Menu', 'customer_orders', false, 2),
  ('customer_orders.place_orders', 'Place Orders', 'customer_orders', false, 3),
  ('customer_orders.view_own_orders', 'View Own Orders', 'customer_orders', false, 4),
  ('customer_orders.track_own_orders', 'Track Own Orders', 'customer_orders', false, 5),
  ('customer_orders.cancel_own_orders', 'Cancel Own Orders', 'customer_orders', false, 6),
  ('customer_orders.view_order_history', 'View Order History', 'customer_orders', false, 7),
  ('customer_orders.reorder', 'Reorder', 'customer_orders', false, 8),
  ('customer_orders.view_own_payment_details', 'View Own Payment Details', 'customer_orders', false, 9),
  ('customer_orders.view_own_reviews', 'View Own Reviews', 'customer_orders', false, 10);

-- Existing protected Customer routes depend on these baseline permissions.
-- Add only these established grants; preserve optional and custom grants.
INSERT INTO public.admin_role_permissions (role_id, permission_code)
SELECT customer_role.id, baseline.permission_code
FROM public.roles AS customer_role
CROSS JOIN (
  VALUES
    ('customer_profile_management.view_own_profile'),
    ('customer_profile_management.edit_own_profile'),
    ('customer_orders.place_orders'),
    ('customer_orders.view_own_orders'),
    ('customer_orders.track_own_orders'),
    ('customer_orders.cancel_own_orders'),
    ('customer_orders.view_own_payment_details')
) AS baseline(permission_code)
WHERE customer_role.code = 'customer'
ON CONFLICT (role_id, permission_code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.admin_save_role_permissions(
  p_actor_profile_id UUID,
  p_role_code TEXT,
  p_permission_codes TEXT[]
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role_id UUID;
  v_previous TEXT[];
  v_next TEXT[];
  v_unknown TEXT;
  v_forbidden TEXT;
  v_change_count INTEGER;
BEGIN
  IF p_actor_profile_id IS NULL THEN
    RAISE EXCEPTION 'Actor profile ID is required';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.user_roles AS assignment
    JOIN public.roles AS role_row ON role_row.id = assignment.role_id
    WHERE assignment.profile_id = p_actor_profile_id
      AND role_row.code = 'admin'
  ) THEN
    RAISE EXCEPTION 'An existing administrator assignment is required';
  END IF;

  IF p_role_code IS NULL
     OR p_role_code NOT IN ('cook', 'delivery_partner', 'customer') THEN
    RAISE EXCEPTION 'Role permissions are protected or unsupported';
  END IF;

  SELECT id INTO v_role_id FROM public.roles WHERE code = p_role_code;
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'Supported role is missing from the role catalogue';
  END IF;

  SELECT COALESCE(
    array_agg(permission_code ORDER BY permission_code),
    ARRAY[]::TEXT[]
  )
  INTO v_previous
  FROM public.admin_role_permissions
  WHERE role_id = v_role_id;

  SELECT COALESCE(
    array_agg(DISTINCT requested.permission_code ORDER BY requested.permission_code),
    ARRAY[]::TEXT[]
  )
  INTO v_next
  FROM unnest(COALESCE(p_permission_codes, ARRAY[]::TEXT[]))
    AS requested(permission_code);

  SELECT requested.permission_code
  INTO v_unknown
  FROM unnest(v_next) AS requested(permission_code)
  LEFT JOIN public.admin_permission_catalog AS catalogue
    ON catalogue.permission_code = requested.permission_code
   AND catalogue.is_module = false
  WHERE catalogue.permission_code IS NULL
  LIMIT 1;

  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'Unknown or non-assignable permission code: %', v_unknown;
  END IF;

  IF p_role_code = 'customer' THEN
    SELECT requested.permission_code
    INTO v_forbidden
    FROM unnest(v_next) AS requested(permission_code)
    JOIN public.admin_permission_catalog AS catalogue
      ON catalogue.permission_code = requested.permission_code
    WHERE catalogue.parent_code NOT IN (
      'customer_onboarding',
      'customer_profile_management',
      'customer_orders'
    )
    LIMIT 1;

    IF v_forbidden IS NOT NULL THEN
      RAISE EXCEPTION
        'Customer role may only receive Customer permissions: %',
        v_forbidden;
    END IF;
  ELSE
    SELECT requested.permission_code
    INTO v_forbidden
    FROM unnest(v_next) AS requested(permission_code)
    JOIN public.admin_permission_catalog AS catalogue
      ON catalogue.permission_code = requested.permission_code
    WHERE catalogue.parent_code IN (
      'customer_onboarding',
      'customer_profile_management',
      'customer_orders'
    )
    LIMIT 1;

    IF v_forbidden IS NOT NULL THEN
      RAISE EXCEPTION
        'Customer permissions may only be assigned to the Customer role: %',
        v_forbidden;
    END IF;
  END IF;

  PERFORM set_config('aahaa.actor_profile_id', p_actor_profile_id::TEXT, true);

  INSERT INTO public.admin_access_change_history
    (change_type, actor_profile_id, role_code, permission_code, previous_granted, new_granted)
  SELECT
    CASE WHEN changed.new_granted THEN 'permission_granted' ELSE 'permission_revoked' END,
    p_actor_profile_id,
    p_role_code,
    changed.permission_code,
    changed.previous_granted,
    changed.new_granted
  FROM (
    SELECT
      codes.permission_code,
      codes.permission_code = ANY(v_previous) AS previous_granted,
      codes.permission_code = ANY(v_next) AS new_granted
    FROM (
      SELECT unnest(v_previous || v_next) AS permission_code
    ) AS codes
    GROUP BY codes.permission_code
  ) AS changed
  WHERE changed.previous_granted IS DISTINCT FROM changed.new_granted;

  GET DIAGNOSTICS v_change_count = ROW_COUNT;

  DELETE FROM public.admin_role_permissions WHERE role_id = v_role_id;

  INSERT INTO public.admin_role_permissions (role_id, permission_code, granted_by)
  SELECT v_role_id, requested.permission_code, p_actor_profile_id
  FROM unnest(v_next) AS requested(permission_code);

  RETURN v_change_count;
END;
$$;

ALTER FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[]) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])
  TO service_role;

COMMENT ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[]) IS
  'Saves audited role permissions; Customer receives only Customer module codes, while Admin-console codes cannot be assigned to Customer.';

COMMIT;
