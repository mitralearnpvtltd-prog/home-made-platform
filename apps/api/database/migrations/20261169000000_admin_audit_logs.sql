-- Unified append-only Admin Console audit events.
-- Depends on migration 670's roles, profiles, and access-change history,
-- plus the existing Admin permission catalogue. Does not modify role grants.

BEGIN;

CREATE OR REPLACE FUNCTION public.admin_audit_metadata_is_safe(p_metadata JSONB)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT
    jsonb_typeof(p_metadata) = 'object'
    AND octet_length(p_metadata::TEXT) <= 2048
    AND NOT EXISTS (
      SELECT 1
        FROM jsonb_each(p_metadata) AS entry(key, value)
       WHERE entry.key ~* '(password|otp|token|secret|email|phone|address|body|message|note|payload|url)'
          OR jsonb_typeof(entry.value) = 'object'
          OR (
            jsonb_typeof(entry.value) = 'array'
            AND EXISTS (
              SELECT 1
                FROM jsonb_array_elements(entry.value) AS item(value)
               WHERE jsonb_typeof(item.value) IN ('array', 'object')
            )
          )
    );
$$;

ALTER FUNCTION public.admin_audit_metadata_is_safe(JSONB) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_audit_metadata_is_safe(JSONB)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_audit_metadata_is_safe(JSONB)
  TO service_role;

CREATE TABLE public.admin_audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  actor_profile_id UUID,
  actor_role_code TEXT,
  action_code TEXT NOT NULL
    CHECK (action_code ~ '^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$'),
  activity_kind TEXT NOT NULL
    CHECK (activity_kind IN ('login', 'update', 'security')),
  category TEXT NOT NULL
    CHECK (category IN (
      'login_security',
      'user_management',
      'order_activities',
      'other'
    )),
  module_code TEXT NOT NULL
    CHECK (module_code ~ '^[a-z][a-z0-9_]*$'),
  target_type TEXT
    CHECK (target_type IS NULL OR target_type ~ '^[a-z][a-z0-9_]*$'),
  target_id TEXT
    CHECK (target_id IS NULL OR char_length(target_id) <= 128),
  status TEXT NOT NULL CHECK (status IN ('started', 'success', 'failed')),
  started_event_id UUID REFERENCES public.admin_audit_events(id),
  summary TEXT NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 200),
  activity_search TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple', action_code || ' ' || summary)
  ) STORED,
  metadata JSONB NOT NULL DEFAULT '{}'::JSONB
    CONSTRAINT admin_audit_events_metadata_safe
      CHECK (public.admin_audit_metadata_is_safe(metadata)),
  result_code TEXT
    CHECK (result_code IS NULL OR result_code ~ '^[a-z][a-z0-9_]{0,63}$'),
  http_status SMALLINT
    CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  request_id UUID,
  legacy_source_id UUID UNIQUE,
  CONSTRAINT admin_audit_events_actor_role_valid CHECK (
    actor_role_code IS NULL OR actor_role_code IN (
      'admin', 'cook', 'delivery_partner', 'customer', 'system'
    )
  )
);

CREATE INDEX admin_audit_events_occurred_id_idx
  ON public.admin_audit_events (occurred_at DESC, id DESC);
CREATE INDEX admin_audit_events_category_occurred_idx
  ON public.admin_audit_events (category, occurred_at DESC, id DESC);
CREATE INDEX admin_audit_events_module_occurred_idx
  ON public.admin_audit_events (module_code, occurred_at DESC, id DESC);
CREATE INDEX admin_audit_events_status_occurred_idx
  ON public.admin_audit_events (status, occurred_at DESC, id DESC);
CREATE INDEX admin_audit_events_actor_occurred_idx
  ON public.admin_audit_events (actor_profile_id, occurred_at DESC, id DESC);
CREATE UNIQUE INDEX admin_audit_events_started_outcome_idx
  ON public.admin_audit_events (started_event_id)
  WHERE started_event_id IS NOT NULL;
CREATE INDEX admin_audit_events_summary_search_idx
  ON public.admin_audit_events
  USING GIN (activity_search);

CREATE OR REPLACE FUNCTION public.admin_audit_events_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'admin audit events are append-only'
    USING ERRCODE = '55000';
END;
$$;

ALTER FUNCTION public.admin_audit_events_immutable() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_audit_events_immutable()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER admin_audit_events_immutable
  BEFORE UPDATE OR DELETE ON public.admin_audit_events
  FOR EACH ROW EXECUTE FUNCTION public.admin_audit_events_immutable();

