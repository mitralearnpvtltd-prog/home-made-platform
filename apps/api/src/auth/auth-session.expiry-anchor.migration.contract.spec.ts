import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261207000000_aahaa_auth_sessions_anchor_existing_expiry.sql',
  ),
  'utf8',
);

describe('Existing auth-session expiry anchor migration contract', () => {
  it('uses the matching provider session creation time as issued_at', () => {
    expect(migration).toContain('SET issued_at = s.created_at');
    expect(migration).toContain('s.id = existing.session_id');
    expect(migration).toContain('s.user_id = existing.user_id');
  });

  it('caps expiry at the earliest existing, six-day, and provider expiry', () => {
    expect(migration).toMatch(
      /max_expires_at = LEAST\([\s\S]*existing\.max_expires_at[\s\S]*s\.created_at \+ interval '6 days'[\s\S]*COALESCE\(s\.not_after, s\.created_at \+ interval '6 days'\)/,
    );
  });

  it('revokes rows without valid provider metadata and clears their refresh hash', () => {
    expect(migration).toContain(
      'SET revoked_at = COALESCE(existing.revoked_at, now())',
    );
    expect(migration).toContain('refresh_token_hash = NULL');
    expect(migration).toContain('WHERE NOT EXISTS (');
    expect(migration).toContain('s.created_at IS NOT NULL');
    expect(migration).toContain('(s.not_after IS NULL OR s.not_after > s.created_at)');
  });

  it('fails with a clear error if the session registry table is missing', () => {
    expect(migration).toContain(
      "IF to_regclass('public.aahaa_auth_sessions') IS NULL THEN",
    );
    expect(migration).toContain(
      'Required table public.aahaa_auth_sessions is missing',
    );
  });

  it('explicitly revokes expired provider sessions and clears their refresh hashes', () => {
    const expiredUpdate = migration.split(
      'UPDATE public.aahaa_auth_sessions AS existing',
    )[1];
    expect(expiredUpdate).toContain('revoked_at = COALESCE(existing.revoked_at, now())');
    expect(expiredUpdate).toContain('refresh_token_hash = NULL');
    expect(expiredUpdate).toMatch(
      /AND LEAST\([\s\S]*\) <= now\(\)\s+AND LEAST\([\s\S]*\) > s\.created_at;/,
    );
  });

  it('only leaves unexpired provider sessions in the active re-anchor update', () => {
    const activeUpdate = migration.split(
      'UPDATE public.aahaa_auth_sessions AS existing',
    )[3];
    expect(activeUpdate).toContain('SET issued_at = s.created_at');
    expect(activeUpdate).toMatch(
      /AND LEAST\([\s\S]*\) > s\.created_at\s+AND LEAST\([\s\S]*\) > now\(\);/,
    );
  });

  it('is transaction-wrapped and only shortens or preserves existing expiries', () => {
    expect(migration.trimStart()).toMatch(/^--[\s\S]*BEGIN;/);
    expect(migration.trimEnd()).toMatch(/COMMIT;$/);
    expect(migration).not.toContain('GREATEST(');
    expect(migration).toMatch(/COALESCE\(\s*existing\.max_expires_at,/);
  });
});
