-- =============================================================================
-- Disposable PostgreSQL catalog / privilege harness — Phase 2 delivery GPS
-- File: apps/api/database/tests/delivery_tracking_concurrency.sql
--
-- PREREQUISITES (disposable DB only — do NOT run against production):
--   1. Apply prior Aahaa migrations + 20261143000000_delivery_tracking_foundation.sql
--   2. Connect as a role that can read pg_catalog privilege views
--
-- Concurrent C1–C4 and RLS isolation tests are driven by
-- delivery-tracking-concurrency.integration.spec.ts after disposable-DB
-- verification. This file verifies catalog invariants only.
-- =============================================================================

\set ON_ERROR_STOP on

DO $$
BEGIN
  IF to_regprocedure('public.dt_assign_delivery_partner(uuid,uuid,uuid,text)') IS NULL THEN
    RAISE EXCEPTION 'lifecycle RPCs missing — apply 20261143000000_delivery_tracking_foundation.sql first';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- FORCE RLS + intended policies on all four tables
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'delivery_partners',
    'order_delivery_assignments',
    'delivery_tracking_sessions',
    'delivery_location_latest'
  ];
  v_force boolean;
  v_rowsecurity boolean;
  v_pol_count INT;
BEGIN
  FOREACH t IN ARRAY tables LOOP
    SELECT c.relrowsecurity, c.relforcerowsecurity
    INTO v_rowsecurity, v_force
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = t;

    IF NOT COALESCE(v_rowsecurity, false) THEN
      RAISE EXCEPTION 'RLS not enabled on public.%', t;
    END IF;
    IF NOT COALESCE(v_force, false) THEN
      RAISE EXCEPTION 'FORCE RLS not enabled on public.%', t;
    END IF;

    SELECT count(*)::int INTO v_pol_count
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename = t AND cmd = 'SELECT';

    IF v_pol_count < 1 THEN
      RAISE EXCEPTION 'expected SELECT RLS policies on public.% (found %)', t, v_pol_count;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = t
        AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    ) THEN
      RAISE EXCEPTION 'unexpected write RLS policy on public.%', t;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'delivery_partners'
      AND policyname = 'delivery_partners_select_own'
  ) THEN
    RAISE EXCEPTION 'missing policy delivery_partners_select_own';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'delivery_partners'
      AND policyname = 'delivery_partners_select_for_own_order'
  ) THEN
    RAISE EXCEPTION 'missing policy delivery_partners_select_for_own_order';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'order_delivery_assignments'
      AND policyname = 'order_delivery_assignments_select_own_order'
  ) THEN
    RAISE EXCEPTION 'missing policy order_delivery_assignments_select_own_order';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'delivery_tracking_sessions'
      AND policyname = 'delivery_tracking_sessions_select_own_order'
  ) THEN
    RAISE EXCEPTION 'missing policy delivery_tracking_sessions_select_own_order';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'delivery_location_latest'
      AND policyname = 'delivery_location_latest_select_own_order'
  ) THEN
    RAISE EXCEPTION 'missing policy delivery_location_latest_select_own_order';
  END IF;

  RAISE NOTICE 'PASS: FORCE RLS and SELECT policies on tracking tables';
END $$;

-- ---------------------------------------------------------------------------
-- Table privileges: service_role / authenticated SELECT-only; anon none
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'delivery_partners',
    'order_delivery_assignments',
    'delivery_tracking_sessions',
    'delivery_location_latest'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    IF has_table_privilege('service_role', 'public.' || t, 'INSERT')
       OR has_table_privilege('service_role', 'public.' || t, 'UPDATE')
       OR has_table_privilege('service_role', 'public.' || t, 'DELETE') THEN
      RAISE EXCEPTION 'service_role must not have direct DML on public.%', t;
    END IF;
    IF NOT has_table_privilege('service_role', 'public.' || t, 'SELECT') THEN
      RAISE EXCEPTION 'service_role must have SELECT on public.%', t;
    END IF;

    IF has_table_privilege('authenticated', 'public.' || t, 'INSERT')
       OR has_table_privilege('authenticated', 'public.' || t, 'UPDATE')
       OR has_table_privilege('authenticated', 'public.' || t, 'DELETE') THEN
      RAISE EXCEPTION 'authenticated must not have direct DML on public.%', t;
    END IF;
    IF NOT has_table_privilege('authenticated', 'public.' || t, 'SELECT') THEN
      RAISE EXCEPTION 'authenticated must have SELECT on public.%', t;
    END IF;

    IF has_table_privilege('anon', 'public.' || t, 'SELECT')
       OR has_table_privilege('anon', 'public.' || t, 'INSERT')
       OR has_table_privilege('anon', 'public.' || t, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || t, 'DELETE') THEN
      RAISE EXCEPTION 'anon must have no table access on public.%', t;
    END IF;
  END LOOP;

  RAISE NOTICE 'PASS: table privilege surface';
