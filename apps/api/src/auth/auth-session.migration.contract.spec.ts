import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261206000000_aahaa_auth_sessions_six_day_lifetime.sql',
  ),
  'utf8',
);

describe('Six-day auth session migration contract', () => {
  it('backfills each existing Aahaa profile session from its provider creation time', () => {
    expect(migration).toContain('FROM auth.sessions AS s');
    expect(migration).toContain('JOIN public.profiles AS p ON p.id = s.user_id');
    expect(migration).toContain('s.created_at + interval \'6 days\'');
    expect(migration).toContain('COALESCE(s.not_after');
    expect(migration).toContain("s.created_at > now() - interval '6 days'");
    expect(migration).toContain('s.not_after > now()');
    expect(migration).toContain('ON CONFLICT (session_id) DO NOTHING');
  });

  it('re-anchors every valid registry row to the provider creation time', () => {
    expect(migration).toContain('s.id = existing.session_id');
    expect(migration).toContain('s.user_id = existing.user_id');
    expect(migration).toMatch(
      /SET issued_at = s\.created_at,\s+max_expires_at = LEAST\([\s\S]*existing\.max_expires_at[\s\S]*s\.created_at \+ interval '6 days'[\s\S]*COALESCE\(s\.not_after/,
    );
  });

  it('revokes rows that cannot be anchored to valid provider metadata', () => {
    expect(migration).toContain(
      'SET revoked_at = COALESCE(existing.revoked_at, now())',
    );
    expect(migration).toContain('refresh_token_hash = NULL');
    expect(migration).toContain('WHERE NOT EXISTS (');
  });

  it('limits legacy session lookup to the API service role', () => {
    expect(migration).toContain('SECURITY DEFINER');
    expect(migration).toContain('SET search_path = \'\'');
    expect(migration).toContain(
      'FROM PUBLIC, anon, authenticated',
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.aahaa_auth_session_details(uuid, uuid)',
    );
  });
});
