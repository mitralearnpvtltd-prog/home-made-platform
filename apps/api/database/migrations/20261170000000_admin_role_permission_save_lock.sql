-- Serialize whole permission-set replacements by locking the target role row.
-- The lock is scoped to one role and is released at transaction end, so saves
-- for different roles can proceed concurrently.

BEGIN;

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

  -- Lock before reading the current set; subsequent saves of this role see the
  -- preceding transaction's committed grants before calculating their diff.
  SELECT id
    INTO v_role_id
    FROM public.roles
   WHERE code = p_role_code
   FOR UPDATE;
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

ALTER FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])
  TO service_role;

COMMENT ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[]) IS
  'Serializes permission-set replacements per role while preserving Admin authorization and Customer catalogue restrictions.';

COMMIT;
