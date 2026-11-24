-- =============================================================================
-- Aahaa — Admin Support & Complaints Stage 1
-- Migration: 20261148000000_admin_support_tickets
-- Target: Supabase PostgreSQL
--
-- Persistent support tickets, messages, and status history for Nest admin APIs.
-- Access is Nest + service_role only (AuthGuard + AdminGuard). No anon /
-- authenticated table grants. No attachment tables in this phase.
--
-- Deletion strategy: ticket FKs to profiles use ON DELETE SET NULL (nullable)
-- so ticket history is preserved if a requester/admin profile is removed.
-- =============================================================================

BEGIN;

CREATE SEQUENCE public.support_ticket_public_id_seq;

CREATE TABLE public.support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id TEXT NOT NULL,
  requester_profile_id UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  requester_role TEXT NOT NULL
    CONSTRAINT support_tickets_requester_role_valid
      CHECK (requester_role IN ('customer', 'cook', 'delivery_partner')),
  order_id UUID
    REFERENCES public.orders (id) ON DELETE SET NULL,
  category TEXT NOT NULL
    CONSTRAINT support_tickets_category_valid
      CHECK (category IN (
        'order',
        'payment',
        'pickup',
        'cook',
        'account',
        'app',
        'other'
      )),
  subject TEXT NOT NULL
    CONSTRAINT support_tickets_subject_nonempty
      CHECK (char_length(btrim(subject)) BETWEEN 1 AND 200),
  description TEXT
    CONSTRAINT support_tickets_description_length
      CHECK (
        description IS NULL
        OR char_length(btrim(description)) BETWEEN 1 AND 4000
      ),
  status TEXT NOT NULL DEFAULT 'open'
    CONSTRAINT support_tickets_status_valid
      CHECK (status IN (
        'open',
        'in_progress',
        'waiting_on_user',
        'resolved',
        'closed'
      )),
  priority TEXT NOT NULL DEFAULT 'normal'
    CONSTRAINT support_tickets_priority_valid
      CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  channel TEXT NOT NULL DEFAULT 'admin'
    CONSTRAINT support_tickets_channel_valid
      CHECK (channel IN ('admin', 'in_app', 'email', 'chat', 'report_issue')),
  assigned_admin_profile_id UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  location_id UUID
    REFERENCES public.locations (id) ON DELETE SET NULL,
  location_label TEXT
    CONSTRAINT support_tickets_location_label_length
      CHECK (
        location_label IS NULL
        OR char_length(btrim(location_label)) BETWEEN 1 AND 200
      ),
  last_requester_message_at TIMESTAMPTZ,
  last_admin_message_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  created_by_profile_id UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT support_tickets_public_id_unique UNIQUE (public_id),
  CONSTRAINT support_tickets_public_id_nonempty
    CHECK (char_length(btrim(public_id)) BETWEEN 3 AND 40)
);

CREATE INDEX support_tickets_status_created_idx
  ON public.support_tickets (status, created_at DESC);

CREATE INDEX support_tickets_requester_created_idx
  ON public.support_tickets (requester_profile_id, created_at DESC)
  WHERE requester_profile_id IS NOT NULL;

CREATE INDEX support_tickets_requester_role_idx
  ON public.support_tickets (requester_role);

CREATE INDEX support_tickets_assigned_status_idx
  ON public.support_tickets (assigned_admin_profile_id, status)
  WHERE assigned_admin_profile_id IS NOT NULL;

CREATE INDEX support_tickets_location_id_idx
  ON public.support_tickets (location_id)
  WHERE location_id IS NOT NULL;

CREATE INDEX support_tickets_location_label_idx
  ON public.support_tickets (location_label)
  WHERE location_label IS NOT NULL;

CREATE INDEX support_tickets_new_open_idx
  ON public.support_tickets (created_at DESC)
  WHERE status = 'open' AND last_admin_message_at IS NULL;

CREATE INDEX support_tickets_order_id_idx
  ON public.support_tickets (order_id)
  WHERE order_id IS NOT NULL;

CREATE TRIGGER support_tickets_set_updated_at
  BEFORE UPDATE ON public.support_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.support_tickets IS
  'Admin Support & Complaints tickets. Nest service_role only in Stage 1. New = status open AND last_admin_message_at IS NULL.';

CREATE TABLE public.support_ticket_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL
    REFERENCES public.support_tickets (id) ON DELETE CASCADE,
  author_profile_id UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  author_kind TEXT NOT NULL
    CONSTRAINT support_ticket_messages_author_kind_valid
      CHECK (author_kind IN ('requester', 'admin', 'system')),
  body TEXT NOT NULL
    CONSTRAINT support_ticket_messages_body_nonempty
      CHECK (char_length(btrim(body)) BETWEEN 1 AND 8000),
  is_internal BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX support_ticket_messages_ticket_created_idx
  ON public.support_ticket_messages (ticket_id, created_at ASC);

CREATE INDEX support_ticket_messages_public_idx
  ON public.support_ticket_messages (ticket_id, created_at ASC)
  WHERE is_internal = false;

COMMENT ON TABLE public.support_ticket_messages IS
  'Ticket conversation and internal staff notes. is_internal notes must not be exposed on user-facing APIs.';

CREATE TABLE public.support_ticket_status_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL
    REFERENCES public.support_tickets (id) ON DELETE CASCADE,
  from_status TEXT
    CONSTRAINT support_ticket_status_events_from_valid
      CHECK (
        from_status IS NULL
        OR from_status IN (
          'open',
          'in_progress',
          'waiting_on_user',
          'resolved',
          'closed'
        )
      ),
  to_status TEXT NOT NULL
    CONSTRAINT support_ticket_status_events_to_valid
      CHECK (to_status IN (
        'open',
        'in_progress',
        'waiting_on_user',
        'resolved',
        'closed'
      )),
  changed_by UUID
    REFERENCES public.profiles (id) ON DELETE SET NULL,
  note TEXT
    CONSTRAINT support_ticket_status_events_note_length
      CHECK (
        note IS NULL
        OR char_length(btrim(note)) BETWEEN 1 AND 1000
      ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX support_ticket_status_events_ticket_created_idx
  ON public.support_ticket_status_events (ticket_id, created_at ASC);

COMMENT ON TABLE public.support_ticket_status_events IS
  'Append-only status transition history for support tickets.';

ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_ticket_status_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE
  public.support_tickets,
  public.support_ticket_messages,
  public.support_ticket_status_events
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.support_tickets TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.support_ticket_messages TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.support_ticket_status_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.support_ticket_public_id_seq TO service_role;

-- Atomic create: ticket + first admin message + initial status event.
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

COMMENT ON FUNCTION public.admin_support_create_ticket IS
  'Atomically creates a support ticket, first admin message, and open status event. Callable by service_role only.';

COMMIT;