CREATE OR REPLACE FUNCTION public.admin_mirror_access_change_to_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_role TEXT;
  v_module TEXT;
  v_action TEXT;
  v_category TEXT;
  v_target_type TEXT;
  v_target_id TEXT;
  v_summary TEXT;
  v_metadata JSONB;
  v_started_event_id UUID;
  v_request_started_event_id UUID;
BEGIN
  IF NEW.actor_profile_id IS NOT NULL THEN
    SELECT role_row.code
      INTO v_actor_role
      FROM public.user_roles AS assignment
      JOIN public.roles AS role_row ON role_row.id = assignment.role_id
     WHERE assignment.profile_id = NEW.actor_profile_id
       AND role_row.code IN ('admin', 'cook', 'delivery_partner')
     ORDER BY CASE role_row.code
       WHEN 'admin' THEN 1
       WHEN 'cook' THEN 2
       ELSE 3
     END
     LIMIT 1;
  END IF;

  IF NEW.change_type IN ('role_assigned', 'role_revoked') THEN
    v_module := 'user_management';
    v_category := 'user_management';
    v_target_type := 'profile';
    v_target_id := NEW.target_profile_id::TEXT;
    v_action := CASE NEW.change_type
      WHEN 'role_assigned' THEN 'user.role_assigned'
      ELSE 'user.role_revoked'
    END;
    v_summary := CASE NEW.change_type
      WHEN 'role_assigned' THEN 'Role assigned'
      ELSE 'Role revoked'
    END;
    v_metadata := jsonb_build_object('role_code', NEW.role_code);
  ELSE
    v_module := split_part(NEW.permission_code, '.', 1);
    v_category := CASE
      WHEN v_module = 'settings_security' THEN 'login_security'
      WHEN v_module = 'order_management' THEN 'order_activities'
      WHEN v_module = 'user_management' THEN 'user_management'
      ELSE 'other'
    END;
    v_target_type := 'role';
    v_target_id := NEW.role_code;
    v_action := CASE NEW.change_type
      WHEN 'permission_granted' THEN 'permission.granted'
      ELSE 'permission.revoked'
    END;
    v_summary := CASE NEW.change_type
      WHEN 'permission_granted' THEN 'Permission granted'
      ELSE 'Permission revoked'
    END;
    v_metadata := jsonb_build_object(
      'permission_code', NEW.permission_code,
      'role_code', NEW.role_code,
      'previous_granted', NEW.previous_granted,
      'new_granted', NEW.new_granted
    );
  END IF;

  v_request_started_event_id := NULLIF(
    current_setting('aahaa.audit_started_event_id', true),
    ''
  )::UUID;

  IF v_request_started_event_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
        FROM public.admin_audit_events AS started
       WHERE started.id = v_request_started_event_id
         AND started.status = 'started'
         AND started.actor_profile_id IS NOT DISTINCT FROM NEW.actor_profile_id
         AND started.action_code = CASE
           WHEN NEW.change_type = 'role_assigned' THEN 'user.role_assigned'
           WHEN NEW.change_type = 'role_revoked' THEN 'user.role_revoked'
           ELSE 'role.permissions_updated'
         END
         AND started.target_type IS NOT DISTINCT FROM v_target_type
         AND started.target_id IS NOT DISTINCT FROM v_target_id
    ) THEN
      RAISE EXCEPTION 'Audit correlation does not match the history change';
    END IF;

    IF NOT EXISTS (
      SELECT 1
        FROM public.admin_audit_events AS outcome
       WHERE outcome.started_event_id = v_request_started_event_id
    ) THEN
      v_started_event_id := v_request_started_event_id;
    END IF;
  END IF;

  INSERT INTO public.admin_audit_events (
    actor_profile_id,
    actor_role_code,
    action_code,
    activity_kind,
    category,
    module_code,
    target_type,
    target_id,
    status,
    started_event_id,
    summary,
    metadata,
    legacy_source_id
  )
  VALUES (
    NEW.actor_profile_id,
    v_actor_role,
    v_action,
    'update',
    v_category,
    v_module,
    v_target_type,
    v_target_id,
    'success',
    v_started_event_id,
    v_summary,
    v_metadata,
    NEW.id
  )
  ON CONFLICT (legacy_source_id) DO NOTHING;

  RETURN NEW;
END;
$$;

