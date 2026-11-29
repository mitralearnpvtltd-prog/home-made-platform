import {
  ASSIGNABLE_ADMIN_ROLES,
  CUSTOMER_MODULE_CODES,
  getAssignableRolePermissions,
  getRolePermissionModules,
  permissionGroupState,
  togglePermission,
  togglePermissionGroup,
} from "./adminUsersRoles";
import type { AdminPermissionModule } from "../lib/api";

const existingModules: AdminPermissionModule[] = [
  {
    code: "dashboard",
    label: "Dashboard",
    submodules: [{ code: "dashboard.overview", label: "Overview" }],
  },
  {
    code: "user_management",
    label: "User Management",
    submodules: [
      { code: "user_management.customers", label: "Customers" },
    ],
  },
  {
    code: "home_chef_management",
    label: "Home Chef Management",
    submodules: [
      {
        code: "home_chef_management.all_home_chefs",
        label: "All Home Chefs",
      },
    ],
  },
  {
    code: "food_menu_management",
    label: "Food & Menu Management",
    submodules: [
      { code: "food_menu_management.all_items", label: "All Items" },
    ],
  },
  {
    code: "order_management",
    label: "Order Management",
    submodules: [
      { code: "order_management.all_orders", label: "All Orders" },
    ],
  },
  {
    code: "rider_management",
    label: "Rider Management",
    submodules: [
      { code: "rider_management.all_riders", label: "All Riders" },
    ],
  },
  {
    code: "delivery_location_tracking",
    label: "Delivery & Location Tracking",
    submodules: [
      {
        code: "delivery_location_tracking.routes",
        label: "Routes",
      },
    ],
  },
];

const customerModules: AdminPermissionModule[] = [
  {
    code: "customer_onboarding",
    label: "Customer Onboarding",
    submodules: [
      { code: "customer_onboarding.register_account", label: "Register Account" },
      {
        code: "customer_onboarding.verify_mobile_otp",
        label: "Verify Mobile / OTP",
      },
      { code: "customer_onboarding.login_logout", label: "Login / Logout" },
      {
        code: "customer_onboarding.forgot_reset_password",
        label: "Forgot / Reset Password",
      },
      {
        code: "customer_onboarding.accept_terms",
        label: "Accept Terms & Conditions",
      },
    ],
  },
  {
    code: "customer_profile_management",
    label: "Customer Profile Management",
    submodules: [
      {
        code: "customer_profile_management.view_own_profile",
        label: "View Own Profile",
      },
      {
        code: "customer_profile_management.edit_own_profile",
        label: "Edit Own Profile",
      },
      {
        code: "customer_profile_management.manage_delivery_addresses",
        label: "Manage Delivery Addresses",
      },
      {
        code: "customer_profile_management.change_password",
        label: "Change Password",
      },
      {
        code: "customer_profile_management.manage_account",
        label: "Manage Account",
      },
    ],
  },
  {
    code: "customer_orders",
    label: "Customer Orders",
    submodules: [
      { code: "customer_orders.browse_kitchens", label: "Browse Kitchens" },
      { code: "customer_orders.view_food_menu", label: "View Food Menu" },
      { code: "customer_orders.place_orders", label: "Place Orders" },
      { code: "customer_orders.view_own_orders", label: "View Own Orders" },
      { code: "customer_orders.track_own_orders", label: "Track Own Orders" },
      { code: "customer_orders.cancel_own_orders", label: "Cancel Own Orders" },
      {
        code: "customer_orders.view_order_history",
        label: "View Order History",
      },
      { code: "customer_orders.reorder", label: "Reorder" },
      {
        code: "customer_orders.view_own_payment_details",
        label: "View Own Payment Details",
      },
      {
        code: "customer_orders.view_own_reviews",
        label: "View Own Reviews",
      },
    ],
  },
];

const permissionModules = [...existingModules, ...customerModules];

