import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CUSTOMER_PERMISSION_CATALOG } from './admin-permissions.catalog';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261168000000_customer_role_permissions.sql',
  ),
  'utf8',
);

const permissionRpc = migration.match(
  /CREATE OR REPLACE FUNCTION public\.admin_save_role_permissions\([\s\S]*?^\$\$;/m,
)?.[0];
const migrationStatements = permissionRpc
  ? migration.replace(permissionRpc, '')
  : migration;
const catalogSeed = migration.match(
  /INSERT INTO public\.admin_permission_catalog[\s\S]*?;\s*INSERT INTO public\.admin_permission_catalog[\s\S]*?;/,
)?.[0];

describe('Customer permission migration contract', () => {
  it('inserts exactly the three Customer modules and their 20 source-catalogue submodules', () => {
    expect(permissionRpc).toBeDefined();
    expect(catalogSeed).toBeDefined();
    expect(CUSTOMER_PERMISSION_CATALOG).toHaveLength(3);

    const expectedCodes: string[] = [];
    CUSTOMER_PERMISSION_CATALOG.forEach((module, moduleIndex) => {
      expectedCodes.push(module.code);
      expect(catalogSeed).toContain(
        `('${module.code}', '${module.label}', NULL, true, ${moduleIndex + 15})`,
      );

      module.submodules.forEach((submodule, submoduleIndex) => {
        expectedCodes.push(submodule.code);
        expect(catalogSeed).toContain(
          `('${submodule.code}', '${submodule.label}', '${module.code}', false, ${submoduleIndex + 1})`,
        );
      });
    });

    expect(expectedCodes).toHaveLength(23);
    expect(catalogSeed?.match(/^\s*\('customer_[^']+'/gm)).toHaveLength(23);
  });

  it('requires migration 670 and existing roles, and refuses duplicate catalogue rows', () => {
    expect(migration).toContain(
      'Apply only after 20261167000000_admin_users_roles_permissions',
    );
    expect(migration).toContain('public.admin_permission_catalog');
    expect(migration).toContain("('admin')");
    expect(migration).toContain("('cook')");
    expect(migration).toContain("('delivery_partner')");
    expect(migration).toContain("('customer')");
    expect(migration).toContain('Customer permission catalogue entries already exist');
    expect(migration).toContain('BEGIN;');
    expect(migration).toContain('COMMIT;');

    for (const module of CUSTOMER_PERMISSION_CATALOG) {
      expect(migration).toContain(`'${module.code}'`);
      for (const submodule of module.submodules) {
        expect(migration).toContain(`'${submodule.code}'`);
      }
    }
  });

  it('preserves role assignments and existing grants while seeding only the seven baseline Customer permissions', () => {
    expect(migrationStatements).not.toMatch(
      /\bINSERT\s+INTO\s+public\.(?:roles|user_roles|profiles|admin_access_change_history)\b/i,
    );
    expect(migrationStatements).not.toMatch(
      /\bUPDATE\s+public\.(?:roles|user_roles|admin_role_permissions|profiles|admin_access_change_history|admin_permission_catalog)\b/i,
    );
    expect(migrationStatements).not.toMatch(
      /\bDELETE\s+FROM\s+public\.(?:roles|user_roles|admin_role_permissions|profiles|admin_access_change_history|admin_permission_catalog)\b/i,
    );
    expect(migrationStatements).toMatch(
      /\bINSERT\s+INTO\s+public\.admin_permission_catalog\b/i,
    );
    const baselineGrantCodes = [
      'customer_profile_management.view_own_profile',
      'customer_profile_management.edit_own_profile',
      'customer_orders.place_orders',
      'customer_orders.view_own_orders',
      'customer_orders.track_own_orders',
      'customer_orders.cancel_own_orders',
      'customer_orders.view_own_payment_details',
    ];
    const baselineGrantSeed = migrationStatements.match(
      /INSERT INTO public\.admin_role_permissions[\s\S]*?ON CONFLICT \(role_id, permission_code\) DO NOTHING;/i,
    )?.[0];
    expect(baselineGrantSeed).toBeDefined();
    expect(baselineGrantSeed).toContain("customer_role.code = 'customer'");
    expect(baselineGrantSeed).toContain('ON CONFLICT (role_id, permission_code) DO NOTHING');
    expect(
      baselineGrantSeed
        ?.match(/'customer_[^']+'/g)
        ?.map((code) => code.slice(1, -1)),
    ).toEqual(baselineGrantCodes);
    expect(baselineGrantSeed).not.toContain('customer_onboarding.');
    expect(baselineGrantSeed).not.toContain('customer_profile_management.manage_delivery_addresses');
    expect(baselineGrantSeed).not.toContain('customer_profile_management.manage_account');
    expect(baselineGrantSeed).not.toContain('customer_orders.reorder');
  });

  it('restricts Customer permissions in the audited service-only RPC', () => {
    expect(permissionRpc).toContain('SECURITY DEFINER');
    expect(permissionRpc).toContain('SET search_path = pg_catalog, public');
    expect(permissionRpc).toContain("role_row.code = 'admin'");
    expect(permissionRpc).toContain(
      "p_role_code NOT IN ('cook', 'delivery_partner', 'customer')",
    );
    expect(permissionRpc).toContain("IF p_role_code = 'customer' THEN");
    expect(permissionRpc).toContain("catalogue.parent_code NOT IN (");
    expect(permissionRpc).toMatch(
      /parent_code NOT IN \(\s*'customer_onboarding',\s*'customer_profile_management',\s*'customer_orders'\s*\)/,
    );
    expect(permissionRpc).toContain('Customer permissions may only be assigned to the Customer role');
    expect(permissionRpc).toContain('Unknown or non-assignable permission code');
    expect(permissionRpc).toContain('public.admin_access_change_history');
    expect(migration).toContain('ALTER FUNCTION public.admin_save_role_permissions');
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.admin_save_role_permissions',
    );
    expect(migration).toContain(
      'FROM PUBLIC, anon, authenticated',
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.admin_save_role_permissions',
    );
    expect(migration).toContain('TO service_role');
  });
});
