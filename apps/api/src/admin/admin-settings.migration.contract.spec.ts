import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261172000000_admin_settings.sql',
  ),
  'utf8',
);

describe('Admin Settings migration contract', () => {
  it('creates separate, safely-defaulted settings tables without touching customer preferences', () => {
    expect(migration).toContain('CREATE TABLE public.admin_business_settings');
    expect(migration).toContain(
      'CREATE TABLE public.admin_notification_preferences',
    );
    expect(migration).toContain(
      'CREATE TABLE public.admin_delivery_preferences',
    );
    expect(migration).toContain('DEFAULT FALSE');
    expect(migration).not.toContain('public.notification_preferences');
    expect(migration).not.toContain('public.notifications');
  });

  it('keeps new settings inaccessible to client roles and does not change role grants', () => {
    expect(migration).toMatch(
      /REVOKE ALL PRIVILEGES ON TABLE[\s\S]*FROM PUBLIC, anon, authenticated;/,
    );
    expect(migration).toContain('TO service_role');
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.roles\b/i);
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.admin_role_permissions\b/i);
    expect(migration).not.toMatch(/UPDATE\s+public\.user_roles\b/i);
    expect(migration).not.toMatch(/DROP\s+TABLE/i);
  });
});
