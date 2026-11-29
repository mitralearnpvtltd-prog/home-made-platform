import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261173000000_customer_terms_acceptances.sql',
  ),
  'utf8',
);

describe('Customer terms acceptance migration contract', () => {
  it('creates an additive acceptance table linked to profiles', () => {
    expect(migration).toContain(
      'CREATE TABLE public.customer_terms_acceptances',
    );
    expect(migration).toContain(
      'REFERENCES public.profiles (id) ON DELETE SET NULL',
    );
    expect(migration).toContain('terms_version TEXT NOT NULL');
    expect(migration).toContain('accepted_at TIMESTAMPTZ NOT NULL');
  });

  it('keeps acceptance records append-only and inaccessible to client roles', () => {
    expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    expect(migration).toContain(
      'FROM PUBLIC, anon, authenticated, service_role',
    );
    expect(migration).toContain(
      'GRANT INSERT ON TABLE public.customer_terms_acceptances TO service_role',
    );
    expect(migration).not.toMatch(/\b(?:UPDATE|DELETE)\s+ON\s+TABLE\b/i);
    expect(migration).not.toMatch(/\b(?:DROP|TRUNCATE)\b/i);
    expect(migration).not.toMatch(
      /\b(?:INSERT|UPDATE|DELETE)\s+INTO\s+public\.(?:roles|user_roles|admin_role_permissions)\b/i,
    );
  });
});
