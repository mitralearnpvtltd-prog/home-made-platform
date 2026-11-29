import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261170000000_admin_role_permission_save_lock.sql',
  ),
  'utf8',
).replace(/\r\n/g, '\n');
const auditMigration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261169000000_admin_audit_logs.sql',
  ),
  'utf8',
).replace(/\r\n/g, '\n');

describe('admin role permission save lock migration contract', () => {
  it('locks the target role before reading its current permissions', () => {
    const roleLock = migration.indexOf(
      'FROM public.roles\n   WHERE code = p_role_code\n   FOR UPDATE',
    );
    const currentPermissionsRead = migration.indexOf(
      'FROM public.admin_role_permissions\n  WHERE role_id = v_role_id',
    );

    expect(migration).toMatch(
      /CREATE OR REPLACE FUNCTION public\.admin_save_role_permissions\(\s*p_actor_profile_id UUID,\s*p_role_code TEXT,\s*p_permission_codes TEXT\[\]\s*\)/,
    );
    expect(roleLock).toBeGreaterThanOrEqual(0);
    expect(currentPermissionsRead).toBeGreaterThan(roleLock);
  });

  it('retains the authorization, protected-role, and Customer permission checks', () => {
    expect(migration).toContain("role_row.code = 'admin'");
    expect(migration).toContain(
      "p_role_code NOT IN ('cook', 'delivery_partner', 'customer')",
    );
    expect(migration).toContain("'customer_onboarding'");
    expect(migration).toContain("'customer_profile_management'");
    expect(migration).toContain("'customer_orders'");
    expect(migration).toContain('admin_access_change_history');
  });

  it('preserves the secured three-argument function and transaction boundary', () => {
    expect(migration).toContain('SECURITY DEFINER');
    expect(migration).toContain('SET search_path = pg_catalog, public');
    expect(migration).toContain(
      'ALTER FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])',
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[])',
    );
    expect(migration.trimStart()).toMatch(/^--[\s\S]*?BEGIN;/);
    expect(migration.trimEnd()).toMatch(/COMMIT;$/);
  });

  it('keeps the four-argument correlation RPC delegating to the locked function', () => {
    expect(auditMigration).toContain(
      'v_changed_permissions := public.admin_save_role_permissions(',
    );
    expect(auditMigration).toContain(
      "set_config(\n    'aahaa.audit_started_event_id'",
    );
    expect(auditMigration).toContain(
      'CREATE UNIQUE INDEX admin_audit_events_started_outcome_idx',
    );
  });
});
