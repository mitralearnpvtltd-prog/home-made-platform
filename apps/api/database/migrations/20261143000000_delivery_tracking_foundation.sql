-- =============================================================================
-- Aahaa — Live GPS delivery tracking foundation (Phase 2)
-- Migration: 20261143000000_delivery_tracking_foundation
-- Target: Supabase PostgreSQL
--
-- Architecture (lock-order safe):
--   Lifecycle mutations MUST go through SECURITY DEFINER RPCs below.
--   Those RPCs acquire locks in a fixed order BEFORE mutating any child row.
--
--   PostgreSQL locks the UPDATEd/DELETEd target row BEFORE BEFORE-row triggers.
--   Therefore this migration does NOT use BEFORE UPDATE triggers to lock parents
--   (that pattern inverts partner→assignment→session and deadlocks).
--
-- GLOBAL LOCK ORDER (enforced inside RPCs; never rely on implicit FK locks):
--   1) public.orders
--   2) public.delivery_partners          (ORDER BY id when multiple)
--   3) public.order_delivery_assignments (ORDER BY id)
--   4) public.delivery_tracking_sessions (ORDER BY id)
--   5) public.delivery_location_latest
--
-- PostgreSQL locks the UPDATEd/DELETEd target row BEFORE BEFORE-row triggers.
-- Therefore DELETE on orders already holds the order row when
-- dt_orders_bd_purge_tracking runs — that matches step 1. Lifecycle RPCs that
-- insert/update rows referencing orders MUST FOR UPDATE the order row BEFORE
-- partner/child locks so they never wait on orders while holding partners
-- (which deadlocks against order delete).
--
-- NestJS mutation path (Phase 3+):
--   service_role has SELECT on tables + EXECUTE on lifecycle RPCs only.
--   Direct INSERT/UPDATE/DELETE on tracking tables is REVOKED from service_role.
--
-- Admin access: Nest AuthGuard + AdminGuard, then call RPCs with service_role.
-- RLS: authenticated SELECT via ownership helpers; no client writes.
--
-- SECURITY DEFINER: OWNER TO postgres (role with BYPASSRLS).
-- search_path = ''. Optional set_config row_security=off when permitted.
--
-- MIGRATION ROLE (Supabase):
--   Apply as a role that can CREATE tables/functions AND ALTER FUNCTION …
--   OWNER TO postgres (typically postgres / supabase_admin). If OWNER TO
--   postgres fails, stop — do not leave DEFINER functions owned by a
--   non-BYPASSRLS role.
--
-- ORDER DELETE:
--   Tracking FKs to orders use ON DELETE RESTRICT. BEFORE DELETE trigger calls
--   dt_purge_order_tracking (order already locked → partners → … → delete
--   children). order_delete_for_user uses the same DELETE path.
-- =============================================================================

BEGIN;

INSERT INTO public.roles (code, name)
VALUES ('delivery_partner', 'DeliveryPartner')
ON CONFLICT (code) DO NOTHING;

-- =============================================================================
-- 1. TABLES
-- =============================================================================

CREATE TABLE public.delivery_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL
    REFERENCES public.profiles (id) ON DELETE RESTRICT,
  source_application_id UUID
    REFERENCES public.delivery_partner_applications (id) ON DELETE SET NULL,
  display_name TEXT NOT NULL
    CONSTRAINT delivery_partners_display_name_nonempty
      CHECK (char_length(btrim(display_name)) > 0),
  status TEXT NOT NULL DEFAULT 'inactive'
    CONSTRAINT delivery_partners_status_valid
      CHECK (status IN ('active', 'inactive', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT delivery_partners_profile_id_unique UNIQUE (profile_id)
);

CREATE INDEX delivery_partners_status_idx ON public.delivery_partners (status);
CREATE INDEX delivery_partners_source_application_id_idx
  ON public.delivery_partners (source_application_id)
  WHERE source_application_id IS NOT NULL;

CREATE TRIGGER zzz_delivery_partners_set_updated_at
  BEFORE UPDATE ON public.delivery_partners
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.delivery_partners IS
  'Operational delivery partners (1:1 profiles). Mutations via dt_set_delivery_partner_status / provisioning RPCs — NEVER auto-populated from applications by this migration.';

CREATE TABLE public.order_delivery_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL
    REFERENCES public.orders (id) ON DELETE RESTRICT,
  delivery_partner_id UUID NOT NULL
    REFERENCES public.delivery_partners (id) ON DELETE RESTRICT,
  assigned_by UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active'
    CONSTRAINT order_delivery_assignments_status_valid
      CHECK (status IN ('active', 'reassigned', 'cancelled', 'completed')),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  unassigned_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT order_delivery_assignments_unassigned_after_assigned
    CHECK (unassigned_at IS NULL OR unassigned_at >= assigned_at),
  CONSTRAINT order_delivery_assignments_terminal_has_unassigned
    CHECK (
      (status = 'active' AND unassigned_at IS NULL)
      OR (
        status IN ('reassigned', 'cancelled', 'completed')
        AND unassigned_at IS NOT NULL
        AND unassigned_at >= assigned_at
      )
    )
);

