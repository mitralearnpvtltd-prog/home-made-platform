-- Admin Users -> Roles & Permissions.
-- Depends on the existing public.roles, public.profiles, and public.user_roles
-- tables and the four seeded role codes: admin, cook, delivery_partner, customer.
-- This migration does not insert roles or change existing user-role assignments.

CREATE TABLE public.admin_permission_catalog (
  permission_code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  parent_code TEXT REFERENCES public.admin_permission_catalog(permission_code)
    ON DELETE RESTRICT,
  is_module BOOLEAN NOT NULL,
  sort_order INTEGER NOT NULL,
  CONSTRAINT admin_permission_catalog_code_format
    CHECK (permission_code ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$'),
  CONSTRAINT admin_permission_catalog_parent_shape
    CHECK (
      (is_module AND parent_code IS NULL AND position('.' IN permission_code) = 0)
      OR
      (NOT is_module AND parent_code IS NOT NULL AND position('.' IN permission_code) > 0)
    )
);

CREATE INDEX admin_permission_catalog_parent_sort_idx
  ON public.admin_permission_catalog (parent_code, sort_order);

INSERT INTO public.admin_permission_catalog
  (permission_code, label, parent_code, is_module, sort_order)
VALUES
  ('dashboard', 'Dashboard', NULL, true, 1),
  ('dashboard.overview', 'Overview', 'dashboard', false, 1),
  ('user_management', 'User Management', NULL, true, 2),
  ('user_management.all_admin_users', 'All Admin Users', 'user_management', false, 1),
  ('user_management.customers', 'Customers', 'user_management', false, 2),
  ('user_management.roles_permissions', 'Roles & Permissions', 'user_management', false, 3),
  ('home_chef_management', 'Home Chef Management', NULL, true, 3),
  ('home_chef_management.all_home_chefs', 'All Home Chefs', 'home_chef_management', false, 1),
  ('home_chef_management.applications', 'Applications', 'home_chef_management', false, 2),
  ('home_chef_management.verification', 'Verification Pending', 'home_chef_management', false, 3),
  ('food_menu_management', 'Food & Menu Management', NULL, true, 4),
  ('food_menu_management.all_items', 'All Items', 'food_menu_management', false, 1),
  ('food_menu_management.breakfast', 'Breakfast', 'food_menu_management', false, 2),
  ('food_menu_management.meals', 'Meals', 'food_menu_management', false, 3),
  ('food_menu_management.snacks', 'Snacks', 'food_menu_management', false, 4),
  ('food_menu_management.categories', 'Categories', 'food_menu_management', false, 5),
  ('food_menu_management.images', 'Images', 'food_menu_management', false, 6),
  ('food_menu_management.chefs', 'Chefs', 'food_menu_management', false, 7),
  ('food_menu_management.prices', 'Prices', 'food_menu_management', false, 8),
  ('food_menu_management.availability', 'Availability', 'food_menu_management', false, 9),
  ('food_menu_management.actions', 'Actions', 'food_menu_management', false, 10),
  ('order_management', 'Order Management', NULL, true, 5),
  ('order_management.all_orders', 'All Orders', 'order_management', false, 1),
  ('order_management.live_orders', 'Live Orders', 'order_management', false, 2),
  ('order_management.unassigned_orders', 'Unassigned Orders', 'order_management', false, 3),
  ('order_management.completed_orders', 'Completed Orders', 'order_management', false, 4),
  ('order_management.cancelled_orders', 'Cancelled Orders', 'order_management', false, 5),
  ('order_management.scheduled_orders', 'Scheduled Orders', 'order_management', false, 6),
  ('order_management.delayed_orders', 'Delayed Orders', 'order_management', false, 7),
  ('order_management.cod_collection', 'COD Collection', 'order_management', false, 8),
  ('rider_management', 'Rider Management', NULL, true, 6),
  ('rider_management.all_riders', 'All Riders', 'rider_management', false, 1),
  ('rider_management.currently_delivering', 'Currently Delivering', 'rider_management', false, 2),
  ('rider_management.applications', 'Applications', 'rider_management', false, 3),
  ('rider_management.verification', 'Verification Pending', 'rider_management', false, 4),
  ('rider_management.online', 'Online', 'rider_management', false, 5),
  ('rider_management.busy', 'Busy', 'rider_management', false, 6),
  ('rider_management.offline', 'Offline', 'rider_management', false, 7),
  ('delivery_location_tracking', 'Delivery & Location Tracking', NULL, true, 7),
  ('delivery_location_tracking.routes', 'Routes', 'delivery_location_tracking', false, 1),
  ('delivery_location_tracking.trips', 'Trips', 'delivery_location_tracking', false, 2),
  ('delivery_location_tracking.passenger_orders', 'Passenger Orders', 'delivery_location_tracking', false, 3),
  ('delivery_location_tracking.locations', 'Locations', 'delivery_location_tracking', false, 4),
  ('delivery_location_tracking.zones', 'Zones', 'delivery_location_tracking', false, 5),
  ('delivery_location_tracking.live_tracking', 'Live Tracking', 'delivery_location_tracking', false, 6),
  ('reviews_ratings', 'Reviews & Ratings', NULL, true, 8),
  ('reviews_ratings.all_reviews', 'All Reviews', 'reviews_ratings', false, 1),
  ('reviews_ratings.food_reviews', 'Food Reviews', 'reviews_ratings', false, 2),
  ('reviews_ratings.home_chef_reviews', 'Home Chef Reviews', 'reviews_ratings', false, 3),
  ('reviews_ratings.rider_reviews', 'Rider Reviews', 'reviews_ratings', false, 4),
  ('reviews_ratings.reported_reviews', 'Reported Reviews', 'reviews_ratings', false, 5),
  ('reviews_ratings.moderation_history', 'Moderation History', 'reviews_ratings', false, 6),
  ('reviews_ratings.ratings', 'Ratings', 'reviews_ratings', false, 7),
  ('promotions_coupons', 'Promotions & Coupons', NULL, true, 9),
  ('promotions_coupons.all_promotions', 'All Promotions', 'promotions_coupons', false, 1),
  ('promotions_coupons.create_promotion', 'Create Promotion', 'promotions_coupons', false, 2),
  ('promotions_coupons.active_promotions', 'Active Promotions', 'promotions_coupons', false, 3),
  ('promotions_coupons.scheduled_promotions', 'Scheduled Promotions', 'promotions_coupons', false, 4),
  ('promotions_coupons.expired_promotions', 'Expired Promotions', 'promotions_coupons', false, 5),
  ('finance_payments', 'Finance & Payments', NULL, true, 10),
  ('finance_payments.all_transactions', 'All Transactions', 'finance_payments', false, 1),
  ('finance_payments.chef_payouts', 'Chef Payouts', 'finance_payments', false, 2),
  ('finance_payments.rider_payouts', 'Rider Payouts', 'finance_payments', false, 3),
  ('finance_payments.pending_payouts', 'Pending Payouts', 'finance_payments', false, 4),
  ('finance_payments.refunds', 'Refunds', 'finance_payments', false, 5),
  ('finance_payments.settlements', 'Settlements', 'finance_payments', false, 6),
  ('reports_analytics', 'Reports & Analytics', NULL, true, 11),
  ('reports_analytics.overview', 'Overview', 'reports_analytics', false, 1),
  ('reports_analytics.orders', 'Orders', 'reports_analytics', false, 2),
  ('reports_analytics.revenue', 'Revenue', 'reports_analytics', false, 3),
  ('reports_analytics.home_chefs', 'Home Chefs', 'reports_analytics', false, 4),
  ('reports_analytics.riders', 'Riders', 'reports_analytics', false, 5),
  ('reports_analytics.customers', 'Customers', 'reports_analytics', false, 6),
  ('reports_analytics.food_items', 'Food Items', 'reports_analytics', false, 7),
  ('reports_analytics.locations', 'Locations', 'reports_analytics', false, 8),
  ('customer_support', 'Customer Support', NULL, true, 12),
  ('customer_support.all_tickets', 'All Tickets', 'customer_support', false, 1),
  ('customer_support.new_tickets', 'New Tickets', 'customer_support', false, 2),
  ('customer_support.waiting_for_response', 'Waiting for Response', 'customer_support', false, 3),
  ('customer_support.resolved_tickets', 'Resolved Tickets', 'customer_support', false, 4),
  ('customer_support.closed_tickets', 'Closed Tickets', 'customer_support', false, 5),
  ('customer_support.create_ticket', 'Create Ticket', 'customer_support', false, 6),
  ('notifications', 'Notifications', NULL, true, 13),
  ('notifications.manage', 'Notifications', 'notifications', false, 1),
  ('settings_security', 'Settings & Security', NULL, true, 14),
  ('settings_security.settings', 'Settings', 'settings_security', false, 1),
  ('settings_security.audit_logs', 'Audit Logs', 'settings_security', false, 2);

CREATE TABLE public.admin_role_permissions (
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_code TEXT NOT NULL
    REFERENCES public.admin_permission_catalog(permission_code) ON DELETE RESTRICT,
  granted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT admin_role_permissions_role_code_unique
    UNIQUE (role_id, permission_code)
);

CREATE INDEX admin_role_permissions_permission_idx
  ON public.admin_role_permissions (permission_code);

CREATE TABLE public.admin_access_change_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  change_type TEXT NOT NULL
    CHECK (change_type IN ('role_assigned', 'role_revoked', 'permission_granted', 'permission_revoked')),
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  target_profile_id UUID,
  role_code TEXT NOT NULL,
  permission_code TEXT
    REFERENCES public.admin_permission_catalog(permission_code) ON DELETE RESTRICT,
  previous_granted BOOLEAN,
  new_granted BOOLEAN,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT admin_access_change_history_shape CHECK (
    (change_type IN ('role_assigned', 'role_revoked')
      AND target_profile_id IS NOT NULL
      AND permission_code IS NULL
      AND previous_granted IS NULL
      AND new_granted IS NULL)
    OR
    (change_type IN ('permission_granted', 'permission_revoked')
      AND target_profile_id IS NULL
      AND permission_code IS NOT NULL
      AND previous_granted IS NOT NULL
      AND new_granted IS NOT NULL
      AND previous_granted <> new_granted)
  )
);