ALTER FUNCTION public.admin_mirror_access_change_to_audit() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_mirror_access_change_to_audit()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER admin_access_change_history_audit_mirror
  AFTER INSERT ON public.admin_access_change_history
  FOR EACH ROW EXECUTE FUNCTION public.admin_mirror_access_change_to_audit();

CREATE OR REPLACE FUNCTION public.admin_assign_supported_role(
  p_actor_profile_id UUID,
  p_target_profile_id UUID,
  p_role_code TEXT,
  p_audit_started_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_assigned BOOLEAN;
  v_audit_outcome_recorded BOOLEAN;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.admin_audit_events AS started
     WHERE started.id = p_audit_started_event_id
       AND started.status = 'started'
       AND started.actor_profile_id = p_actor_profile_id
       AND started.action_code = 'user.role_assigned'
       AND started.target_type = 'profile'
       AND started.target_id = p_target_profile_id::TEXT
       AND NOT EXISTS (
         SELECT 1
           FROM public.admin_audit_events AS outcome
          WHERE outcome.started_event_id = started.id
       )
  ) THEN
    RAISE EXCEPTION 'Audit correlation does not match the role assignment';
  END IF;

  PERFORM set_config(
    'aahaa.audit_started_event_id',
    p_audit_started_event_id::TEXT,
    true
  );
  v_assigned := public.admin_assign_supported_role(
    p_actor_profile_id,
    p_target_profile_id,
    p_role_code
  );
  SELECT EXISTS (
    SELECT 1
      FROM public.admin_audit_events AS outcome
     WHERE outcome.started_event_id = p_audit_started_event_id
       AND outcome.status = 'success'
  )
  INTO v_audit_outcome_recorded;

  RETURN jsonb_build_object(
    'assigned', v_assigned,
    'auditOutcomeRecorded', v_audit_outcome_recorded
  );
END;
$$;

ALTER FUNCTION public.admin_assign_supported_role(UUID, UUID, TEXT, UUID)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_assign_supported_role(UUID, UUID, TEXT, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_assign_supported_role(UUID, UUID, TEXT, UUID)
  TO service_role;

CREATE OR REPLACE FUNCTION public.admin_save_role_permissions(
  p_actor_profile_id UUID,
  p_role_code TEXT,
  p_permission_codes TEXT[],
  p_audit_started_event_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_changed_permissions INTEGER;
  v_audit_outcome_recorded BOOLEAN;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.admin_audit_events AS started
     WHERE started.id = p_audit_started_event_id
       AND started.status = 'started'
       AND started.actor_profile_id = p_actor_profile_id
       AND started.action_code = 'role.permissions_updated'
       AND started.target_type = 'role'
       AND started.target_id = p_role_code
       AND NOT EXISTS (
         SELECT 1
           FROM public.admin_audit_events AS outcome
          WHERE outcome.started_event_id = started.id
       )
  ) THEN
    RAISE EXCEPTION 'Audit correlation does not match the permission update';
  END IF;

  PERFORM set_config(
    'aahaa.audit_started_event_id',
    p_audit_started_event_id::TEXT,
    true
  );
  v_changed_permissions := public.admin_save_role_permissions(
    p_actor_profile_id,
    p_role_code,
    p_permission_codes
  );
  SELECT EXISTS (
    SELECT 1
      FROM public.admin_audit_events AS outcome
     WHERE outcome.started_event_id = p_audit_started_event_id
       AND outcome.status = 'success'
  )
  INTO v_audit_outcome_recorded;

  RETURN jsonb_build_object(
    'changedPermissions', v_changed_permissions,
    'auditOutcomeRecorded', v_audit_outcome_recorded
  );
END;
$$;

ALTER FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[], UUID)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[], UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[], UUID)
  TO service_role;

