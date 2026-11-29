import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const page = readFileSync(resolve(__dirname, "AdminUsersRolesPage.tsx"), "utf8");
const app = readFileSync(resolve(__dirname, "AdminApp.tsx"), "utf8");
const permissionHelpers = readFileSync(
  resolve(__dirname, "adminUsersRoles.ts"),
  "utf8",
);
const styles = readFileSync(
  resolve(__dirname, "../styles/admin.css"),
  "utf8",
);

describe("Admin Users Roles & Permissions page contracts", () => {
  it("upgrades the existing route and provides account creation fields", () => {
    expect(app).toContain("if (path === PATHS.adminUsersRoles) return <AdminUsersRolesPage />");
    for (const label of [
      "Email",
      "Mobile Number",
      "Password",
      "Confirm Password",
      "Assign Role",
      "Create User",
    ]) {
      expect(page).toContain(label);
    }
    expect(page).toContain("createAdminUser({");
    expect(page).toContain("form.password !== form.confirmPassword");
    expect(page).not.toContain('value="admin"');
  });

  it("uses only the three non-Admin roles for cards and assignment choices", () => {
    expect(page).toContain(
      "getAssignableRolePermissions(permissions.roles).map(",
    );
    expect(page).toContain("ASSIGNABLE_ADMIN_ROLES.map((role) => (");
    expect(permissionHelpers).toContain('label: "Home Chef"');
    expect(permissionHelpers).toContain('label: "Rider"');
    expect(permissionHelpers).toContain('label: "Customer"');
    expect(permissionHelpers).toContain('code: "cook"');
    expect(permissionHelpers).toContain('code: "delivery_partner"');
    expect(permissionHelpers).toContain('code: "customer"');
    expect(permissionHelpers).toContain("getAssignableRolePermissions");
  });

  it("renders checked parent and child module controls for displayed roles", () => {
    expect(page).toContain(
      "getRolePermissionModules(role.code, permissions.modules)",
    );
    expect(page).toMatch(
      /permissionGroupState\(\s*selectedCodes,\s*visiblePermissionCodes,/,
    );
    expect(page).toContain("permissionGroupState(selectedCodes, codes)");
    expect(page).toContain("visiblePermissionCodes,");
    expect(page).toContain("togglePermissionGroup(");
    expect(page).toContain("const nextCodes = togglePermission(");
    expect(page).toContain("submodule.code");
    expect(page).toContain("visiblePermissionCodes.length === 0");
    expect(page).toContain("saveAdminRolePermissions(");
    expect(page).toContain("listAdminPermissionHistory");
  });

  it("gates Customer editing on catalogue availability without a migration banner", () => {
    expect(permissionHelpers).toContain('"dashboard"');
    expect(permissionHelpers).toContain('"home_chef_management"');
    expect(permissionHelpers).toContain('"food_menu_management"');
    expect(permissionHelpers).toContain('"rider_management"');
    expect(permissionHelpers).toContain('"delivery_location_tracking"');
    expect(permissionHelpers).toContain('"customer_onboarding"');
    expect(permissionHelpers).toContain('"customer_profile_management"');
    expect(permissionHelpers).toContain('"customer_orders"');
    expect(page).toContain("permissions?.customerPermissionsAvailable !== true");
    expect(page).not.toContain("ad-users-roles__migration-notice");
    expect(page).toContain("customerPermissionsPending");
  });

  it("collapses modules initially and independently expands each role's module children", () => {
    expect(page).toContain("const [expandedModules, setExpandedModules]");
    expect(page).toContain("const expandedKey = `${role.code}:${module.code}`");
    expect(page).toContain("aria-expanded={expanded}");
    expect(page).toContain("{expanded ? (");
    expect(page).toContain("[expandedKey]: selected");
    expect(page).toContain("[expandedKey]: !current[expandedKey]");
    expect(page).toContain("[expandedKey]: false");
  });

  it("uses equal desktop columns and stacks the panels on smaller screens", () => {
    expect(styles).toMatch(
      /\.ad-users-roles__layout\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)[^}]*align-items:\s*stretch/,
    );
    expect(styles).toMatch(
      /@media \(max-width: 1100px\)\s*\{\s*\.ad-users-roles__layout\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/,
    );
    expect(styles).toContain(".ad-users-roles__modules");
    expect(styles).toContain("background: var(--ad-action)");
  });

  it("bounds and scrolls the permissions panel while keeping compact two-column modules", () => {
    expect(styles).toMatch(
      /\.ad-users-roles__create,\s*\.ad-users-roles__permissions\s*\{[^}]*height:\s*min\(38rem, calc\(100vh - 12rem\)\)/,
    );
    expect(styles).toMatch(
      /\.ad-users-roles__role-list\s*\{[^}]*overflow-y:\s*auto/,
    );
    expect(styles).toMatch(
      /\.ad-users-roles__modules\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/,
    );
    expect(styles).toMatch(
      /@media \(max-width: 640px\)\s*\{[\s\S]*?\.ad-users-roles__modules\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/,
    );
    expect(styles).toMatch(
      /\.ad-users-roles__module\s*\{[^}]*padding:\s*0\.48rem/,
    );
  });
});
