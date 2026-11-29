import type {
  AdminPermissionModule,
  AdminRolePermission,
} from "../lib/api";

export type AdminRoleCode =
  | "admin"
  | "cook"
  | "delivery_partner"
  | "customer";

export type AssignableAdminRoleCode = Exclude<AdminRoleCode, "admin">;

export const ASSIGNABLE_ADMIN_ROLES: Array<{
  code: AssignableAdminRoleCode;
  label: string;
}> = [
  { code: "cook", label: "Home Chef" },
  { code: "delivery_partner", label: "Rider" },
  { code: "customer", label: "Customer" },
];

export function getAssignableRolePermissions(
  roles: AdminRolePermission[],
): AdminRolePermission[] {
  return ASSIGNABLE_ADMIN_ROLES.flatMap(({ code }) => {
    const role = roles.find((item) => item.code === code);
    return role ? [role] : [];
  });
}

const ROLE_MODULE_CODES: Partial<Record<AdminRoleCode, ReadonlySet<string>>> = {
  cook: new Set([
    "dashboard",
    "home_chef_management",
    "food_menu_management",
  ]),
  delivery_partner: new Set([
    "dashboard",
    "rider_management",
    "delivery_location_tracking",
  ]),
};

export const CUSTOMER_MODULE_CODES = new Set([
  "customer_onboarding",
  "customer_profile_management",
  "customer_orders",
]);

export function getRolePermissionModules(
  roleCode: AdminRoleCode,
  modules: AdminPermissionModule[],
): AdminPermissionModule[] {
  if (roleCode === "admin") {
    return modules.filter(
      (module) => !CUSTOMER_MODULE_CODES.has(module.code),
    );
  }
  if (roleCode === "customer") {
    return modules.filter((module) => CUSTOMER_MODULE_CODES.has(module.code));
  }
  const allowedCodes = ROLE_MODULE_CODES[roleCode];
  return allowedCodes
    ? modules.filter((module) => allowedCodes.has(module.code))
    : [];
}

export function togglePermission(
  currentCodes: string[],
  permissionCode: string,
  selected: boolean,
): string[] {
  const next = new Set(currentCodes);
  if (selected) next.add(permissionCode);
  else next.delete(permissionCode);
  return [...next];
}

export function togglePermissionGroup(
  currentCodes: string[],
  permissionCodes: string[],
  selected: boolean,
): string[] {
  const next = new Set(currentCodes);
  for (const permissionCode of permissionCodes) {
    if (selected) next.add(permissionCode);
    else next.delete(permissionCode);
  }
  return [...next];
}

export function permissionGroupState(
  selectedCodes: string[],
  permissionCodes: string[],
): { checked: boolean; indeterminate: boolean } {
  const selected = permissionCodes.filter((code) =>
    selectedCodes.includes(code),
  ).length;
  return {
    checked: permissionCodes.length > 0 && selected === permissionCodes.length,
    indeterminate: selected > 0 && selected < permissionCodes.length,
  };
}