CREATE UNIQUE INDEX order_delivery_assignments_one_active_per_order_uidx
  ON public.order_delivery_assignments (order_id)
  WHERE status = 'active';
CREATE INDEX order_delivery_assignments_partner_idx
  ON public.order_delivery_assignments (delivery_partner_id, assigned_at DESC);
CREATE INDEX order_delivery_assignments_order_idx
  ON public.order_delivery_assignments (order_id, assigned_at DESC);

CREATE TRIGGER zzz_order_delivery_assignments_set_updated_at
  BEFORE UPDATE ON public.order_delivery_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.order_delivery_assignments IS
  'Assignment history. Create/reassign only via public.dt_assign_delivery_partner (locks partner before assignment).';

CREATE TABLE public.delivery_tracking_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL
    REFERENCES public.orders (id) ON DELETE RESTRICT,
  delivery_partner_id UUID NOT NULL
    REFERENCES public.delivery_partners (id) ON DELETE RESTRICT,
  assignment_id UUID NOT NULL
    REFERENCES public.order_delivery_assignments (id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'pending'
    CONSTRAINT delivery_tracking_sessions_status_valid
      CHECK (status IN ('pending', 'active', 'completed', 'cancelled')),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT delivery_tracking_sessions_started_before_ended
    CHECK (ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at),
  CONSTRAINT delivery_tracking_sessions_active_has_started
    CHECK (status <> 'active' OR started_at IS NOT NULL),
  CONSTRAINT delivery_tracking_sessions_terminal_has_ended
    CHECK (
      (status IN ('completed', 'cancelled') AND ended_at IS NOT NULL)
      OR (status IN ('pending', 'active') AND ended_at IS NULL)
    )
);

CREATE UNIQUE INDEX delivery_tracking_sessions_one_active_per_order_uidx
  ON public.delivery_tracking_sessions (order_id)
  WHERE status = 'active';
CREATE UNIQUE INDEX delivery_tracking_sessions_one_open_per_order_uidx
  ON public.delivery_tracking_sessions (order_id)
  WHERE status IN ('pending', 'active');
CREATE INDEX delivery_tracking_sessions_partner_idx
  ON public.delivery_tracking_sessions (delivery_partner_id, created_at DESC);
CREATE INDEX delivery_tracking_sessions_order_idx
  ON public.delivery_tracking_sessions (order_id, created_at DESC);
CREATE INDEX delivery_tracking_sessions_assignment_idx
  ON public.delivery_tracking_sessions (assignment_id);

CREATE TRIGGER zzz_delivery_tracking_sessions_set_updated_at
  BEFORE UPDATE ON public.delivery_tracking_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.delivery_tracking_sessions IS
  'Tracking lifecycle. Open/activate/close via dt_*_tracking_session RPCs (lock partner→assignment before session).';