-- Existing rows are actual committed role/permission changes. This copies only
-- those rows, preserves their timestamps, and never synthesizes other activity.
INSERT INTO public.admin_audit_events (
  id,
  occurred_at,
  actor_profile_id,
  actor_role_code,
  action_code,
  activity_kind,
  category,
  module_code,
  target_type,
  target_id,
  status,
  summary,
  metadata,
  legacy_source_id
)
SELECT
  gen_random_uuid(),
  history.created_at,
  history.actor_profile_id,
  (
    SELECT role_row.code
      FROM public.user_roles AS assignment
      JOIN public.roles AS role_row ON role_row.id = assignment.role_id
     WHERE assignment.profile_id = history.actor_profile_id
       AND role_row.code IN ('admin', 'cook', 'delivery_partner')
     ORDER BY CASE role_row.code
       WHEN 'admin' THEN 1
       WHEN 'cook' THEN 2
       ELSE 3
     END
     LIMIT 1
  ),
  CASE history.change_type
    WHEN 'role_assigned' THEN 'user.role_assigned'
    WHEN 'role_revoked' THEN 'user.role_revoked'
    WHEN 'permission_granted' THEN 'permission.granted'
    ELSE 'permission.revoked'
  END,
  'update',
  CASE
    WHEN history.change_type IN ('role_assigned', 'role_revoked')
      THEN 'user_management'
    WHEN split_part(history.permission_code, '.', 1) = 'settings_security'
      THEN 'login_security'
    WHEN split_part(history.permission_code, '.', 1) = 'order_management'
      THEN 'order_activities'
    WHEN split_part(history.permission_code, '.', 1) = 'user_management'
      THEN 'user_management'
    ELSE 'other'
  END,
  CASE
    WHEN history.change_type IN ('role_assigned', 'role_revoked')
      THEN 'user_management'
    ELSE split_part(history.permission_code, '.', 1)
  END,
  CASE
    WHEN history.change_type IN ('role_assigned', 'role_revoked')
      THEN 'profile'
    ELSE 'role'
  END,
  CASE
    WHEN history.change_type IN ('role_assigned', 'role_revoked')
      THEN history.target_profile_id::TEXT
    ELSE history.role_code
  END,
  'success',
  CASE history.change_type
    WHEN 'role_assigned' THEN 'Role assigned'
    WHEN 'role_revoked' THEN 'Role revoked'
    WHEN 'permission_granted' THEN 'Permission granted'
    ELSE 'Permission revoked'
  END,
  CASE
    WHEN history.change_type IN ('role_assigned', 'role_revoked')
      THEN jsonb_build_object('role_code', history.role_code)
    ELSE jsonb_build_object(
      'permission_code', history.permission_code,
      'role_code', history.role_code,
      'previous_granted', history.previous_granted,
      'new_granted', history.new_granted
    )
  END,
  history.id
FROM public.admin_access_change_history AS history
ON CONFLICT (legacy_source_id) DO NOTHING;

ALTER TABLE public.admin_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_audit_events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.admin_audit_events TO service_role;

COMMENT ON TABLE public.admin_audit_events IS
  'Append-only unified audit events for Admin Console activities. Details are allowlisted and must not contain credentials or sensitive request data.';
COMMENT ON COLUMN public.admin_audit_events.legacy_source_id IS
  'Source admin_access_change_history row mirrored without altering the legacy record.';
COMMENT ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[], UUID) IS
  'Runs the existing permission-save transaction with an exact started-audit-event correlation and reports whether the history trigger wrote its outcome.';

CREATE VIEW public.admin_audit_events_read
WITH (security_invoker = true)
AS
SELECT
  event.id,
  event.actor_profile_id,
  profile.full_name AS admin_name,
  event.actor_role_code,
  event.action_code,
  event.activity_kind,
  event.category,
  event.module_code,
  event.target_type,
  event.target_id,
  event.status,
  event.summary,
  event.occurred_at,
  event.result_code,
  event.http_status
FROM public.admin_audit_events AS event
LEFT JOIN public.profiles AS profile
  ON profile.id = event.actor_profile_id
WHERE event.status <> 'started';

REVOKE ALL ON public.admin_audit_events_read
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.admin_audit_events_read TO service_role;

CREATE VIEW public.admin_audit_incomplete_actions
WITH (security_invoker = true)
AS
SELECT
  started.id,
  started.actor_profile_id,
  started.actor_role_code,
  started.action_code,
  started.module_code,
  started.target_type,
  started.target_id,
  started.occurred_at AS started_at,
  started.request_id
FROM public.admin_audit_events AS started
WHERE started.status = 'started'
  AND NOT EXISTS (
    SELECT 1
      FROM public.admin_audit_events AS outcome
     WHERE outcome.started_event_id = started.id
  );

REVOKE ALL ON public.admin_audit_incomplete_actions
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.admin_audit_incomplete_actions TO service_role;

COMMENT ON VIEW public.admin_audit_incomplete_actions IS
  'Operationally detects audit actions whose append-only started event has no linked outcome; ambiguous concurrent legacy-history correlations remain visible.';

COMMIT;