END $$;

-- ---------------------------------------------------------------------------
-- Lifecycle RPC ownership, search_path, EXECUTE grants
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
  v_owner TEXT;
  v_cfg TEXT;
  v_exec_service boolean;
  v_exec_anon boolean;
  v_exec_auth boolean;
  v_exec_public boolean;
  mutation_sigs TEXT[] := ARRAY[
    'public.dt_upsert_delivery_partner(uuid,text,uuid)',
    'public.dt_set_delivery_partner_status(uuid,text)',
    'public.dt_assign_delivery_partner(uuid,uuid,uuid,text)',
    'public.dt_complete_delivery_assignment(uuid)',
    'public.dt_open_tracking_session(uuid)',
    'public.dt_activate_tracking_session(uuid)',
    'public.dt_close_tracking_session(uuid,text)',
    'public.dt_upsert_delivery_location(uuid,numeric,numeric,timestamptz,numeric,numeric)',
    'public.dt_purge_order_tracking(uuid)'
  ];
  internal_sigs TEXT[] := ARRAY[
    'public.dt_internal_begin_privileged()',
    'public.dt_internal_cancel_open_sessions(uuid)',
    'public.dt_internal_lock_order(uuid)',
    'public.dt_orders_bd_purge_tracking()'
  ];
  read_sigs TEXT[] := ARRAY[
    'public.dt_is_order_owner(uuid)',
    'public.dt_is_delivery_partner_profile(uuid)',
    'public.dt_customer_can_view_partner(uuid)'
  ];
  sig TEXT;
