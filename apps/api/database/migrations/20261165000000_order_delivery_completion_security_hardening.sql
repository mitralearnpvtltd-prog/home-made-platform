-- Harden payment, lifecycle, and delivery-history invariants for completion.
-- Forward-only follow-up to 20261164000000; do not rewrite earlier migrations.

BEGIN;

CREATE OR REPLACE FUNCTION public.dt_prevent_assignment_after_completion()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_status TEXT;
BEGIN
  PERFORM public.dt_internal_lock_order(NEW.order_id);

  SELECT o.status
  INTO v_order_status
  FROM public.orders AS o
  WHERE o.id = NEW.order_id;

  IF TG_OP = 'INSERT' THEN
    IF v_order_status IN ('completed', 'cancelled') THEN
      RAISE EXCEPTION 'cannot assign a delivery partner to a completed or cancelled order'
        USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.order_delivery_assignments AS a
      WHERE a.order_id = NEW.order_id
        AND a.status = 'completed'
    ) THEN
      RAISE EXCEPTION 'cannot assign a delivery partner after delivery completion'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.order_id IS DISTINCT FROM OLD.order_id
     OR NEW.delivery_partner_id IS DISTINCT FROM OLD.delivery_partner_id THEN
    RAISE EXCEPTION 'delivery assignment identity cannot be changed; create a new assignment'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'completed' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
       OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at
       OR NEW.unassigned_at IS DISTINCT FROM OLD.unassigned_at
       OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
       OR NEW.completed_by IS DISTINCT FROM OLD.completed_by THEN
      RAISE EXCEPTION 'completed delivery assignments are immutable'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'active'
       OR NEW.status NOT IN ('reassigned', 'cancelled', 'completed') THEN
      RAISE EXCEPTION 'invalid delivery assignment status transition: % to %',
        OLD.status, NEW.status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status = 'active'
     AND (
       v_order_status IN ('completed', 'cancelled')
       OR EXISTS (
         SELECT 1
         FROM public.order_delivery_assignments AS a
         WHERE a.order_id = NEW.order_id
           AND a.status = 'completed'
           AND a.id <> OLD.id
       )
     ) THEN
    RAISE EXCEPTION 'cannot reopen a delivery assignment for a terminal order'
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
  BEFORE INSERT OR UPDATE ON public.order_delivery_assignments
  FOR EACH ROW
  EXECUTE FUNCTION public.dt_prevent_assignment_after_completion();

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
  v_order_status TEXT;
  v_partner_status TEXT;
  v_assignment_id UUID;
  r RECORD;
BEGIN
  PERFORM public.dt_internal_begin_privileged();

  IF p_order_id IS NULL OR p_partner_id IS NULL THEN
    RAISE EXCEPTION 'order_id and partner_id are required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM public.dt_internal_lock_order(p_order_id);

  SELECT o.status
  INTO v_order_status
  FROM public.orders AS o
  WHERE o.id = p_order_id;

  IF v_order_status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'cannot assign a delivery partner to a completed or cancelled order'
      USING ERRCODE = '23514';
  END IF;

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
    RAISE EXCEPTION 'delivery partner % not found', p_partner_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_partner_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION
      'cannot assign delivery partner % because status is % (must be active)',
      p_partner_id,
      v_partner_status
      USING ERRCODE = '23514';
  END IF;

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

  SELECT dp.status
  INTO v_partner_status
  FROM public.delivery_partners AS dp
  WHERE dp.id = p_partner_id
  FOR UPDATE OF dp;

  IF v_partner_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION
      'cannot assign delivery partner % because status changed to % during assignment',
      p_partner_id,
      COALESCE(v_partner_status, 'missing')
      USING ERRCODE = '23514';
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