CREATE INDEX admin_access_change_history_role_created_idx
  ON public.admin_access_change_history (role_code, created_at DESC);

CREATE INDEX admin_access_change_history_target_created_idx
  ON public.admin_access_change_history (target_profile_id, created_at DESC);

DO $$
DECLARE
  v_missing_role TEXT;
BEGIN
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
END;
$$;

-- Seed least-privilege Admin-console access for the existing roles. Admin gets
-- every leaf permission; Home Chef and Rider get only their operational modules.
INSERT INTO public.admin_role_permissions (role_id, permission_code)
SELECT role_row.id, permission.permission_code
FROM public.roles AS role_row
CROSS JOIN public.admin_permission_catalog AS permission
WHERE permission.is_module = false
  AND (
    role_row.code = 'admin'
    OR (
      role_row.code = 'cook'
      AND permission.parent_code IN (
        'home_chef_management',
        'food_menu_management'
      )
    )
    OR (
      role_row.code = 'delivery_partner'
      AND permission.parent_code IN (
        'rider_management',
        'delivery_location_tracking'
      )
    )
  );

CREATE OR REPLACE FUNCTION public.admin_guard_role_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role_code TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT code INTO v_role_code
    FROM public.roles
    WHERE id = OLD.role_id;
    IF v_role_code = 'admin' THEN
      RAISE EXCEPTION 'The protected admin role permissions cannot be changed';
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' THEN
    SELECT code INTO v_role_code
    FROM public.roles
    WHERE id = NEW.role_id;
    IF v_role_code = 'admin' THEN
      RAISE EXCEPTION 'The protected admin role permissions cannot be changed';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.admin_guard_role_permissions() OWNER TO postgres;