BEGIN
  FOREACH sig IN ARRAY mutation_sigs LOOP
    IF to_regprocedure(sig) IS NULL THEN
      RAISE EXCEPTION 'missing mutation RPC %', sig;
    END IF;

    SELECT pg_get_userbyid(p.proowner),
           coalesce(
             (SELECT option_value
              FROM pg_options_to_table(p.proconfig)
              WHERE option_name = 'search_path'
              LIMIT 1),
             '<unset>'
           )
    INTO v_owner, v_cfg
    FROM pg_proc AS p
    WHERE p.oid = to_regprocedure(sig);

    IF v_owner IS DISTINCT FROM 'postgres' THEN
      RAISE EXCEPTION '% owner is % (expected postgres)', sig, v_owner;
    END IF;
    -- Fixed empty search_path: accept '', '""', or unset only if prosecdef still set below.
    IF v_cfg IS DISTINCT FROM '<unset>'
       AND replace(replace(v_cfg, '"', ''), ' ', '') IS DISTINCT FROM '' THEN
      RAISE EXCEPTION '% search_path is % (expected empty)', sig, v_cfg;
    END IF;
    IF v_cfg = '<unset>' THEN
      RAISE EXCEPTION '% missing fixed search_path setting', sig;
    END IF;

    v_exec_service := has_function_privilege('service_role', sig, 'EXECUTE');
    v_exec_anon := has_function_privilege('anon', sig, 'EXECUTE');
    v_exec_auth := has_function_privilege('authenticated', sig, 'EXECUTE');
    v_exec_public := has_function_privilege('public', sig, 'EXECUTE');

    IF NOT COALESCE(v_exec_service, false) THEN
      RAISE EXCEPTION 'service_role must EXECUTE %', sig;
    END IF;
    IF COALESCE(v_exec_anon, false) OR COALESCE(v_exec_auth, false) OR COALESCE(v_exec_public, false) THEN
      RAISE EXCEPTION 'PUBLIC/anon/authenticated must not EXECUTE %', sig;
    END IF;
  END LOOP;

  FOREACH sig IN ARRAY internal_sigs LOOP
    IF to_regprocedure(sig) IS NULL THEN
      RAISE EXCEPTION 'missing internal function %', sig;
    END IF;
    SELECT pg_get_userbyid(p.proowner) INTO v_owner
    FROM pg_proc AS p WHERE p.oid = to_regprocedure(sig);
    IF v_owner IS DISTINCT FROM 'postgres' THEN
      RAISE EXCEPTION '% owner is % (expected postgres)', sig, v_owner;
    END IF;
    IF COALESCE(has_function_privilege('anon', sig, 'EXECUTE'), false)
       OR COALESCE(has_function_privilege('authenticated', sig, 'EXECUTE'), false)
       OR COALESCE(has_function_privilege('public', sig, 'EXECUTE'), false) THEN
      RAISE EXCEPTION 'PUBLIC/anon/authenticated must not EXECUTE internal %', sig;
    END IF;
  END LOOP;

  FOREACH sig IN ARRAY read_sigs LOOP
    IF to_regprocedure(sig) IS NULL THEN
      RAISE EXCEPTION 'missing read helper %', sig;
    END IF;
    SELECT pg_get_userbyid(p.proowner) INTO v_owner
    FROM pg_proc AS p WHERE p.oid = to_regprocedure(sig);
    IF v_owner IS DISTINCT FROM 'postgres' THEN
      RAISE EXCEPTION '% owner is % (expected postgres)', sig, v_owner;
    END IF;
    IF NOT COALESCE(has_function_privilege('authenticated', sig, 'EXECUTE'), false) THEN
      RAISE EXCEPTION 'authenticated must EXECUTE read helper %', sig;
    END IF;
    IF NOT COALESCE(has_function_privilege('service_role', sig, 'EXECUTE'), false) THEN
      RAISE EXCEPTION 'service_role must EXECUTE read helper %', sig;
    END IF;
    IF COALESCE(has_function_privilege('anon', sig, 'EXECUTE'), false)
       OR COALESCE(has_function_privilege('public', sig, 'EXECUTE'), false) THEN
      RAISE EXCEPTION 'PUBLIC/anon must not EXECUTE read helper %', sig;
    END IF;
  END LOOP;

  -- SECURITY DEFINER flag on mutation + helpers
  FOR r IN
    SELECT p.oid::regprocedure AS sig, p.prosecdef
    FROM pg_proc AS p
    WHERE p.oid = ANY (ARRAY[
      to_regprocedure('public.dt_assign_delivery_partner(uuid,uuid,uuid,text)'),
      to_regprocedure('public.dt_upsert_delivery_location(uuid,numeric,numeric,timestamptz,numeric,numeric)'),
      to_regprocedure('public.dt_is_order_owner(uuid)'),
      to_regprocedure('public.dt_purge_order_tracking(uuid)'),
      to_regprocedure('public.dt_internal_begin_privileged()')
    ])
  LOOP
    IF NOT r.prosecdef THEN
      RAISE EXCEPTION '% must be SECURITY DEFINER', r.sig;
    END IF;
  END LOOP;

  -- Order FKs must be RESTRICT (no CASCADE inversion)
  IF EXISTS (
    SELECT 1
    FROM pg_constraint AS c
    JOIN pg_class AS rel ON rel.oid = c.conrelid
    JOIN pg_namespace AS n ON n.oid = rel.relnamespace
    JOIN pg_class AS ref ON ref.oid = c.confrelid
    WHERE n.nspname = 'public'
      AND rel.relname IN (
        'order_delivery_assignments',
        'delivery_tracking_sessions',
        'delivery_location_latest'
      )
      AND ref.relname = 'orders'
      AND c.contype = 'f'
      AND c.confdeltype = 'c' -- CASCADE
  ) THEN
    RAISE EXCEPTION 'tracking FKs to orders must not use ON DELETE CASCADE';
  END IF;

  IF to_regclass('public.orders') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_trigger
       WHERE tgname = 'dt_orders_bd_purge_tracking'
         AND tgrelid = 'public.orders'::regclass
         AND NOT tgisinternal
     ) THEN
    RAISE EXCEPTION 'missing BEFORE DELETE trigger dt_orders_bd_purge_tracking on orders';
  END IF;

  RAISE NOTICE 'PASS: RPC ownership, search_path, EXECUTE grants, order RESTRICT + purge trigger';
END $$;