ALTER FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.admin_reconcile_completed_order_delivery(
  p_order_id UUID,
  p_actor_profile_id UUID,
  p_completed_at TIMESTAMPTZ
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_order_id IS NULL OR p_actor_profile_id IS NULL OR p_completed_at IS NULL THEN
    RAISE EXCEPTION 'order_id, actor_profile_id, and completed_at are required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM public.dt_internal_lock_order(p_order_id);

  PERFORM dp.id
  FROM public.delivery_partners AS dp
  WHERE dp.id IN (
    SELECT a.delivery_partner_id
    FROM public.order_delivery_assignments AS a
    WHERE a.order_id = p_order_id
      AND a.status = 'active'
  )
  ORDER BY dp.id
  FOR UPDATE OF dp;

  PERFORM a.id
  FROM public.order_delivery_assignments AS a
  WHERE a.order_id = p_order_id
    AND a.status = 'active'
  ORDER BY a.id
  FOR UPDATE OF a;

  PERFORM s.id
  FROM public.delivery_tracking_sessions AS s
  WHERE s.assignment_id IN (
    SELECT a.id
    FROM public.order_delivery_assignments AS a
    WHERE a.order_id = p_order_id
      AND a.status = 'active'
  )
    AND s.status IN ('pending', 'active')
  ORDER BY s.id
  FOR UPDATE OF s;

  UPDATE public.delivery_tracking_sessions AS s
  SET
    status = 'completed',
    started_at = COALESCE(s.started_at, p_completed_at),
    ended_at = COALESCE(s.ended_at, p_completed_at),
    updated_at = p_completed_at
  WHERE s.assignment_id IN (
    SELECT a.id
    FROM public.order_delivery_assignments AS a
    WHERE a.order_id = p_order_id
      AND a.status = 'active'
  )
    AND s.status IN ('pending', 'active');

  UPDATE public.order_delivery_assignments AS a
  SET
    status = 'completed',
    completed_at = COALESCE(a.completed_at, p_completed_at),
    completed_by = COALESCE(a.completed_by, p_actor_profile_id),
    unassigned_at = COALESCE(a.unassigned_at, p_completed_at),
    updated_at = p_completed_at
  WHERE a.order_id = p_order_id
    AND a.status = 'active';
END;
$$;

ALTER FUNCTION public.admin_reconcile_completed_order_delivery(UUID, UUID, TIMESTAMPTZ)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_reconcile_completed_order_delivery(UUID, UUID, TIMESTAMPTZ)
  FROM PUBLIC, anon, authenticated, service_role;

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
  v_order public.orders%ROWTYPE;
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

  SELECT o.*
  INTO v_order
  FROM public.orders AS o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'cancelled order cannot be completed'
      USING ERRCODE = '23514';
  END IF;

  IF v_order.status NOT IN ('ready_for_pickup', 'completed') THEN
    RAISE EXCEPTION 'order must be ready_for_pickup before completion'
      USING ERRCODE = '23514';
  END IF;

  IF v_order.payment_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'order payment must be paid before completion'
      USING ERRCODE = '23514';
  END IF;

  IF COALESCE(v_order.payment_method, '') = 'cash_on_delivery' THEN
    IF v_order.payment_collected_at IS NULL
       OR v_order.payment_collected_by IS NULL
       OR v_order.payment_collection_source IS NULL THEN
      RAISE EXCEPTION 'COD collection must be recorded before order completion'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_order.cashfree_order_id IS NULL
     OR v_order.payment_verified_at IS NULL THEN
    RAISE EXCEPTION 'successful Cashfree payment must be verified before order completion'
      USING ERRCODE = '23514';
  END IF;

  IF v_order.status = 'completed' THEN
    IF v_order.completed_at IS NULL OR v_order.completed_by IS NULL THEN
      RAISE EXCEPTION
        'completed order is missing completion attribution; manual audit and reconciliation are required'
        USING ERRCODE = '23514';
    END IF;

    RETURN pg_catalog.jsonb_build_object(
      'order_id', p_order_id,
      'status', 'completed',
      'completed_at', v_order.completed_at,
      'completed_by', v_order.completed_by,
      'already_completed', true
    );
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

  PERFORM public.admin_reconcile_completed_order_delivery(
    p_order_id,
    p_actor_profile_id,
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
  v_order_status TEXT;
  v_payment_status TEXT;
  v_payment_method TEXT;
  v_payment_collected_at TIMESTAMPTZ;
  v_payment_collected_by UUID;
  v_payment_collection_source TEXT;
  v_cashfree_order_id TEXT;
  v_payment_verified_at TIMESTAMPTZ;
  v_partner_id UUID;
  v_partner_profile_id UUID;
  v_partner_status TEXT;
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

  SELECT
    o.status,
    o.payment_status,
    o.payment_method,
    o.payment_collected_at,
    o.payment_collected_by,
    o.payment_collection_source,
    o.cashfree_order_id,
    o.payment_verified_at
  INTO
    v_order_status,
    v_payment_status,
    v_payment_method,
    v_payment_collected_at,
    v_payment_collected_by,
    v_payment_collection_source,
    v_cashfree_order_id,
    v_payment_verified_at
  FROM public.orders AS o
  WHERE o.id = p_order_id;

  IF v_order_status = 'cancelled' THEN
    RAISE EXCEPTION 'cancelled order cannot be delivered'
      USING ERRCODE = '23514';
  END IF;

  IF v_order_status NOT IN ('ready_for_pickup', 'completed') THEN
    RAISE EXCEPTION 'order must be ready_for_pickup or completed before delivery completion'
      USING ERRCODE = '23514';
  END IF;

  IF v_payment_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'order payment must be paid before delivery completion'
      USING ERRCODE = '23514';
  END IF;

  IF COALESCE(v_payment_method, '') = 'cash_on_delivery' THEN
    IF v_payment_collected_at IS NULL
       OR v_payment_collected_by IS NULL
       OR v_payment_collection_source IS NULL THEN
      RAISE EXCEPTION 'COD collection must be recorded before delivery completion'
        USING ERRCODE = '23514';
    END IF;
  ELSIF v_cashfree_order_id IS NULL
     OR v_payment_verified_at IS NULL THEN
    RAISE EXCEPTION 'successful Cashfree payment must be verified before delivery completion'
      USING ERRCODE = '23514';
  END IF;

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

    SELECT dp.profile_id, dp.status
    INTO v_partner_profile_id, v_partner_status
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

    IF v_partner_status IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'delivery partner account is not active'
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

  SELECT dp.profile_id, dp.status
  INTO v_partner_profile_id, v_partner_status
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

  IF v_partner_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'delivery partner account is not active'
      USING ERRCODE = '42501';
  END IF;

  IF v_order_status <> 'ready_for_pickup' THEN
    RAISE EXCEPTION 'order must be ready_for_pickup before delivery completion'
      USING ERRCODE = '23514';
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