CREATE TRIGGER admin_role_permissions_protect_admin
  BEFORE INSERT OR UPDATE OR DELETE ON public.admin_role_permissions
  FOR EACH ROW EXECUTE FUNCTION public.admin_guard_role_permissions();

CREATE OR REPLACE FUNCTION public.admin_guard_user_roles()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old_role_code TEXT;
  v_new_role_code TEXT;
  v_admin_count BIGINT;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT code INTO v_old_role_code
    FROM public.roles
    WHERE id = OLD.role_id;
  END IF;

  IF TG_OP <> 'DELETE' THEN
    SELECT code INTO v_new_role_code
    FROM public.roles
    WHERE id = NEW.role_id;
  END IF;

  IF v_new_role_code = 'admin' THEN
    RAISE EXCEPTION 'Admin role assignment is protected and cannot be granted by this workflow';
  END IF;

  IF TG_OP = 'UPDATE' AND v_old_role_code = 'admin' THEN
    RAISE EXCEPTION 'Existing Admin role assignments cannot be changed';
  END IF;

  IF TG_OP = 'DELETE' AND v_old_role_code = 'admin' THEN
    PERFORM 1
    FROM public.roles
    WHERE id = OLD.role_id
    FOR UPDATE;

    SELECT count(*)
    INTO v_admin_count
    FROM public.user_roles
    WHERE role_id = OLD.role_id;

    IF v_admin_count <= 1 THEN
      RAISE EXCEPTION 'The last protected administrator cannot be removed';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.admin_guard_user_roles() OWNER TO postgres;

CREATE TRIGGER user_roles_protect_admin
  BEFORE INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.admin_guard_user_roles();

CREATE OR REPLACE FUNCTION public.admin_audit_user_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor UUID;
  v_role_code TEXT;
