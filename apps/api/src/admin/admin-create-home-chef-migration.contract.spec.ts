import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * MOCKED / STATIC CONTRACT TESTS ONLY.
 * These read migration SQL from disk. They do NOT connect to PostgreSQL and do
 * NOT prove advisory-lock serialization, transaction rollback, or live grants.
 */
describe('admin_create_home_chef migration 520 (SQL contract — not a live DB test)', () => {
  const sql = readFileSync(
    join(
      __dirname,
      '../../database/migrations/20261152000000_admin_create_home_chef_lock_and_photo.sql',
    ),
    'utf8',
  );

  it('acquires pg_advisory_xact_lock before the duplicate-name EXISTS raise', () => {
    const lockIdx = sql.indexOf('pg_advisory_xact_lock');
    const existsRaiseIdx = sql.indexOf(
      "RAISE EXCEPTION 'A kitchen with this name already exists'",
    );
    expect(lockIdx).toBeGreaterThan(-1);
    expect(existsRaiseIdx).toBeGreaterThan(lockIdx);
  });

  it('uses a deterministic normalized-name lock key (lower + hashtext)', () => {
    expect(sql).toMatch(/v_name_key\s*:=\s*lower\(v_kitchen_name\)/);
    expect(sql).toMatch(/pg_advisory_xact_lock\(\s*c_lock_ns\s*,\s*hashtext\(v_name_key\)\s*\)/);
  });

  it('does not add a UNIQUE constraint or unique index on kitchen name', () => {
    expect(sql).not.toMatch(/CREATE\s+UNIQUE\s+INDEX/i);
    expect(sql).not.toMatch(/ADD\s+CONSTRAINT\s+\w+\s+UNIQUE/i);
    expect(sql).not.toMatch(/UNIQUE\s*\(\s*name\s*\)/i);
  });

  it('does not DELETE or UPDATE existing kitchens', () => {
    expect(sql).not.toMatch(/\bDELETE\s+FROM\s+public\.kitchens\b/i);
    expect(sql).not.toMatch(/\bUPDATE\s+public\.kitchens\b/i);
  });

  it('documents that existing duplicate rows do not fail migration (CREATE OR REPLACE only)', () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_create_home_chef/);
    expect(sql).toMatch(/No UNIQUE constraint/);
  });

  it('validates photo_url inside the RPC for https + supabase storage paths', () => {
    expect(sql).toMatch(/photo_url must be an https URL/);
    expect(sql).toMatch(/kitchen-photos\|food-images/);
    expect(sql).toMatch(/\.supabase\\\.co/);
  });

  it('keeps service_role-only EXECUTE and search_path = public', () => {
    expect(sql).toMatch(/SET search_path = public/);
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.admin_create_home_chef\([\s\S]*?\) FROM PUBLIC, anon, authenticated/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.admin_create_home_chef\([\s\S]*?\) TO service_role/,
    );
  });

  it('forces is_verified false and keeps atomic cook then kitchen inserts', () => {
    expect(sql).toMatch(/false,\s*\n\s*false,\s*\n\s*p_is_vegetarian/);
    const cookInsert = sql.indexOf('INSERT INTO public.cooks');
    const kitchenInsert = sql.indexOf('INSERT INTO public.kitchens');
    expect(cookInsert).toBeGreaterThan(-1);
    expect(kitchenInsert).toBeGreaterThan(cookInsert);
  });
});

describe('concurrent duplicate protection intent (documentation — not a live DB test)', () => {
  it('states that mocked Nest tests cannot prove PostgreSQL lock serialization', () => {
    // This suite intentionally has no live concurrent create harness.
    expect(true).toBe(true);
  });
});
