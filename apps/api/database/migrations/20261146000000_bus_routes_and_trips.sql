-- =============================================================================
-- Aahaa — bus routes and trips (admin Bus / Route Management foundation)
-- Migration: 20261146000000_bus_routes_and_trips
-- Target: Supabase PostgreSQL
--
-- Phase A:
--   - public.bus_routes (one origin + one destination, active/inactive)
--   - public.trips (scheduled/active/cancelled/completed), FK to bus_routes
--   - No intermediate stops; no order/checkout changes
--   - RLS enabled; service_role CRUD on both tables
--   - service_role SELECT on public.locations for admin joins
--   - No anon/authenticated writes; no seed/demo routes
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- locations: Nest admin joins need SELECT (was denied for service_role)
-- -----------------------------------------------------------------------------
GRANT SELECT ON TABLE public.locations TO service_role;

-- -----------------------------------------------------------------------------
-- bus_routes
-- -----------------------------------------------------------------------------
CREATE TABLE public.bus_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  from_location_id UUID NOT NULL REFERENCES public.locations (id) ON DELETE RESTRICT,
  to_location_id UUID NOT NULL REFERENCES public.locations (id) ON DELETE RESTRICT,
  bus_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bus_routes_name_nonempty CHECK (char_length(trim(name)) > 0),
  CONSTRAINT bus_routes_bus_number_nonempty CHECK (char_length(trim(bus_number)) > 0),
  CONSTRAINT bus_routes_status_valid CHECK (status IN ('active', 'inactive')),
  CONSTRAINT bus_routes_origin_destination_distinct CHECK (from_location_id <> to_location_id)
);

CREATE INDEX bus_routes_status_idx ON public.bus_routes (status);
CREATE INDEX bus_routes_bus_number_idx ON public.bus_routes (bus_number);
CREATE INDEX bus_routes_name_idx ON public.bus_routes (name);
CREATE INDEX bus_routes_from_location_id_idx ON public.bus_routes (from_location_id);
CREATE INDEX bus_routes_to_location_id_idx ON public.bus_routes (to_location_id);
CREATE INDEX bus_routes_created_at_idx ON public.bus_routes (created_at DESC);

CREATE TRIGGER bus_routes_set_updated_at
  BEFORE UPDATE ON public.bus_routes
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.bus_routes IS
  'Admin-managed bus routes: one from_locality origin and one to_destination. Bus numbers may be reused across routes. No intermediate stops.';

COMMENT ON COLUMN public.bus_routes.bus_number IS
  'Normalized registration-style bus number (e.g. KA 01 AB 1234). Not unique — reuse across routes is allowed.';

-- Enforce location types for origin / destination.
CREATE OR REPLACE FUNCTION public.bus_routes_enforce_location_types()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_from_type TEXT;
  v_to_type TEXT;
BEGIN
  SELECT l.location_type INTO v_from_type
  FROM public.locations AS l
  WHERE l.id = NEW.from_location_id;

  IF v_from_type IS NULL THEN
    RAISE EXCEPTION 'from_location_id does not reference an existing location'
      USING ERRCODE = '23503';
  END IF;

  IF v_from_type IS DISTINCT FROM 'from_locality' THEN
    RAISE EXCEPTION 'from_location_id must reference a from_locality location'
      USING ERRCODE = '23514';
  END IF;

  SELECT l.location_type INTO v_to_type
  FROM public.locations AS l
  WHERE l.id = NEW.to_location_id;

  IF v_to_type IS NULL THEN
    RAISE EXCEPTION 'to_location_id does not reference an existing location'
      USING ERRCODE = '23503';
  END IF;

  IF v_to_type IS DISTINCT FROM 'to_destination' THEN
    RAISE EXCEPTION 'to_location_id must reference a to_destination location'
      USING ERRCODE = '23514';
  END IF;

  NEW.name := btrim(NEW.name);
  NEW.bus_number := btrim(regexp_replace(NEW.bus_number, '\s+', ' ', 'g'));

  RETURN NEW;
END;
$$;

CREATE TRIGGER bus_routes_enforce_location_types
  BEFORE INSERT OR UPDATE OF from_location_id, to_location_id, name, bus_number
  ON public.bus_routes
  FOR EACH ROW
  EXECUTE FUNCTION public.bus_routes_enforce_location_types();

ALTER TABLE public.bus_routes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.bus_routes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bus_routes TO service_role;

-- -----------------------------------------------------------------------------
-- trips (separate from routes; completed/cancelled live here)
-- -----------------------------------------------------------------------------
CREATE TABLE public.trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_route_id UUID NOT NULL REFERENCES public.bus_routes (id) ON DELETE RESTRICT,
  service_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT trips_status_valid CHECK (
    status IN ('scheduled', 'active', 'cancelled', 'completed')
  )
);

CREATE INDEX trips_bus_route_id_idx ON public.trips (bus_route_id);
CREATE INDEX trips_status_idx ON public.trips (status);
CREATE INDEX trips_service_date_idx ON public.trips (service_date DESC);
CREATE INDEX trips_route_service_date_idx ON public.trips (bus_route_id, service_date);

CREATE TRIGGER trips_set_updated_at
  BEFORE UPDATE ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.trips IS
  'Service-day trips for a bus route. Status completed/cancelled apply to trips, not routes.';

ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.trips FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trips TO service_role;

COMMIT;