describe("Admin Roles & Permissions selection helpers", () => {
  it("offers and displays only Home Chef, Rider, and Customer roles", () => {
    const rolePermissions = [
      {
        code: "admin",
        label: "Admin",
        protected: true,
        permissionCodes: ["dashboard.overview"],
      },
      {
        code: "cook",
        label: "Home Chef",
        protected: false,
        permissionCodes: [],
      },
      {
        code: "delivery_partner",
        label: "Rider",
        protected: false,
        permissionCodes: [],
      },
      {
        code: "customer",
        label: "Customer",
        protected: false,
        permissionCodes: [],
      },
    ] as const;

    expect(ASSIGNABLE_ADMIN_ROLES).toEqual([
      { code: "cook", label: "Home Chef" },
      { code: "delivery_partner", label: "Rider" },
      { code: "customer", label: "Customer" },
    ]);
    expect(
      getAssignableRolePermissions([...rolePermissions]).map(
        ({ code }) => code,
      ),
    ).toEqual(["cook", "delivery_partner", "customer"]);
    expect(
      getAssignableRolePermissions([...rolePermissions]).some(
        ({ code }) => code === "admin",
      ),
    ).toBe(false);
  });

  it("keeps all existing Admin modules available to its internal permission behavior and filters operational roles", () => {
    expect(getRolePermissionModules("admin", permissionModules)).toEqual(
      existingModules,
    );
    expect(
      getRolePermissionModules("cook", permissionModules).map(
        (module) => module.code,
      ),
    ).toEqual([
      "dashboard",
      "home_chef_management",
      "food_menu_management",
    ]);
    expect(
      getRolePermissionModules("delivery_partner", permissionModules).map(
        (module) => module.code,
      ),
    ).toEqual([
      "dashboard",
      "rider_management",
      "delivery_location_tracking",
    ]);
    expect(
      getRolePermissionModules("cook", permissionModules).find(
        (module) => module.code === "home_chef_management",
      )?.submodules,
    ).toBe(existingModules[2].submodules);
  });

  it("shows exactly the three Customer modules and preserves their definitions", () => {
    const visibleModules = getRolePermissionModules(
      "customer",
      permissionModules,
    );

    expect(visibleModules).toEqual(customerModules);
    expect(visibleModules.map((module) => module.code)).toEqual(
      Array.from(CUSTOMER_MODULE_CODES),
    );
    expect(visibleModules.flatMap((module) => module.submodules)).toHaveLength(
      20,
    );
  });

  it("keeps the existing role views usable when the database omits Customer modules", () => {
    expect(getRolePermissionModules("admin", existingModules)).toEqual(
      existingModules,
    );
    expect(getRolePermissionModules("cook", existingModules)).toHaveLength(3);
    expect(
      getRolePermissionModules("delivery_partner", existingModules),
    ).toHaveLength(3);
    expect(getRolePermissionModules("customer", existingModules)).toEqual([]);
  });

  it("selects and clears every child when a module checkbox changes", () => {
    const moduleCodes = ["orders.list", "orders.edit", "orders.refunds"];
    const selected = togglePermissionGroup(
      ["users.list"],
      moduleCodes,
      true,
    );

    expect(new Set(selected)).toEqual(
      new Set(["users.list", ...moduleCodes]),
    );
    expect(togglePermissionGroup(selected, moduleCodes, false)).toEqual([
      "users.list",
    ]);
  });

  it("selects or clears an entire role while preserving child-level selection", () => {
    const allCodes = ["dashboard.overview", "orders.list", "orders.edit"];
    expect(togglePermissionGroup([], allCodes, true)).toEqual(allCodes);
    expect(
      togglePermission(["dashboard.overview"], "orders.list", true),
    ).toEqual(["dashboard.overview", "orders.list"]);
    expect(togglePermissionGroup(allCodes, allCodes, false)).toEqual([]);
  });

  it("preserves hidden permission assignments when toggling visible modules", () => {
    const hiddenCodes = ["order_management.all_orders"];
    const visibleCodes = ["dashboard.overview"];

    expect(
      togglePermissionGroup(hiddenCodes, visibleCodes, true),
    ).toEqual([...hiddenCodes, ...visibleCodes]);
    expect(
      togglePermissionGroup(
        [...hiddenCodes, ...visibleCodes],
        visibleCodes,
        false,
      ),
    ).toEqual(hiddenCodes);
  });

  it("shows a module as checked, partial, or clear based on child selections", () => {
    const codes = ["module.one", "module.two"];
    expect(permissionGroupState(codes, codes)).toEqual({
      checked: true,
      indeterminate: false,
    });
    expect(permissionGroupState(["module.one"], codes)).toEqual({
      checked: false,
      indeterminate: true,
    });
    expect(permissionGroupState([], codes)).toEqual({
      checked: false,
      indeterminate: false,
    });
  });
});
