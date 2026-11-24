-- =============================================================================
-- Aahaa — Admin Support Stage 1–2 review corrections
-- Migration: 20261149000000_admin_support_atomicity_and_search
-- Target: Supabase PostgreSQL
--
-- - Tighten support_ticket_public_id_seq privileges
-- - Pin search_path on create RPC
-- - Atomic RPCs: add message, update ticket
-- - Efficient paginated user/admin search RPCs
-- Nest AuthGuard + AdminGuard + service_role only. Do not grant to clients.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Sequence privileges (name confirmed from 20261148000000)
-- -----------------------------------------------------------------------------
REVOKE ALL ON SEQUENCE public.support_ticket_public_id_seq
  FROM PUBLIC, anon, authenticated;

GRANT USAGE, SELECT ON SEQUENCE public.support_ticket_public_id_seq
  TO service_role;

-- -----------------------------------------------------------------------------
-- 2. Harden create RPC (same signature; pin search_path)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_create_ticket(
  p_requester_profile_id UUID,
  p_requester_role TEXT,
  p_category TEXT,
  p_subject TEXT,
  p_description TEXT,
  p_created_by_profile_id UUID,
  p_priority TEXT DEFAULT 'normal',
  p_order_id UUID DEFAULT NULL,
  p_assigned_admin_profile_id UUID DEFAULT NULL,
  p_location_id UUID DEFAULT NULL,
  p_location_label TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_ticket_id UUID;
  v_public_id TEXT;
  v_seq BIGINT;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF p_requester_profile_id IS NULL THEN
    RAISE EXCEPTION 'requester_profile_id is required'
      USING ERRCODE = '22023';
  END IF;
  IF p_created_by_profile_id IS NULL THEN
    RAISE EXCEPTION 'created_by_profile_id is required'
      USING ERRCODE = '22023';
  END IF;
  IF p_description IS NULL OR char_length(btrim(p_description)) = 0 THEN
    RAISE EXCEPTION 'description is required'
      USING ERRCODE = '22023';
  END IF;

  v_seq := nextval('public.support_ticket_public_id_seq');
  v_public_id :=
    'AAH-'
    || to_char((v_now AT TIME ZONE 'Asia/Kolkata'), 'YYMMDD')
    || '-'
    || lpad(v_seq::text, 5, '0');

  INSERT INTO public.support_tickets (
    public_id,
    requester_profile_id,
    requester_role,
    order_id,
    category,
    subject,
    description,
    status,
    priority,
    channel,
    assigned_admin_profile_id,
    location_id,
    location_label,
    last_admin_message_at,
    created_by_profile_id,
    created_at,
    updated_at
  ) VALUES (
    v_public_id,
    p_requester_profile_id,
    p_requester_role,
    p_order_id,
    p_category,
    btrim(p_subject),
    btrim(p_description),
    'open',
    COALESCE(NULLIF(btrim(p_priority), ''), 'normal'),
    'admin',
    p_assigned_admin_profile_id,
    p_location_id,
    NULLIF(btrim(COALESCE(p_location_label, '')), ''),
    v_now,
    p_created_by_profile_id,
    v_now,
    v_now
  )
  RETURNING id INTO v_ticket_id;

  INSERT INTO public.support_ticket_messages (
    ticket_id,
    author_profile_id,
    author_kind,
    body,
    is_internal,
    created_at
  ) VALUES (
    v_ticket_id,
    p_created_by_profile_id,
    'admin',
    btrim(p_description),
    false,
    v_now
  );

  INSERT INTO public.support_ticket_status_events (
    ticket_id,
    from_status,
    to_status,
    changed_by,
    note,
    created_at
  ) VALUES (
    v_ticket_id,
    NULL,
    'open',
    p_created_by_profile_id,
    'Ticket created by admin',
    v_now
  );

  RETURN jsonb_build_object(
    'id', v_ticket_id,
    'public_id', v_public_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_support_create_ticket(
  UUID, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, UUID, UUID, UUID, TEXT
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_support_create_ticket(
  UUID, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, UUID, UUID, UUID, TEXT
) TO service_role;

-- -----------------------------------------------------------------------------
-- 3. Atomic add message (public reply or internal note)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_add_message(
  p_ticket_id UUID,
  p_admin_profile_id UUID,
  p_body TEXT,
  p_is_internal BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_ticket public.support_tickets%ROWTYPE;
  v_now TIMESTAMPTZ := now();
  v_body TEXT := btrim(COALESCE(p_body, ''));
  v_message_id UUID;
  v_from_status TEXT;
  v_to_status TEXT;
BEGIN
  IF p_ticket_id IS NULL OR p_admin_profile_id IS NULL THEN
    RAISE EXCEPTION 'ticket_id and admin_profile_id are required'
      USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) = 0 THEN
    RAISE EXCEPTION 'body is required'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_ticket
  FROM public.support_tickets
  WHERE id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support ticket not found'
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.support_ticket_messages (
    ticket_id,
    author_profile_id,
    author_kind,
    body,
    is_internal,
    created_at
  ) VALUES (
    p_ticket_id,
    p_admin_profile_id,
    'admin',
    v_body,
    COALESCE(p_is_internal, false),
    v_now
  )
  RETURNING id INTO v_message_id;

  IF COALESCE(p_is_internal, false) THEN
    UPDATE public.support_tickets
    SET updated_at = v_now
    WHERE id = p_ticket_id;

    RETURN jsonb_build_object(
      'id', p_ticket_id,
      'message_id', v_message_id,
      'status', v_ticket.status,
      'internal', true
    );
  END IF;

  v_from_status := v_ticket.status;
  v_to_status := v_ticket.status;

  IF v_ticket.status IN ('open', 'in_progress') THEN
    v_to_status := 'waiting_on_user';
  END IF;

  IF v_to_status IS DISTINCT FROM v_from_status THEN
    INSERT INTO public.support_ticket_status_events (
      ticket_id,
      from_status,
      to_status,
      changed_by,
      note,
      created_at
    ) VALUES (
      p_ticket_id,
      v_from_status,
      v_to_status,
      p_admin_profile_id,
      'Public admin reply',
      v_now
    );
  END IF;

  UPDATE public.support_tickets
  SET
    last_admin_message_at = v_now,
    status = v_to_status,
    updated_at = v_now
  WHERE id = p_ticket_id;

  RETURN jsonb_build_object(
    'id', p_ticket_id,
    'message_id', v_message_id,
    'status', v_to_status,
    'internal', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_support_add_message(
  UUID, UUID, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_support_add_message(
  UUID, UUID, TEXT, BOOLEAN
) TO service_role;

COMMENT ON FUNCTION public.admin_support_add_message IS
  'Atomically inserts an admin message and optionally transitions open/in_progress to waiting_on_user. Internal notes skip status and last_admin_message_at.';

-- -----------------------------------------------------------------------------
-- 4. Atomic ticket update (status / priority / assignee)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_update_ticket(
  p_ticket_id UUID,
  p_admin_profile_id UUID,
  p_status TEXT DEFAULT NULL,
  p_priority TEXT DEFAULT NULL,
  p_assignee_mode TEXT DEFAULT 'unchanged',
  p_assigned_admin_profile_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_ticket public.support_tickets%ROWTYPE;
  v_now TIMESTAMPTZ := now();
  v_new_status TEXT;
  v_new_priority TEXT;
  v_new_assignee UUID;
  v_has_change BOOLEAN := false;
BEGIN
  IF p_ticket_id IS NULL OR p_admin_profile_id IS NULL THEN
    RAISE EXCEPTION 'ticket_id and admin_profile_id are required'
      USING ERRCODE = '22023';
  END IF;

  IF p_assignee_mode IS NULL
     OR p_assignee_mode NOT IN ('unchanged', 'set', 'clear') THEN
    RAISE EXCEPTION 'assignee_mode must be unchanged, set, or clear'
      USING ERRCODE = '22023';
  END IF;

  IF p_assignee_mode = 'set' AND p_assigned_admin_profile_id IS NULL THEN
    RAISE EXCEPTION 'assigned_admin_profile_id is required when assignee_mode=set'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_ticket
  FROM public.support_tickets
  WHERE id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Support ticket not found'
      USING ERRCODE = 'P0002';
  END IF;

  v_new_status := v_ticket.status;
  v_new_priority := v_ticket.priority;
  v_new_assignee := v_ticket.assigned_admin_profile_id;

  IF p_status IS NOT NULL AND btrim(p_status) <> '' THEN
    IF btrim(p_status) NOT IN (
      'open', 'in_progress', 'waiting_on_user', 'resolved', 'closed'
    ) THEN
      RAISE EXCEPTION 'invalid status'
        USING ERRCODE = '22023';
    END IF;
    v_new_status := btrim(p_status);
  END IF;

  IF p_priority IS NOT NULL AND btrim(p_priority) <> '' THEN
    IF btrim(p_priority) NOT IN ('low', 'normal', 'high', 'urgent') THEN
      RAISE EXCEPTION 'invalid priority'
        USING ERRCODE = '22023';
    END IF;
    v_new_priority := btrim(p_priority);
  END IF;

  IF p_assignee_mode = 'set' THEN
    v_new_assignee := p_assigned_admin_profile_id;
  ELSIF p_assignee_mode = 'clear' THEN
    v_new_assignee := NULL;
  END IF;

  IF v_new_status IS DISTINCT FROM v_ticket.status
     OR v_new_priority IS DISTINCT FROM v_ticket.priority
     OR v_new_assignee IS DISTINCT FROM v_ticket.assigned_admin_profile_id THEN
    v_has_change := true;
  END IF;

  IF NOT v_has_change THEN
    RETURN jsonb_build_object(
      'id', p_ticket_id,
      'status', v_ticket.status,
      'priority', v_ticket.priority,
      'assigned_admin_profile_id', v_ticket.assigned_admin_profile_id,
      'changed', false
    );
  END IF;

  -- Status event only when status actually changes.
  IF v_new_status IS DISTINCT FROM v_ticket.status THEN
    INSERT INTO public.support_ticket_status_events (
      ticket_id,
      from_status,
      to_status,
      changed_by,
      note,
      created_at
    ) VALUES (
      p_ticket_id,
      v_ticket.status,
      v_new_status,
      p_admin_profile_id,
      'Status updated by admin',
      v_now
    );
  END IF;

  UPDATE public.support_tickets
  SET
    status = v_new_status,
    priority = v_new_priority,
    assigned_admin_profile_id = v_new_assignee,
    resolved_at = CASE
      WHEN v_new_status = 'resolved' THEN v_now
      WHEN v_new_status = 'closed' THEN COALESCE(v_ticket.resolved_at, v_now)
      WHEN v_ticket.status IN ('resolved', 'closed')
           AND v_new_status NOT IN ('resolved', 'closed') THEN NULL
      ELSE v_ticket.resolved_at
    END,
    closed_at = CASE
      WHEN v_new_status = 'closed' THEN v_now
      WHEN v_new_status = 'resolved' THEN NULL
      WHEN v_ticket.status IN ('resolved', 'closed')
           AND v_new_status NOT IN ('resolved', 'closed') THEN NULL
      ELSE v_ticket.closed_at
    END,
    updated_at = v_now
  WHERE id = p_ticket_id;

  RETURN jsonb_build_object(
    'id', p_ticket_id,
    'status', v_new_status,
    'priority', v_new_priority,
    'assigned_admin_profile_id', v_new_assignee,
    'changed', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_support_update_ticket(
  UUID, UUID, TEXT, TEXT, TEXT, UUID
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_support_update_ticket(
  UUID, UUID, TEXT, TEXT, TEXT, UUID
) TO service_role;

COMMENT ON FUNCTION public.admin_support_update_ticket IS
  'Atomically updates ticket status/priority/assignee with a single status-history event only when status changes.';

-- -----------------------------------------------------------------------------
-- 5. Paginated requester search (customers / cooks / riders)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_search_users(
  p_user_type TEXT,
  p_q TEXT DEFAULT NULL,
  p_page INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_page INTEGER := GREATEST(COALESCE(p_page, 1), 1);
  v_size INTEGER := LEAST(GREATEST(COALESCE(p_page_size, 20), 1), 50);
  v_offset INTEGER;
  v_q TEXT := NULLIF(btrim(COALESCE(p_q, '')), '');
  v_like TEXT;
  v_total BIGINT := 0;
  v_items JSONB := '[]'::JSONB;
BEGIN
  v_offset := (v_page - 1) * v_size;

  IF p_user_type IS NULL OR p_user_type NOT IN (
    'customer', 'cook', 'delivery_partner'
  ) THEN
    RAISE EXCEPTION 'user_type must be customer, cook, or delivery_partner'
      USING ERRCODE = '22023';
  END IF;

  IF v_q IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  IF p_user_type = 'customer' THEN
    SELECT COUNT(*)
    INTO v_total
    FROM public.profiles p
    INNER JOIN public.user_roles ur ON ur.profile_id = p.id
    INNER JOIN public.roles r ON r.id = ur.role_id AND r.code = 'customer'
    WHERE v_like IS NULL
       OR p.full_name ILIKE v_like ESCAPE '\'
       OR p.email ILIKE v_like ESCAPE '\'
       OR p.phone ILIKE v_like ESCAPE '\';

    SELECT COALESCE(jsonb_agg(row_to_json(x)::JSONB), '[]'::JSONB)
    INTO v_items
    FROM (
      SELECT
        p.id AS "profileId",
        p.full_name AS "displayName",
        p.email,
        p.phone,
        'customer'::TEXT AS "userType"
      FROM public.profiles p
      INNER JOIN public.user_roles ur ON ur.profile_id = p.id
      INNER JOIN public.roles r ON r.id = ur.role_id AND r.code = 'customer'
      WHERE v_like IS NULL
         OR p.full_name ILIKE v_like ESCAPE '\'
         OR p.email ILIKE v_like ESCAPE '\'
         OR p.phone ILIKE v_like ESCAPE '\'
      ORDER BY p.full_name ASC NULLS LAST, p.id ASC
      LIMIT v_size OFFSET v_offset
    ) x;

  ELSIF p_user_type = 'cook' THEN
    SELECT COUNT(*)
    INTO v_total
    FROM public.cooks c
    INNER JOIN public.profiles p ON p.id = c.account_id
    WHERE v_like IS NULL
       OR c.display_name ILIKE v_like ESCAPE '\'
       OR p.full_name ILIKE v_like ESCAPE '\'
       OR p.email ILIKE v_like ESCAPE '\'
       OR p.phone ILIKE v_like ESCAPE '\';

    SELECT COALESCE(jsonb_agg(row_to_json(x)::JSONB), '[]'::JSONB)
    INTO v_items
    FROM (
      SELECT
        c.account_id AS "profileId",
        COALESCE(NULLIF(btrim(c.display_name), ''), p.full_name) AS "displayName",
        p.email,
        p.phone,
        'cook'::TEXT AS "userType"
      FROM public.cooks c
      INNER JOIN public.profiles p ON p.id = c.account_id
      WHERE v_like IS NULL
         OR c.display_name ILIKE v_like ESCAPE '\'
         OR p.full_name ILIKE v_like ESCAPE '\'
         OR p.email ILIKE v_like ESCAPE '\'
         OR p.phone ILIKE v_like ESCAPE '\'
      ORDER BY c.display_name ASC NULLS LAST, c.account_id ASC
      LIMIT v_size OFFSET v_offset
    ) x;

  ELSE
    SELECT COUNT(*)
    INTO v_total
    FROM public.delivery_partners dp
    INNER JOIN public.profiles p ON p.id = dp.profile_id
    WHERE v_like IS NULL
       OR dp.display_name ILIKE v_like ESCAPE '\'
       OR p.full_name ILIKE v_like ESCAPE '\'
       OR p.email ILIKE v_like ESCAPE '\'
       OR p.phone ILIKE v_like ESCAPE '\';

    SELECT COALESCE(jsonb_agg(row_to_json(x)::JSONB), '[]'::JSONB)
    INTO v_items
    FROM (
      SELECT
        dp.profile_id AS "profileId",
        COALESCE(NULLIF(btrim(dp.display_name), ''), p.full_name) AS "displayName",
        p.email,
        p.phone,
        'delivery_partner'::TEXT AS "userType"
      FROM public.delivery_partners dp
      INNER JOIN public.profiles p ON p.id = dp.profile_id
      WHERE v_like IS NULL
         OR dp.display_name ILIKE v_like ESCAPE '\'
         OR p.full_name ILIKE v_like ESCAPE '\'
         OR p.email ILIKE v_like ESCAPE '\'
         OR p.phone ILIKE v_like ESCAPE '\'
      ORDER BY dp.display_name ASC NULLS LAST, dp.profile_id ASC
      LIMIT v_size OFFSET v_offset
    ) x;
  END IF;

  RETURN jsonb_build_object(
    'items', COALESCE(v_items, '[]'::JSONB),
    'page', v_page,
    'pageSize', v_size,
    'total', v_total,
    'totalPages', CASE
      WHEN v_total = 0 THEN 0
      ELSE CEIL(v_total::NUMERIC / v_size)::INTEGER
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_support_search_users(
  TEXT, TEXT, INTEGER, INTEGER
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_support_search_users(
  TEXT, TEXT, INTEGER, INTEGER
) TO service_role;

-- -----------------------------------------------------------------------------
-- 6. Paginated eligible admin search (assignment)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_search_admins(
  p_q TEXT DEFAULT NULL,
  p_page INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_page INTEGER := GREATEST(COALESCE(p_page, 1), 1);
  v_size INTEGER := LEAST(GREATEST(COALESCE(p_page_size, 20), 1), 50);
  v_offset INTEGER;
  v_q TEXT := NULLIF(btrim(COALESCE(p_q, '')), '');
  v_like TEXT;
  v_total BIGINT := 0;
  v_items JSONB := '[]'::JSONB;
BEGIN
  v_offset := (v_page - 1) * v_size;

  IF v_q IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  SELECT COUNT(*)
  INTO v_total
  FROM public.profiles p
  INNER JOIN public.user_roles ur ON ur.profile_id = p.id
  INNER JOIN public.roles r ON r.id = ur.role_id AND r.code = 'admin'
  WHERE v_like IS NULL
     OR p.full_name ILIKE v_like ESCAPE '\'
     OR p.email ILIKE v_like ESCAPE '\'
     OR p.phone ILIKE v_like ESCAPE '\';

  SELECT COALESCE(jsonb_agg(row_to_json(x)::JSONB), '[]'::JSONB)
  INTO v_items
  FROM (
    SELECT
      p.id AS "profileId",
      p.full_name AS "displayName",
      p.email,
      p.phone
    FROM public.profiles p
    INNER JOIN public.user_roles ur ON ur.profile_id = p.id
    INNER JOIN public.roles r ON r.id = ur.role_id AND r.code = 'admin'
    WHERE v_like IS NULL
       OR p.full_name ILIKE v_like ESCAPE '\'
       OR p.email ILIKE v_like ESCAPE '\'
       OR p.phone ILIKE v_like ESCAPE '\'
    ORDER BY p.full_name ASC NULLS LAST, p.id ASC
    LIMIT v_size OFFSET v_offset
  ) x;

  RETURN jsonb_build_object(
    'items', COALESCE(v_items, '[]'::JSONB),
    'page', v_page,
    'pageSize', v_size,
    'total', v_total,
    'totalPages', CASE
      WHEN v_total = 0 THEN 0
      ELSE CEIL(v_total::NUMERIC / v_size)::INTEGER
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_support_search_admins(
  TEXT, INTEGER, INTEGER
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_support_search_admins(
  TEXT, INTEGER, INTEGER
) TO service_role;

COMMIT;