CREATE TABLE public.delivery_location_latest (
  tracking_session_id UUID PRIMARY KEY
    REFERENCES public.delivery_tracking_sessions (id) ON DELETE RESTRICT,
  order_id UUID NOT NULL
    REFERENCES public.orders (id) ON DELETE RESTRICT,
  delivery_partner_id UUID NOT NULL
    REFERENCES public.delivery_partners (id) ON DELETE RESTRICT,
  latitude NUMERIC(9, 6) NOT NULL
    CONSTRAINT delivery_location_latest_latitude_range
      CHECK (latitude >= -90 AND latitude <= 90),
  longitude NUMERIC(9, 6) NOT NULL
    CONSTRAINT delivery_location_latest_longitude_range
      CHECK (longitude >= -180 AND longitude <= 180),
  accuracy_meters NUMERIC(8, 2)
    CONSTRAINT delivery_location_latest_accuracy_non_negative
      CHECK (accuracy_meters IS NULL OR accuracy_meters >= 0),
  heading_degrees NUMERIC(5, 2)
    CONSTRAINT delivery_location_latest_heading_range
      CHECK (
        heading_degrees IS NULL
        OR (heading_degrees >= 0 AND heading_degrees < 360)
      ),
  recorded_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX delivery_location_latest_order_idx
  ON public.delivery_location_latest (order_id);
CREATE INDEX delivery_location_latest_partner_idx
  ON public.delivery_location_latest (delivery_partner_id);
CREATE INDEX delivery_location_latest_recorded_at_idx
  ON public.delivery_location_latest (recorded_at DESC);

CREATE TRIGGER zzz_delivery_location_latest_set_updated_at
  BEFORE UPDATE ON public.delivery_location_latest
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.delivery_location_latest IS
  'Latest GPS per session. Writes only via public.dt_upsert_delivery_location (locks partner→assignment→session before location).';

-- =============================================================================
-- 2. INTERNAL PRIVILEGE BOOTSTRAP
-- =============================================================================

CREATE OR REPLACE FUNCTION public.dt_internal_begin_privileged()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM pg_catalog.set_config('row_security', 'off', true);
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END;
$$;

ALTER FUNCTION public.dt_internal_begin_privileged() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_internal_begin_privileged() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_internal_begin_privileged() FROM anon, authenticated;

-- Cancel open sessions for an assignment. Caller MUST already hold locks on
-- partner (if needed) and the assignment row, and follow global lock order.
CREATE OR REPLACE FUNCTION public.dt_internal_cancel_open_sessions(
  p_assignment_id UUID
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  PERFORM 1
  FROM public.delivery_tracking_sessions AS s
  WHERE s.assignment_id = p_assignment_id
    AND s.status IN ('pending', 'active')
  FOR UPDATE OF s;

  UPDATE public.delivery_tracking_sessions AS s
  SET
    status = 'cancelled',
    ended_at = COALESCE(s.ended_at, pg_catalog.now()),
    updated_at = pg_catalog.now()
  WHERE s.assignment_id = p_assignment_id
    AND s.status IN ('pending', 'active');
END;
$$;

ALTER FUNCTION public.dt_internal_cancel_open_sessions(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_internal_cancel_open_sessions(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_internal_cancel_open_sessions(UUID)
  FROM anon, authenticated;

-- Global lock-order step 1: exclusive lock on orders row (or raise if missing).
CREATE OR REPLACE FUNCTION public.dt_internal_lock_order(p_order_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id UUID;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'order_id is required';
  END IF;

  SELECT o.id INTO v_id
  FROM public.orders AS o
  WHERE o.id = p_order_id
  FOR UPDATE OF o;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'order % not found or already deleted', p_order_id;
  END IF;
END;
$$;

ALTER FUNCTION public.dt_internal_lock_order(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_internal_lock_order(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_internal_lock_order(UUID) FROM anon, authenticated;

-- =============================================================================
-- 3. LIFECYCLE RPCs (service_role EXECUTE only)
-- =============================================================================

-- Provision / update display fields without changing status races:
-- status changes must use dt_set_delivery_partner_status.
CREATE OR REPLACE FUNCTION public.dt_upsert_delivery_partner(
  p_profile_id UUID,
  p_display_name TEXT,
  p_source_application_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id UUID;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_profile_id IS NULL OR char_length(btrim(COALESCE(p_display_name, ''))) = 0 THEN
    RAISE EXCEPTION 'profile_id and display_name are required';
  END IF;

  INSERT INTO public.delivery_partners AS dp (
    profile_id,
    display_name,
    source_application_id,
    status
  )
  VALUES (
    p_profile_id,
    btrim(p_display_name),
    p_source_application_id,
    'inactive'
  )
  ON CONFLICT (profile_id) DO UPDATE
    SET
      display_name = EXCLUDED.display_name,
      source_application_id = COALESCE(
        EXCLUDED.source_application_id,
        dp.source_application_id
      ),
      updated_at = pg_catalog.now()
  RETURNING dp.id INTO v_id;

  RETURN v_id;
END;
$$;

ALTER FUNCTION public.dt_upsert_delivery_partner(UUID, TEXT, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_upsert_delivery_partner(UUID, TEXT, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_upsert_delivery_partner(UUID, TEXT, UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_upsert_delivery_partner(UUID, TEXT, UUID) TO service_role;

-- Activate / deactivate / suspend partner with correct lock order.
CREATE OR REPLACE FUNCTION public.dt_set_delivery_partner_status(
  p_partner_id UUID,
  p_status TEXT
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r RECORD;
  v_current TEXT;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_status NOT IN ('active', 'inactive', 'suspended') THEN
    RAISE EXCEPTION 'invalid delivery partner status %', p_status;
  END IF;

  -- When deactivating: lock involved orders (step 1) before partner (step 2).
  IF p_status IN ('inactive', 'suspended') THEN
    FOR r IN
      SELECT o.id
      FROM public.orders AS o
      WHERE o.id IN (
        SELECT a.order_id
        FROM public.order_delivery_assignments AS a
        WHERE a.delivery_partner_id = p_partner_id
          AND a.status = 'active'
      )
      ORDER BY o.id
      FOR UPDATE OF o
    LOOP
      NULL;
    END LOOP;
  END IF;

  -- Lock partner
  SELECT dp.status INTO v_current
  FROM public.delivery_partners AS dp
  WHERE dp.id = p_partner_id
  FOR UPDATE OF dp;

  IF v_current IS NULL THEN
    RAISE EXCEPTION 'delivery partner % not found', p_partner_id;
  END IF;

  IF v_current IS NOT DISTINCT FROM p_status THEN
    RETURN;
  END IF;

  UPDATE public.delivery_partners AS dp
  SET status = p_status, updated_at = pg_catalog.now()
  WHERE dp.id = p_partner_id;

  IF p_status IN ('inactive', 'suspended') THEN
    FOR r IN
      SELECT a.id
      FROM public.order_delivery_assignments AS a
      WHERE a.delivery_partner_id = p_partner_id
        AND a.status = 'active'
      ORDER BY a.id
      FOR UPDATE OF a
    LOOP
      PERFORM public.dt_internal_cancel_open_sessions(r.id);

      UPDATE public.order_delivery_assignments AS a
      SET
        status = 'cancelled',
        unassigned_at = COALESCE(a.unassigned_at, pg_catalog.now()),
        updated_at = pg_catalog.now()
      WHERE a.id = r.id
        AND a.status = 'active';
    END LOOP;
  END IF;
END;
$$;

ALTER FUNCTION public.dt_set_delivery_partner_status(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_set_delivery_partner_status(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_set_delivery_partner_status(UUID, TEXT)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_set_delivery_partner_status(UUID, TEXT) TO service_role;

COMMENT ON FUNCTION public.dt_set_delivery_partner_status(UUID, TEXT) IS
  'Lifecycle RPC: on deactivate lock orders→partner→assignments→sessions; otherwise lock partner then set status.';

-- Assign or reassign partner to an order (manual admin path).
CREATE OR REPLACE FUNCTION public.dt_assign_delivery_partner(
  p_order_id UUID,
  p_partner_id UUID,
  p_assigned_by UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_partner_status TEXT;
  v_assignment_id UUID;
  r RECORD;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_order_id IS NULL OR p_partner_id IS NULL THEN
    RAISE EXCEPTION 'order_id and partner_id are required';
  END IF;

  -- Step 1: order row before any partner/child locks or assignment INSERT FK.
  PERFORM public.dt_internal_lock_order(p_order_id);

  -- Step 2: ALL involved partners (outgoing + incoming) by UUID
  FOR r IN
    SELECT dp.id, dp.status
    FROM public.delivery_partners AS dp
    WHERE dp.id = p_partner_id
       OR dp.id IN (
         SELECT a.delivery_partner_id
         FROM public.order_delivery_assignments AS a
         WHERE a.order_id = p_order_id
           AND a.status = 'active'
       )
    ORDER BY dp.id
    FOR UPDATE OF dp
  LOOP
    IF r.id = p_partner_id THEN
      v_partner_status := r.status;
    END IF;
  END LOOP;

  IF v_partner_status IS NULL THEN
    RAISE EXCEPTION 'delivery partner % not found', p_partner_id;
  END IF;

  IF v_partner_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION
      'cannot assign delivery partner % because status is % (must be active)',
      p_partner_id,
      v_partner_status;
  END IF;

  -- Lock order step 2: prior active assignment(s), then sessions
  FOR r IN
    SELECT a.id
    FROM public.order_delivery_assignments AS a
    WHERE a.order_id = p_order_id
      AND a.status = 'active'
    ORDER BY a.id
    FOR UPDATE OF a
  LOOP
    PERFORM public.dt_internal_cancel_open_sessions(r.id);

    UPDATE public.order_delivery_assignments AS a
    SET
      status = 'reassigned',
      unassigned_at = COALESCE(a.unassigned_at, pg_catalog.now()),
      updated_at = pg_catalog.now()
    WHERE a.id = r.id
      AND a.status = 'active';
  END LOOP;

  -- Revalidate incoming partner still active after waiting on child locks
  SELECT dp.status INTO v_partner_status
  FROM public.delivery_partners AS dp
  WHERE dp.id = p_partner_id
  FOR UPDATE OF dp;

  IF v_partner_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION
      'cannot assign delivery partner % because status changed to % during assignment',
      p_partner_id,
      COALESCE(v_partner_status, 'missing');
  END IF;

  INSERT INTO public.order_delivery_assignments (
    order_id,
    delivery_partner_id,
    assigned_by,
    status,
    notes
  )
  VALUES (
    p_order_id,
    p_partner_id,
    p_assigned_by,
    'active',
    p_notes
  )
  RETURNING id INTO v_assignment_id;

  RETURN v_assignment_id;
END;
$$;

ALTER FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT) TO service_role;

COMMENT ON FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT) IS
  'Lifecycle RPC: lock order→partners→assignments/sessions, then insert active assignment.';

-- Mark an active assignment completed (closes open sessions first).
CREATE OR REPLACE FUNCTION public.dt_complete_delivery_assignment(
  p_assignment_id UUID
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id UUID;
  v_partner_id UUID;
  v_status TEXT;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  SELECT a.order_id, a.delivery_partner_id, a.status
  INTO v_order_id, v_partner_id, v_status
  FROM public.order_delivery_assignments AS a
  WHERE a.id = p_assignment_id;

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'assignment % not found', p_assignment_id;
  END IF;

  PERFORM public.dt_internal_lock_order(v_order_id);

  PERFORM 1 FROM public.delivery_partners AS dp
  WHERE dp.id = v_partner_id
  FOR UPDATE OF dp;

  SELECT a.status INTO v_status
  FROM public.order_delivery_assignments AS a
  WHERE a.id = p_assignment_id
  FOR UPDATE OF a;

  IF v_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'assignment % is not active (found %)',
      p_assignment_id, COALESCE(v_status, 'missing');
  END IF;

  PERFORM 1
  FROM public.delivery_tracking_sessions AS s
  WHERE s.assignment_id = p_assignment_id
    AND s.status IN ('pending', 'active')
  FOR UPDATE OF s;

  UPDATE public.delivery_tracking_sessions AS s
  SET
    status = 'completed',
    ended_at = COALESCE(s.ended_at, pg_catalog.now()),
    started_at = COALESCE(s.started_at, pg_catalog.now()),
    updated_at = pg_catalog.now()
  WHERE s.assignment_id = p_assignment_id
    AND s.status IN ('pending', 'active');

  UPDATE public.order_delivery_assignments AS a
  SET
    status = 'completed',
    unassigned_at = COALESCE(a.unassigned_at, pg_catalog.now()),
    updated_at = pg_catalog.now()
  WHERE a.id = p_assignment_id
    AND a.status = 'active';
END;
$$;

ALTER FUNCTION public.dt_complete_delivery_assignment(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_complete_delivery_assignment(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_complete_delivery_assignment(UUID)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_complete_delivery_assignment(UUID) TO service_role;

COMMENT ON FUNCTION public.dt_complete_delivery_assignment(UUID) IS
  'Lifecycle RPC: lock order→partner→assignment→sessions, complete open sessions, mark assignment completed.';

-- Open a pending tracking session for an active assignment.
CREATE OR REPLACE FUNCTION public.dt_open_tracking_session(
  p_assignment_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id UUID;
  v_partner_id UUID;
  v_assignment_status TEXT;
  v_partner_status TEXT;
  v_session_id UUID;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  SELECT a.order_id, a.delivery_partner_id, a.status
  INTO v_order_id, v_partner_id, v_assignment_status
  FROM public.order_delivery_assignments AS a
  WHERE a.id = p_assignment_id;

  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'assignment % not found', p_assignment_id;
  END IF;

  -- Lock order → partner → assignment before inserting session (order FK).
  PERFORM public.dt_internal_lock_order(v_order_id);

  SELECT dp.status INTO v_partner_status
  FROM public.delivery_partners AS dp
  WHERE dp.id = v_partner_id
  FOR UPDATE OF dp;

  SELECT a.order_id, a.delivery_partner_id, a.status
  INTO v_order_id, v_partner_id, v_assignment_status
  FROM public.order_delivery_assignments AS a
  WHERE a.id = p_assignment_id
  FOR UPDATE OF a;

  IF v_assignment_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'assignment % is not active (found %)',
      p_assignment_id, COALESCE(v_assignment_status, 'missing');
  END IF;

  IF v_partner_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'delivery partner is not active (found %)',
      COALESCE(v_partner_status, 'missing');
  END IF;

  INSERT INTO public.delivery_tracking_sessions (
    order_id,
    delivery_partner_id,
    assignment_id,
    status
  )
  VALUES (
    v_order_id,
    v_partner_id,
    p_assignment_id,
    'pending'
  )
  RETURNING id INTO v_session_id;

  RETURN v_session_id;
END;
$$;

ALTER FUNCTION public.dt_open_tracking_session(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_open_tracking_session(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_open_tracking_session(UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_open_tracking_session(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.dt_activate_tracking_session(
  p_session_id UUID
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id UUID;
  v_partner_id UUID;
  v_assignment_id UUID;
  v_session_status TEXT;
  v_assignment_status TEXT;
  v_partner_status TEXT;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  SELECT s.order_id, s.delivery_partner_id, s.assignment_id, s.status
  INTO v_order_id, v_partner_id, v_assignment_id, v_session_status
  FROM public.delivery_tracking_sessions AS s
  WHERE s.id = p_session_id;

  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'tracking session % not found', p_session_id;
  END IF;

  PERFORM public.dt_internal_lock_order(v_order_id);

  SELECT dp.status INTO v_partner_status
  FROM public.delivery_partners AS dp
  WHERE dp.id = v_partner_id
  FOR UPDATE OF dp;

  SELECT a.status INTO v_assignment_status
  FROM public.order_delivery_assignments AS a
  WHERE a.id = v_assignment_id
  FOR UPDATE OF a;

  SELECT s.status INTO v_session_status
  FROM public.delivery_tracking_sessions AS s
  WHERE s.id = p_session_id
  FOR UPDATE OF s;

  IF v_session_status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'session % must be pending to activate (found %)',
      p_session_id, COALESCE(v_session_status, 'missing');
  END IF;

  IF v_assignment_status IS DISTINCT FROM 'active'
     OR v_partner_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'cannot activate session unless assignment and partner are active';
  END IF;

  UPDATE public.delivery_tracking_sessions AS s
  SET
    status = 'active',
    started_at = COALESCE(s.started_at, pg_catalog.now()),
    updated_at = pg_catalog.now()
  WHERE s.id = p_session_id;
END;
$$;

ALTER FUNCTION public.dt_activate_tracking_session(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_activate_tracking_session(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_activate_tracking_session(UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_activate_tracking_session(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.dt_close_tracking_session(
  p_session_id UUID,
  p_status TEXT DEFAULT 'completed'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id UUID;
  v_partner_id UUID;
  v_assignment_id UUID;
  v_session_status TEXT;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_status NOT IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'close status must be completed or cancelled';
  END IF;

  SELECT s.order_id, s.delivery_partner_id, s.assignment_id, s.status
  INTO v_order_id, v_partner_id, v_assignment_id, v_session_status
  FROM public.delivery_tracking_sessions AS s
  WHERE s.id = p_session_id;

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'tracking session % not found', p_session_id;
  END IF;

  PERFORM public.dt_internal_lock_order(v_order_id);

  PERFORM 1 FROM public.delivery_partners AS dp
  WHERE dp.id = v_partner_id FOR UPDATE OF dp;

  PERFORM 1 FROM public.order_delivery_assignments AS a
  WHERE a.id = v_assignment_id FOR UPDATE OF a;

  SELECT s.status INTO v_session_status
  FROM public.delivery_tracking_sessions AS s
  WHERE s.id = p_session_id
  FOR UPDATE OF s;

  IF v_session_status NOT IN ('pending', 'active') THEN
    RETURN; -- idempotent close
  END IF;

  UPDATE public.delivery_tracking_sessions AS s
  SET
    status = p_status,
    ended_at = COALESCE(s.ended_at, pg_catalog.now()),
    updated_at = pg_catalog.now()
  WHERE s.id = p_session_id;
END;
$$;

ALTER FUNCTION public.dt_close_tracking_session(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_close_tracking_session(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_close_tracking_session(UUID, TEXT)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_close_tracking_session(UUID, TEXT) TO service_role;

-- GPS upsert: lock order → partner → assignment → session → location.
CREATE OR REPLACE FUNCTION public.dt_upsert_delivery_location(
  p_session_id UUID,
  p_latitude NUMERIC,
  p_longitude NUMERIC,
  p_recorded_at TIMESTAMPTZ,
  p_accuracy_meters NUMERIC DEFAULT NULL,
  p_heading_degrees NUMERIC DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id UUID;
  v_partner_id UUID;
  v_assignment_id UUID;
  v_session_status TEXT;
  v_assignment_status TEXT;
  v_partner_status TEXT;
  v_assignment_order_id UUID;
  v_assignment_partner_id UUID;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_session_id IS NULL OR p_recorded_at IS NULL THEN
    RAISE EXCEPTION 'session_id and recorded_at are required';
  END IF;

  IF p_latitude IS NULL OR p_latitude < -90 OR p_latitude > 90
     OR p_longitude IS NULL OR p_longitude < -180 OR p_longitude > 180 THEN
    RAISE EXCEPTION 'latitude/longitude out of range';
  END IF;

  SELECT s.order_id, s.delivery_partner_id, s.assignment_id, s.status
  INTO v_order_id, v_partner_id, v_assignment_id, v_session_status
  FROM public.delivery_tracking_sessions AS s
  WHERE s.id = p_session_id;

  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'tracking session % not found', p_session_id;
  END IF;

  -- Global lock order: order BEFORE partner (avoids deadlock vs order DELETE).
  -- Explicit order lock also covers the location INSERT FK KEY SHARE on orders.
  PERFORM public.dt_internal_lock_order(v_order_id);

  SELECT dp.status INTO v_partner_status
  FROM public.delivery_partners AS dp
  WHERE dp.id = v_partner_id
  FOR UPDATE OF dp;

  SELECT a.status, a.order_id, a.delivery_partner_id
  INTO v_assignment_status, v_assignment_order_id, v_assignment_partner_id
  FROM public.order_delivery_assignments AS a
  WHERE a.id = v_assignment_id
  FOR UPDATE OF a;

  SELECT s.status, s.order_id, s.delivery_partner_id
  INTO v_session_status, v_order_id, v_partner_id
  FROM public.delivery_tracking_sessions AS s
  WHERE s.id = p_session_id
  FOR UPDATE OF s;

  IF v_session_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION
      'GPS updates require an active tracking session (found %)',
      COALESCE(v_session_status, 'missing');
  END IF;

  IF v_assignment_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION
      'GPS updates require an active assignment (found %)',
      COALESCE(v_assignment_status, 'missing');
  END IF;

  IF v_assignment_order_id <> v_order_id
     OR v_assignment_partner_id <> v_partner_id THEN
    RAISE EXCEPTION 'tracking session assignment no longer matches order/partner';
  END IF;

  IF v_partner_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION
      'GPS updates require an active delivery partner (found %)',
      COALESCE(v_partner_status, 'missing');
  END IF;

  -- Lock order step 4: existing location row (if any) before upsert
  PERFORM 1
  FROM public.delivery_location_latest AS loc
  WHERE loc.tracking_session_id = p_session_id
  FOR UPDATE OF loc;

  INSERT INTO public.delivery_location_latest AS loc (
    tracking_session_id,
    order_id,
    delivery_partner_id,
    latitude,
    longitude,
    accuracy_meters,
    heading_degrees,
    recorded_at,
    received_at
  )
  VALUES (
    p_session_id,
    v_order_id,
    v_partner_id,
    p_latitude,
    p_longitude,
    p_accuracy_meters,
    p_heading_degrees,
    p_recorded_at,
    pg_catalog.now()
  )
  ON CONFLICT (tracking_session_id) DO UPDATE
    SET
      latitude = EXCLUDED.latitude,
      longitude = EXCLUDED.longitude,
      accuracy_meters = EXCLUDED.accuracy_meters,
      heading_degrees = EXCLUDED.heading_degrees,
      recorded_at = EXCLUDED.recorded_at,
      received_at = pg_catalog.now(),
      updated_at = pg_catalog.now();
END;
$$;

ALTER FUNCTION public.dt_upsert_delivery_location(UUID, NUMERIC, NUMERIC, TIMESTAMPTZ, NUMERIC, NUMERIC)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_upsert_delivery_location(UUID, NUMERIC, NUMERIC, TIMESTAMPTZ, NUMERIC, NUMERIC)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_upsert_delivery_location(UUID, NUMERIC, NUMERIC, TIMESTAMPTZ, NUMERIC, NUMERIC)
  FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_upsert_delivery_location(UUID, NUMERIC, NUMERIC, TIMESTAMPTZ, NUMERIC, NUMERIC)
  TO service_role;

COMMENT ON FUNCTION public.dt_upsert_delivery_location(UUID, NUMERIC, NUMERIC, TIMESTAMPTZ, NUMERIC, NUMERIC) IS
  'Lifecycle RPC: lock order→partner→assignment→session→location, revalidate active, upsert GPS.';

-- Purge all tracking rows for an order under global lock order.
-- Used by BEFORE DELETE on orders (order row already FOR UPDATE) and by tests.
CREATE OR REPLACE FUNCTION public.dt_purge_order_tracking(p_order_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r RECORD;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_order_id IS NULL THEN
    RETURN;
  END IF;

  -- Step 1: order (re-entrant if caller is BEFORE DELETE which already holds it)
  PERFORM public.dt_internal_lock_order(p_order_id);

  -- 2) All involved partners (UUID order)
  FOR r IN
    SELECT dp.id
    FROM public.delivery_partners AS dp
    WHERE dp.id IN (
      SELECT a.delivery_partner_id
      FROM public.order_delivery_assignments AS a
      WHERE a.order_id = p_order_id
      UNION
      SELECT s.delivery_partner_id
      FROM public.delivery_tracking_sessions AS s
      WHERE s.order_id = p_order_id
    )
    ORDER BY dp.id
    FOR UPDATE OF dp
  LOOP
    NULL;
  END LOOP;

  -- 2) Assignments
  FOR r IN
    SELECT a.id
    FROM public.order_delivery_assignments AS a
    WHERE a.order_id = p_order_id
    ORDER BY a.id
    FOR UPDATE OF a
  LOOP
    NULL;
  END LOOP;

  -- 3) Sessions
  FOR r IN
    SELECT s.id
    FROM public.delivery_tracking_sessions AS s
    WHERE s.order_id = p_order_id
    ORDER BY s.id
    FOR UPDATE OF s
  LOOP
    NULL;
  END LOOP;

  -- 4) Locations then delete children → parents
  FOR r IN
    SELECT loc.tracking_session_id
    FROM public.delivery_location_latest AS loc
    WHERE loc.order_id = p_order_id
    ORDER BY loc.tracking_session_id
    FOR UPDATE OF loc
  LOOP
    NULL;
  END LOOP;

  DELETE FROM public.delivery_location_latest AS loc
  WHERE loc.order_id = p_order_id;

  DELETE FROM public.delivery_tracking_sessions AS s
  WHERE s.order_id = p_order_id;

  DELETE FROM public.order_delivery_assignments AS a
  WHERE a.order_id = p_order_id;
END;
$$;

ALTER FUNCTION public.dt_purge_order_tracking(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_purge_order_tracking(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_purge_order_tracking(UUID) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_purge_order_tracking(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.dt_orders_bd_purge_tracking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.dt_purge_order_tracking(OLD.id);
  RETURN OLD;
END;
$$;

ALTER FUNCTION public.dt_orders_bd_purge_tracking() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_orders_bd_purge_tracking() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dt_orders_bd_purge_tracking() FROM anon, authenticated;

DROP TRIGGER IF EXISTS dt_orders_bd_purge_tracking ON public.orders;
CREATE TRIGGER dt_orders_bd_purge_tracking
  BEFORE DELETE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.dt_orders_bd_purge_tracking();

COMMENT ON FUNCTION public.dt_purge_order_tracking(UUID) IS
  'Lock order→partner→assignment→session→location then delete tracking rows for an order.';

-- =============================================================================
-- 4. RLS READ HELPERS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.dt_is_order_owner(p_order_id UUID)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ok boolean;
BEGIN
  PERFORM public.dt_internal_begin_privileged();
  SELECT EXISTS (
    SELECT 1 FROM public.orders AS o
    WHERE o.id = p_order_id AND o.user_id = auth.uid()
  ) INTO v_ok;
  RETURN COALESCE(v_ok, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.dt_is_delivery_partner_profile(p_partner_id UUID)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ok boolean;
BEGIN
  PERFORM public.dt_internal_begin_privileged();
  SELECT EXISTS (
    SELECT 1 FROM public.delivery_partners AS dp
    WHERE dp.id = p_partner_id AND dp.profile_id = auth.uid()
  ) INTO v_ok;
  RETURN COALESCE(v_ok, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.dt_customer_can_view_partner(p_partner_id UUID)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ok boolean;
BEGIN
  PERFORM public.dt_internal_begin_privileged();
  -- Only current (active assignment or open/active tracking session) relationships.
  SELECT EXISTS (
    SELECT 1
    FROM public.order_delivery_assignments AS a
    JOIN public.orders AS o ON o.id = a.order_id
    WHERE a.delivery_partner_id = p_partner_id
      AND a.status = 'active'
      AND o.user_id = auth.uid()
  ) OR EXISTS (
    SELECT 1
    FROM public.delivery_tracking_sessions AS s
    JOIN public.orders AS o ON o.id = s.order_id
    WHERE s.delivery_partner_id = p_partner_id
      AND s.status IN ('pending', 'active')
      AND o.user_id = auth.uid()
  ) INTO v_ok;
  RETURN COALESCE(v_ok, false);
END;
$$;

ALTER FUNCTION public.dt_is_order_owner(UUID) OWNER TO postgres;
ALTER FUNCTION public.dt_is_delivery_partner_profile(UUID) OWNER TO postgres;
ALTER FUNCTION public.dt_customer_can_view_partner(UUID) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.dt_is_order_owner(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dt_is_delivery_partner_profile(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dt_customer_can_view_partner(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.dt_is_order_owner(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dt_is_delivery_partner_profile(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dt_customer_can_view_partner(UUID) TO authenticated, service_role;

-- =============================================================================
-- 5. RLS + TABLE GRANTS
-- service_role: SELECT only on tables; mutations via RPCs above.
-- =============================================================================

ALTER TABLE public.delivery_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_delivery_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_tracking_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_location_latest ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.delivery_partners FORCE ROW LEVEL SECURITY;
ALTER TABLE public.order_delivery_assignments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_tracking_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_location_latest FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.delivery_partners FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.order_delivery_assignments FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.delivery_tracking_sessions FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE public.delivery_location_latest FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.delivery_partners TO authenticated;
GRANT SELECT ON TABLE public.order_delivery_assignments TO authenticated;
GRANT SELECT ON TABLE public.delivery_tracking_sessions TO authenticated;
GRANT SELECT ON TABLE public.delivery_location_latest TO authenticated;

-- Nest reads rows via service_role; writes only through lifecycle RPCs.
GRANT SELECT ON TABLE public.delivery_partners TO service_role;
GRANT SELECT ON TABLE public.order_delivery_assignments TO service_role;
GRANT SELECT ON TABLE public.delivery_tracking_sessions TO service_role;
GRANT SELECT ON TABLE public.delivery_location_latest TO service_role;

DROP POLICY IF EXISTS delivery_partners_select_own ON public.delivery_partners;
CREATE POLICY delivery_partners_select_own
  ON public.delivery_partners
  FOR SELECT TO authenticated
  USING (auth.uid() = profile_id);

DROP POLICY IF EXISTS delivery_partners_select_for_own_order ON public.delivery_partners;
CREATE POLICY delivery_partners_select_for_own_order
  ON public.delivery_partners
  FOR SELECT TO authenticated
  USING (public.dt_customer_can_view_partner(id));

DROP POLICY IF EXISTS order_delivery_assignments_select_own_order
  ON public.order_delivery_assignments;
CREATE POLICY order_delivery_assignments_select_own_order
  ON public.order_delivery_assignments
  FOR SELECT TO authenticated
  USING (public.dt_is_order_owner(order_id));

DROP POLICY IF EXISTS order_delivery_assignments_select_own_partner
  ON public.order_delivery_assignments;
CREATE POLICY order_delivery_assignments_select_own_partner
  ON public.order_delivery_assignments
  FOR SELECT TO authenticated
  USING (public.dt_is_delivery_partner_profile(delivery_partner_id));

DROP POLICY IF EXISTS delivery_tracking_sessions_select_own_order
  ON public.delivery_tracking_sessions;
CREATE POLICY delivery_tracking_sessions_select_own_order
  ON public.delivery_tracking_sessions
  FOR SELECT TO authenticated
  USING (public.dt_is_order_owner(order_id));

DROP POLICY IF EXISTS delivery_tracking_sessions_select_own_partner
  ON public.delivery_tracking_sessions;
CREATE POLICY delivery_tracking_sessions_select_own_partner
  ON public.delivery_tracking_sessions
  FOR SELECT TO authenticated
  USING (public.dt_is_delivery_partner_profile(delivery_partner_id));

DROP POLICY IF EXISTS delivery_location_latest_select_own_order
  ON public.delivery_location_latest;
CREATE POLICY delivery_location_latest_select_own_order
  ON public.delivery_location_latest
  FOR SELECT TO authenticated
  USING (public.dt_is_order_owner(order_id));

DROP POLICY IF EXISTS delivery_location_latest_select_own_partner
  ON public.delivery_location_latest;
CREATE POLICY delivery_location_latest_select_own_partner
  ON public.delivery_location_latest
  FOR SELECT TO authenticated
  USING (public.dt_is_delivery_partner_profile(delivery_partner_id));

-- No INSERT/UPDATE/DELETE policies for authenticated or anon.
-- No admin-role RLS policies: admins use Nest + service_role RPCs after AdminGuard.

COMMIT;