BEGIN
  v_actor := NULLIF(current_setting('aahaa.actor_profile_id', true), '')::UUID;

  IF TG_OP = 'INSERT' THEN
    SELECT code INTO v_role_code FROM public.roles WHERE id = NEW.role_id;
    INSERT INTO public.admin_access_change_history
      (change_type, actor_profile_id, target_profile_id, role_code)
    VALUES ('role_assigned', v_actor, NEW.profile_id, v_role_code);
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    SELECT code INTO v_role_code FROM public.roles WHERE id = OLD.role_id;
    INSERT INTO public.admin_access_change_history
      (change_type, actor_profile_id, target_profile_id, role_code)
    VALUES ('role_revoked', v_actor, OLD.profile_id, v_role_code);
    RETURN OLD;
  END IF;

  IF OLD.profile_id IS DISTINCT FROM NEW.profile_id
      OR OLD.role_id IS DISTINCT FROM NEW.role_id THEN
    SELECT code INTO v_role_code FROM public.roles WHERE id = OLD.role_id;
    INSERT INTO public.admin_access_change_history
      (change_type, actor_profile_id, target_profile_id, role_code)
    VALUES ('role_revoked', v_actor, OLD.profile_id, v_role_code);
    SELECT code INTO v_role_code FROM public.roles WHERE id = NEW.role_id;
    INSERT INTO public.admin_access_change_history
      (change_type, actor_profile_id, target_profile_id, role_code)
    VALUES ('role_assigned', v_actor, NEW.profile_id, v_role_code);
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.admin_audit_user_role_change() OWNER TO postgres;

CREATE TRIGGER user_roles_audit_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.admin_audit_user_role_change();

CREATE OR REPLACE FUNCTION public.admin_assign_supported_role(
  p_actor_profile_id UUID,
  p_target_profile_id UUID,
  p_role_code TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_role_id UUID;
  v_inserted INTEGER;
BEGIN
  IF p_actor_profile_id IS NULL OR p_target_profile_id IS NULL THEN
    RAISE EXCEPTION 'Actor and target profile IDs are required';
  END IF;

  IF p_actor_profile_id = p_target_profile_id THEN
    RAISE EXCEPTION 'Administrators cannot assign roles to themselves';
  END IF;

  IF p_role_code NOT IN ('cook', 'delivery_partner', 'customer') THEN
    RAISE EXCEPTION 'Role is not assignable through Admin Users';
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

  IF EXISTS (
    SELECT 1
    FROM public.user_roles AS assignment
    JOIN public.roles AS role_row ON role_row.id = assignment.role_id
    WHERE assignment.profile_id = p_target_profile_id
      AND role_row.code = 'admin'
  ) THEN
    RAISE EXCEPTION 'Protected administrator accounts cannot be changed here';
  END IF;

  SELECT id INTO v_role_id FROM public.roles WHERE code = p_role_code;
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'Supported role is missing from the role catalogue';
  END IF;

  PERFORM set_config('aahaa.actor_profile_id', p_actor_profile_id::TEXT, true);

  INSERT INTO public.user_roles (profile_id, role_id)
  VALUES (p_target_profile_id, v_role_id)
  ON CONFLICT (profile_id, role_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted = 1;
END;
$$;

ALTER FUNCTION public.admin_assign_supported_role(UUID, UUID, TEXT) OWNER TO postgres;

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

  IF p_role_code NOT IN ('cook', 'delivery_partner', 'customer') THEN
    RAISE EXCEPTION 'Role permissions are protected or unsupported';
  END IF;

  SELECT id INTO v_role_id FROM public.roles WHERE code = p_role_code;
  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'Supported role is missing from the role catalogue';
  END IF;

  SELECT COALESCE(array_agg(permission_code ORDER BY permission_code), ARRAY[]::TEXT[])
  INTO v_previous
  FROM public.admin_role_permissions
  WHERE role_id = v_role_id;

  SELECT COALESCE(array_agg(DISTINCT requested.permission_code ORDER BY requested.permission_code), ARRAY[]::TEXT[])
  INTO v_next
  FROM unnest(COALESCE(p_permission_codes, ARRAY[]::TEXT[])) AS requested(permission_code);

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

ALTER TABLE public.admin_permission_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_access_change_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.admin_permission_catalog FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.admin_role_permissions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.admin_access_change_history FROM PUBLIC, anon, authenticated;

GRANT SELECT ON public.admin_permission_catalog TO service_role;
GRANT SELECT ON public.admin_role_permissions TO service_role;
GRANT SELECT ON public.admin_access_change_history TO service_role;

REVOKE ALL ON FUNCTION public.admin_assign_supported_role(UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_assign_supported_role(UUID, UUID, TEXT)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])
  TO service_role;

COMMENT ON TABLE public.admin_permission_catalog IS
  'Stable Admin Console module and submodule permission codes. Module headings are UI groups; only child codes are assignable.';
COMMENT ON TABLE public.admin_role_permissions IS
  'Permission grants for existing roles. Admin grants are protected; Home Chef and Rider receive only operational module grants, and Customer receives none.';
COMMENT ON TABLE public.admin_access_change_history IS
  'Append-only audit history for supported role assignments and permission changes.';
