-- Add auditable, atomic completion workflows for Admin orders and rider assignments.

BEGIN;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_by UUID
    REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS orders_completed_at_idx
  ON public.orders (completed_at DESC)
  WHERE completed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.order_status_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  order_id_snapshot UUID NOT NULL,
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  actor_profile_id UUID NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role = 'admin'),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT order_status_events_valid_completion CHECK (
    from_status = 'ready_for_pickup' AND to_status = 'completed'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS order_status_events_completed_order_uidx
  ON public.order_status_events (order_id_snapshot)
  WHERE to_status = 'completed';

ALTER TABLE public.order_status_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.order_status_events
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_order_status_events_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'order status events are append-only'
    USING ERRCODE = '55000';
END;
$$;

ALTER FUNCTION public.admin_order_status_events_immutable() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_order_status_events_immutable()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS order_status_events_immutable
  ON public.order_status_events;
CREATE TRIGGER order_status_events_immutable
  BEFORE UPDATE OR DELETE ON public.order_status_events
  FOR EACH ROW
  EXECUTE FUNCTION public.admin_order_status_events_immutable();

CREATE OR REPLACE FUNCTION public.admin_complete_order(
  p_order_id UUID,
  p_actor_profile_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status TEXT;
  v_completed_at TIMESTAMPTZ;
  v_completed_by UUID;
  v_now TIMESTAMPTZ;
BEGIN
  IF p_order_id IS NULL OR p_actor_profile_id IS NULL THEN
    RAISE EXCEPTION 'order_id and actor_profile_id are required'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.user_roles AS ur
    JOIN public.roles AS r ON r.id = ur.role_id
    WHERE ur.profile_id = p_actor_profile_id
      AND r.code = 'admin'
  ) THEN
    RAISE EXCEPTION 'admin authorization required'
      USING ERRCODE = '42501';
  END IF;

  SELECT o.status, o.completed_at, o.completed_by
  INTO v_status, v_completed_at, v_completed_by
  FROM public.orders AS o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_status = 'completed' THEN
    RETURN pg_catalog.jsonb_build_object(
      'order_id', p_order_id,
      'status', v_status,
      'completed_at', v_completed_at,
      'completed_by', v_completed_by,
      'already_completed', true
    );
  END IF;

  IF v_status = 'cancelled' THEN
    RAISE EXCEPTION 'cancelled order cannot be completed'
      USING ERRCODE = '23514';
  END IF;

  IF v_status <> 'ready_for_pickup' THEN
    RAISE EXCEPTION 'order must be ready_for_pickup before completion'
      USING ERRCODE = '23514';
  END IF;

  v_now := pg_catalog.clock_timestamp();

  UPDATE public.orders AS o
  SET
    status = 'completed',
    completed_at = v_now,
    completed_by = p_actor_profile_id,
    updated_at = v_now
  WHERE o.id = p_order_id;

  INSERT INTO public.order_status_events (
    order_id,
    order_id_snapshot,
    from_status,
    to_status,
    actor_profile_id,
    actor_role,
    occurred_at
  )
  VALUES (
    p_order_id,
    p_order_id,
    'ready_for_pickup',
    'completed',
    p_actor_profile_id,
    'admin',
    v_now
  );

  RETURN pg_catalog.jsonb_build_object(
    'order_id', p_order_id,
    'status', 'completed',
    'completed_at', v_now,
    'completed_by', p_actor_profile_id,
    'already_completed', false
  );
END;
$$;

ALTER FUNCTION public.admin_complete_order(UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_complete_order(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_complete_order(UUID, UUID)
  TO service_role;

ALTER TABLE public.order_delivery_assignments
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS completed_by UUID
    REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS order_delivery_assignments_completed_order_idx
  ON public.order_delivery_assignments (order_id)
  WHERE status = 'completed';

CREATE OR REPLACE FUNCTION public.dt_prevent_assignment_after_completion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.dt_internal_lock_order(NEW.order_id);

  IF EXISTS (
    SELECT 1
    FROM public.order_delivery_assignments AS a
    WHERE a.order_id = NEW.order_id
      AND a.status = 'completed'
  ) THEN
    RAISE EXCEPTION 'delivery assignment cannot be changed after completion'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.dt_prevent_assignment_after_completion()
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_prevent_assignment_after_completion()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS order_delivery_assignments_prevent_completed_reassignment
  ON public.order_delivery_assignments;
CREATE TRIGGER order_delivery_assignments_prevent_completed_reassignment
  BEFORE INSERT ON public.order_delivery_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.dt_prevent_assignment_after_completion();

CREATE OR REPLACE FUNCTION public.dt_complete_delivery_for_order(
  p_order_id UUID,
  p_actor_profile_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_assignment public.order_delivery_assignments%ROWTYPE;
  v_partner_id UUID;
  v_partner_profile_id UUID;
  v_completed_count INTEGER;
  v_active_count INTEGER;
  v_now TIMESTAMPTZ;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_order_id IS NULL OR p_actor_profile_id IS NULL THEN
    RAISE EXCEPTION 'order_id and actor_profile_id are required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM public.dt_internal_lock_order(p_order_id);

  SELECT pg_catalog.count(*)
  INTO v_completed_count
  FROM public.order_delivery_assignments AS a
  WHERE a.order_id = p_order_id
    AND a.status = 'completed';

  SELECT pg_catalog.count(*)
  INTO v_active_count
  FROM public.order_delivery_assignments AS a
  WHERE a.order_id = p_order_id
    AND a.status = 'active';

  IF v_completed_count > 1 OR (v_completed_count = 1 AND v_active_count > 0) THEN
    RAISE EXCEPTION 'delivery assignment history is inconsistent for this order'
      USING ERRCODE = '23514';
  END IF;

  IF v_completed_count = 1 THEN
    SELECT a.delivery_partner_id
    INTO v_partner_id
    FROM public.order_delivery_assignments AS a
    WHERE a.order_id = p_order_id
      AND a.status = 'completed';

    SELECT dp.profile_id
    INTO v_partner_profile_id
    FROM public.delivery_partners AS dp
    WHERE dp.id = v_partner_id
    FOR UPDATE OF dp;

    SELECT a.*
    INTO v_assignment
    FROM public.order_delivery_assignments AS a
    WHERE a.order_id = p_order_id
      AND a.status = 'completed'
      AND a.delivery_partner_id = v_partner_id
    FOR UPDATE OF a;

    IF v_partner_profile_id IS DISTINCT FROM p_actor_profile_id THEN
      RAISE EXCEPTION 'only the rider who completed this delivery may retry completion'
        USING ERRCODE = '42501';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'order_id', p_order_id,
      'assignment_id', v_assignment.id,
      'status', 'completed',
      'completed_at', v_assignment.completed_at,
      'completed_by', v_assignment.completed_by,
      'already_completed', true
    );
  END IF;

  SELECT a.delivery_partner_id
  INTO v_partner_id
  FROM public.order_delivery_assignments AS a
  WHERE a.order_id = p_order_id
    AND a.status = 'active'
  ORDER BY a.assigned_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'no active delivery assignment found for this order'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT dp.profile_id
  INTO v_partner_profile_id
  FROM public.delivery_partners AS dp
  WHERE dp.id = v_partner_id
  FOR UPDATE OF dp;

  SELECT a.*
  INTO v_assignment
  FROM public.order_delivery_assignments AS a
  WHERE a.order_id = p_order_id
    AND a.delivery_partner_id = v_partner_id
    AND a.status = 'active'
  FOR UPDATE OF a;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'active delivery assignment changed during completion'
      USING ERRCODE = '40001';
  END IF;

  IF v_partner_profile_id IS DISTINCT FROM p_actor_profile_id THEN
    RAISE EXCEPTION 'active delivery assignment belongs to another rider'
      USING ERRCODE = '42501';
  END IF;

  v_now := pg_catalog.clock_timestamp();

  PERFORM 1
  FROM public.delivery_tracking_sessions AS s
  WHERE s.assignment_id = v_assignment.id
    AND s.status IN ('pending', 'active')
  FOR UPDATE OF s;

  UPDATE public.delivery_tracking_sessions AS s
  SET
    status = 'completed',
    ended_at = COALESCE(s.ended_at, v_now),
    started_at = COALESCE(s.started_at, v_now),
    updated_at = v_now
  WHERE s.assignment_id = v_assignment.id
    AND s.status IN ('pending', 'active');

  UPDATE public.order_delivery_assignments AS a
  SET
    status = 'completed',
    completed_at = v_now,
    completed_by = p_actor_profile_id,
    unassigned_at = COALESCE(a.unassigned_at, v_now),
    updated_at = v_now
  WHERE a.id = v_assignment.id
    AND a.status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'active delivery assignment changed during completion'
      USING ERRCODE = '40001';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'order_id', p_order_id,
    'assignment_id', v_assignment.id,
    'status', 'completed',
    'completed_at', v_now,
    'completed_by', p_actor_profile_id,
    'already_completed', false
  );
END;
$$;

ALTER FUNCTION public.dt_complete_delivery_for_order(UUID, UUID)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_complete_delivery_for_order(UUID, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_complete_delivery_for_order(UUID, UUID)
  TO service_role;

-- Keep the existing service-role RPC signature available for trusted callers.
-- The API endpoint uses dt_complete_delivery_for_order with its authenticated actor.
CREATE OR REPLACE FUNCTION public.dt_complete_delivery_assignment(
  p_assignment_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id UUID;
  v_actor_profile_id UUID;
  v_status TEXT;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  SELECT a.order_id, dp.profile_id, a.status
  INTO v_order_id, v_actor_profile_id, v_status
  FROM public.order_delivery_assignments AS a
  JOIN public.delivery_partners AS dp
    ON dp.id = a.delivery_partner_id
  WHERE a.id = p_assignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'assignment % not found', p_assignment_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_status NOT IN ('active', 'completed') THEN
    RAISE EXCEPTION 'assignment % is not active or completed', p_assignment_id
      USING ERRCODE = '23514';
  END IF;

  PERFORM public.dt_complete_delivery_for_order(v_order_id, v_actor_profile_id);
END;
$$;

ALTER FUNCTION public.dt_complete_delivery_assignment(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_complete_delivery_assignment(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_complete_delivery_assignment(UUID)
  TO service_role;

COMMIT;
