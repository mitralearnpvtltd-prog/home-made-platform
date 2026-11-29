import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ADMIN_LEAF_PERMISSION_CODES,
  ADMIN_PERMISSION_CATALOG,
  CUSTOMER_LEAF_PERMISSION_CODES,
  CUSTOMER_PERMISSION_CATALOG,
  ROLE_PERMISSION_CATALOG,
  SUPPORTED_ADMIN_ROLE_CODES,
} from './admin-permissions.catalog';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261167000000_admin_users_roles_permissions.sql',
  ),
  'utf8',
);

describe('Admin Users permissions migration contract', () => {
  it('matches the 14 existing Admin modules and child codes', () => {
    expect(ADMIN_PERMISSION_CATALOG).toHaveLength(14);
    expect(ADMIN_LEAF_PERMISSION_CODES.size).toBe(
      ADMIN_PERMISSION_CATALOG.reduce(
        (count, module) => count + module.submodules.length,
        0,
      ),
    );
    for (const module of ADMIN_PERMISSION_CATALOG) {
      expect(migration).toContain(`('${module.code}', '${module.label}', NULL, true,`);
      for (const submodule of module.submodules) {
        expect(migration).toContain(
          `('${submodule.code}', '${submodule.label}', '${module.code}', false,`,
        );
      }
    }
  });

  it('keeps the original migration 670 free of Customer permission definitions', () => {
    expect(CUSTOMER_PERMISSION_CATALOG.map((module) => module.code)).toEqual([
      'customer_onboarding',
      'customer_profile_management',
      'customer_orders',
    ]);
    expect(CUSTOMER_PERMISSION_CATALOG.map((module) => module.label)).toEqual([
      'Customer Onboarding',
      'Customer Profile Management',
      'Customer Orders',
    ]);
    expect(
      CUSTOMER_PERMISSION_CATALOG.map((module) =>
        module.submodules.map((submodule) => submodule.label),
      ),
    ).toEqual([
      [
        'Register Account',
        'Verify Mobile / OTP',
        'Login / Logout',
        'Forgot / Reset Password',
        'Accept Terms & Conditions',
      ],
      [
        'View Own Profile',
        'Edit Own Profile',
        'Manage Delivery Addresses',
        'Change Password',
        'Manage Account',
      ],
      [
        'Browse Kitchens',
        'View Food Menu',
        'Place Orders',
        'View Own Orders',
        'Track Own Orders',
        'Cancel Own Orders',
        'View Order History',
        'Reorder',
        'View Own Payment Details',
        'View Own Reviews',
      ],
    ]);
    expect(ROLE_PERMISSION_CATALOG).toHaveLength(17);
    expect(CUSTOMER_LEAF_PERMISSION_CODES.size).toBe(20);
    expect(
      new Set([
        ...ROLE_PERMISSION_CATALOG.map((module) => module.code),
        ...Array.from(ADMIN_LEAF_PERMISSION_CODES),
        ...Array.from(CUSTOMER_LEAF_PERMISSION_CODES),
      ]).size,
    ).toBe(ROLE_PERMISSION_CATALOG.length + ADMIN_LEAF_PERMISSION_CODES.size + CUSTOMER_LEAF_PERMISSION_CODES.size);
    for (const module of CUSTOMER_PERMISSION_CATALOG) {
      expect(migration).not.toContain(`('${module.code}', '${module.label}'`);
      for (const submodule of module.submodules) {
        expect(migration).not.toContain(`('${submodule.code}', '${submodule.label}'`);
      }
    }
  });

  it('requires the existing role codes without creating roles or rewriting assignments', () => {
    for (const roleCode of SUPPORTED_ADMIN_ROLE_CODES) {
      expect(migration).toContain(`('${roleCode}')`);
    }
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.roles\b/i);
    expect(migration).not.toMatch(/UPDATE\s+public\.user_roles\b/i);
    const seed = migration.match(
      /INSERT INTO public\.admin_role_permissions \(role_id, permission_code\)[\s\S]*?;/,
    )?.[0];
    expect(seed).toBeDefined();
    expect(seed).toContain('WHERE permission.is_module = false');
    expect(seed).toContain("role_row.code = 'admin'");
    expect(seed).toContain("role_row.code = 'cook'");
    expect(seed).toContain("role_row.code = 'delivery_partner'");
    expect(seed).toMatch(
      /permission\.parent_code IN \(\s*'home_chef_management',\s*'food_menu_management'\s*\)/,
    );
    expect(seed).toMatch(
      /permission\.parent_code IN \(\s*'rider_management',\s*'delivery_location_tracking'\s*\)/,
    );
    expect(seed).not.toContain("role_row.code = 'customer'");
    expect(migration).toContain('Customer receives none.');
  });

  it('protects Admin permission grants and the last administrator and exposes only service RPCs', () => {
    expect(migration).toContain(
      "RAISE EXCEPTION 'The protected admin role permissions cannot be changed'",
    );
    expect(migration).toContain(
      "RAISE EXCEPTION 'The last protected administrator cannot be removed'",
    );
    expect(migration).toContain(
      "p_role_code NOT IN ('cook', 'delivery_partner', 'customer')",
    );
    expect(migration).toContain(
      "p_actor_profile_id = p_target_profile_id",
    );
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.admin_assign_supported_role',
    );
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.admin_save_role_permissions',
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.admin_assign_supported_role',
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.admin_save_role_permissions',
    );
    expect(migration.match(/SECURITY DEFINER/g)).toHaveLength(5);
    expect(migration.match(/SET search_path = pg_catalog, public/g)).toHaveLength(5);
  });
});
