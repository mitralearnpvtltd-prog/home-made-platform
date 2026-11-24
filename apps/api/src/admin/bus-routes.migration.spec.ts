import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('bus routes and trips migration contract (static)', () => {
  const migration = readFileSync(
    resolve(
      __dirname,
      '../../database/migrations/20261146000000_bus_routes_and_trips.sql',
    ),
    'utf8',
  );

  it('creates bus_routes and trips without intermediate stops', () => {
    expect(migration).toContain('CREATE TABLE public.bus_routes');
    expect(migration).toContain('CREATE TABLE public.trips');
    expect(migration).not.toMatch(/CREATE TABLE public\.route_stops/i);
    expect(migration).toContain('No intermediate stops');
    expect(migration).toContain('ON DELETE RESTRICT');
  });

  it('enforces from_locality / to_destination and distinct endpoints', () => {
    expect(migration).toContain("from_locality");
    expect(migration).toContain("to_destination");
    expect(migration).toContain('bus_routes_origin_destination_distinct');
    expect(migration).toContain('bus_routes_enforce_location_types');
  });

  it('normalizes bus numbers and allows reuse (no unique on bus_number)', () => {
    expect(migration).toContain("regexp_replace(NEW.bus_number");
    expect(migration).not.toMatch(
      /UNIQUE\s*\(\s*bus_number\s*\)|bus_number[^\n]*UNIQUE/i,
    );
  });

  it('enables RLS and grants service_role without anon/authenticated writes', () => {
    expect(migration).toContain(
      'GRANT SELECT ON TABLE public.locations TO service_role',
    );
    expect(migration).toContain(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bus_routes TO service_role',
    );
    expect(migration).toContain(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trips TO service_role',
    );
    expect(migration).toContain(
      'REVOKE ALL ON TABLE public.bus_routes FROM PUBLIC, anon, authenticated',
    );
    expect(migration).not.toMatch(
      /GRANT\s+(INSERT|UPDATE|DELETE).*bus_routes.*TO\s+(anon|authenticated)/i,
    );
  });

  it('does not seed demo routes or alter orders/pickup_stops', () => {
    expect(migration).not.toMatch(
      /INSERT INTO public\.bus_routes/i,
    );
    expect(migration).not.toMatch(/ALTER TABLE public\.orders/i);
    expect(migration).not.toMatch(/cook_pickup_stops|pickup_stops/i);
  });
});
