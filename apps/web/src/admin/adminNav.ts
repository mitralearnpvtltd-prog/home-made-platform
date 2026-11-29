import { PATHS } from "../navigation";

export type AdminNavLeaf = {
  kind: "link";
  label: string;
  path: string;
  /**
   * live = backed by an existing admin API / panel.
   * frontend-only = routed page with honest empty state (no fabricated data).
   */
  dataSource: "live" | "frontend-only";
};

export type AdminNavGroup = {
  kind: "group";
  id: string;
  label: string;
  /** When set, clicking the group label navigates here (chevron still toggles). */
  hubPath?: string;
  children: AdminNavLeaf[];
};

export type AdminNavEntry = AdminNavLeaf | AdminNavGroup;

function leaf(
  label: string,
  path: string,
  dataSource: AdminNavLeaf["dataSource"] = "frontend-only",
): AdminNavLeaf {
  return { kind: "link", label, path, dataSource };
}

/**
 * Full admin sidebar — every leaf has a real frontend route.
 * Cook / rider application URLs remain mounted in AdminApp but are not listed here
 * (exact structure from product spec).
 */
export const ADMIN_NAV: AdminNavEntry[] = [
  leaf("Dashboard", PATHS.admin, "live"),
  {
    kind: "group",
    id: "orders",
    label: "Orders",
    children: [
      leaf("All Orders", PATHS.adminOrders, "live"),
      leaf("Unassigned Orders", PATHS.adminOrdersUnassigned, "live"),
      leaf("Completed Orders", PATHS.adminOrdersCompleted, "live"),
      leaf("Cancelled Orders", PATHS.adminOrdersCancelled, "live"),
    ],
  },
  {
    kind: "group",
    id: "home-chefs",
    label: "Home Chefs",
    children: [
      leaf("All Home Chefs", PATHS.adminKitchens, "live"),
      leaf("Cook Applications", PATHS.adminCookApplications, "live"),
      leaf("Verification Pending", PATHS.adminChefsPending, "live"),
    ],
  },
  {
    kind: "group",
    id: "riders",
    label: "Riders",
    children: [
      leaf("All Riders", PATHS.adminDeliveryPartners, "live"),
      leaf("Currently Delivering", PATHS.adminRidersBusy, "live"),
      leaf("Rider Applications", PATHS.adminDeliveryApplications, "live"),
      leaf("Verification Pending", PATHS.adminRidersKycPending, "live"),
    ],
  },
  {
    kind: "group",
    id: "customers",
    label: "Customers",
    children: [
      leaf("All Customers", PATHS.adminCustomers, "live"),
      leaf("Recently Registered", PATHS.adminCustomersRecent, "live"),
      leaf("Frequent Customers", PATHS.adminCustomersFrequent, "live"),
    ],
  },
  {
    kind: "group",
    id: "bus-routes",
    label: "Bus / Routes",
    children: [
      leaf("All Routes", PATHS.adminBusRoutes, "live"),
      leaf("Active Routes", PATHS.adminBusActiveRoutes, "live"),
      leaf("Completed Trips", PATHS.adminBusTrips, "live"),
      leaf("Passenger Orders", PATHS.adminBusPassengerOrders, "live"),
      leaf("Cancelled Trips", PATHS.adminBusCancelledTrips, "live"),
    ],
  },
  {
    kind: "group",
    id: "food-menu",
    label: "Food / Menu",
    children: [
      leaf("All Items", PATHS.adminFoodMenu, "live"),
      leaf("Breakfast", PATHS.adminFoodMenuBreakfast, "live"),
      leaf("Meals", PATHS.adminFoodMenuMeals, "live"),
      leaf("Snacks", PATHS.adminFoodMenuSnacks, "live"),
    ],
  },
  {
    kind: "group",
    id: "finance",
    label: "Finance",
    children: [
      leaf("All Transactions", PATHS.adminPayments, "live"),
      leaf("Chef Payouts", PATHS.adminFinanceChefPayouts, "live"),
      leaf("Rider Payouts", PATHS.adminFinanceRiderPayouts, "live"),
      leaf("Pending Payouts", PATHS.adminFinancePayouts, "live"),
      leaf("Refunds", PATHS.adminFinanceRefunds, "live"),
    ],
  },
  {
    kind: "group",
    id: "promotions",
    label: "Promotions",
    children: [
      leaf("All Promotions", PATHS.adminOffers),
      leaf("Create Promotion", PATHS.adminPromotionsCreate),
    ],
  },
  leaf("Support & Complaints", PATHS.adminSupportTickets, "live"),
  {
    kind: "group",
    id: "reviews",
    label: "Reviews & Ratings",
    children: [
      leaf("All Reviews", PATHS.adminReviews, "live"),
      leaf("Ratings", PATHS.adminReviewsRatings, "live"),
    ],
  },
  leaf("Analytics", PATHS.adminReports, "live"),
  leaf("Notifications", PATHS.adminNotifications, "live"),
  {
    kind: "group",
    id: "admin-users",
    label: "Admin Users",
    children: [
      leaf("Roles & Permissions", PATHS.adminUsersRoles),
    ],
  },
  leaf("Audit Logs", PATHS.adminAuditLogs, "live"),
  leaf("Settings", PATHS.adminSettings),
];

export function adminNavLeafKey(leafItem: AdminNavLeaf): string {
  return leafItem.path;
}

export function flattenAdminNav(): AdminNavLeaf[] {
  const leaves: AdminNavLeaf[] = [];
  for (const entry of ADMIN_NAV) {
    if (entry.kind === "link") leaves.push(entry);
    else leaves.push(...entry.children);
  }
  return leaves;
}

export function adminPathPermissions(path: string): string[] {
  if (path === PATHS.admin) return ["dashboard.overview"];
  if (isHomeChefsPath(path) || path === PATHS.adminApplications) {
    if (path === PATHS.adminCookApplications || path === PATHS.adminApplications) {
      return ["home_chef_management.applications"];
    }
    if (path === PATHS.adminChefsPending) {
      return ["home_chef_management.verification"];
    }
    return ["home_chef_management.all_home_chefs"];
  }
  if (isRidersPath(path)) {
    if (path === PATHS.adminDeliveryApplications) {
      return ["rider_management.applications"];
    }
    if (path === PATHS.adminRidersKycPending) {
      return ["rider_management.verification"];
    }
    if (path === PATHS.adminRidersBusy) {
      return ["rider_management.currently_delivering"];
    }
    return ["rider_management.all_riders"];
  }
  if (isCustomersPath(path)) return ["user_management.customers"];
  if (isBusRoutesPath(path)) {
    if (
      path === PATHS.adminBusTrips ||
      path === PATHS.adminBusCancelledTrips
    ) {
      return ["delivery_location_tracking.trips"];
    }
    if (path === PATHS.adminBusPassengerOrders) {
      return ["delivery_location_tracking.passenger_orders"];
    }
    return ["delivery_location_tracking.routes"];
  }
  if (isFoodMenuPath(path)) {
    return path === PATHS.adminFoodMenuCategories
      ? ["food_menu_management.categories"]
      : path === PATHS.adminFoodMenuAvailability
        ? ["food_menu_management.availability"]
        : path === PATHS.adminFoodMenuActions
          ? ["food_menu_management.actions"]
          : ["food_menu_management.all_items"];
  }
  if (isFinancePath(path)) {
    // The finance page loads shared transaction APIs guarded by all_transactions.
    return ["finance_payments.all_transactions"];
  }
  if (isAnalyticsPath(path)) {
    if (path === PATHS.adminAnalyticsOrders) return ["reports_analytics.orders"];
    if (path === PATHS.adminAnalyticsRevenue) {
      return ["reports_analytics.revenue"];
    }
    if (path === PATHS.adminAnalyticsChefs) {
      return ["reports_analytics.home_chefs"];
    }
    if (path === PATHS.adminAnalyticsRiders) {
      return ["reports_analytics.riders"];
    }
    if (path === PATHS.adminAnalyticsCustomers) {
      return ["reports_analytics.customers"];
    }
    if (path === PATHS.adminAnalyticsFoodItems) {
      return ["reports_analytics.food_items"];
    }
    if (path === PATHS.adminAnalyticsLocations) {
      return ["reports_analytics.locations"];
    }
    return ["reports_analytics.overview"];
  }
  if (isSupportPath(path)) {
    return path === PATHS.adminSupportNew ||
      path === PATHS.adminSupportOpen
      ? ["customer_support.new_tickets", "customer_support.create_ticket"]
      : ["customer_support.all_tickets"];
  }
  if (
    path === PATHS.adminOrders ||
    path === PATHS.adminOrdersUnassigned ||
    path === PATHS.adminOrdersCompleted ||
    path === PATHS.adminOrdersLive ||
    path === PATHS.adminOrdersScheduled ||
    path === PATHS.adminOrdersDelayed ||
    path === PATHS.adminOrdersCancelled
  ) {
    return ["order_management.all_orders"];
  }
  if (path === PATHS.adminOffers) {
    return ["promotions_coupons.all_promotions"];
  }
  if (path === PATHS.adminPromotionsCreate) {
    return ["promotions_coupons.create_promotion"];
  }
  if (
    path === PATHS.adminReviews ||
    path === PATHS.adminReviewsRatings
  ) {
    return ["reviews_ratings.all_reviews"];
  }
  if (path === PATHS.adminNotifications) return ["notifications.manage"];
  if (path === PATHS.adminUsers) {
    return ["user_management.all_admin_users"];
  }
  if (path === PATHS.adminUsersRoles) {
    return ["user_management.roles_permissions"];
  }
  if (path === PATHS.adminAuditLogs) {
    return ["settings_security.audit_logs"];
  }
  if (path === PATHS.adminSettings) return ["settings_security.settings"];
  return [];
}

export function hasAdminPathPermission(
  path: string,
  permissions: ReadonlySet<string>,
): boolean {
  const requiredPermissions = adminPathPermissions(path);
  return (
    requiredPermissions.length > 0 &&
    requiredPermissions.some((permission) => permissions.has(permission))
  );
}

export function getAdminLandingPath(permissions: ReadonlySet<string>): string {
  return (
    flattenAdminNav().find((item) =>
      hasAdminPathPermission(item.path, permissions),
    )?.path ?? PATHS.adminLogin
  );
}

export function filterAdminNavigation(
  permissions: ReadonlySet<string>,
): AdminNavEntry[] {
  const visibleEntries: AdminNavEntry[] = [];
  for (const entry of ADMIN_NAV) {
    if (entry.kind === "link") {
      if (hasAdminPathPermission(entry.path, permissions)) {
        visibleEntries.push(entry);
      }
      continue;
    }
    const children = entry.children.filter((child) =>
      hasAdminPathPermission(child.path, permissions),
    );
    if (children.length > 0) visibleEntries.push({ ...entry, children });
  }
  return visibleEntries;
}

export function findAdminNavLeaf(path: string): AdminNavLeaf | undefined {
  return flattenAdminNav().find((entry) => entry.path === path);
}

export function adminPageTitle(path: string): { title: string; subtitle: string } {
  if (path === PATHS.admin) {
    return {
      title: "Dashboard",
      subtitle: "Live platform overview from Supabase",
    };
  }
  if (
    path === PATHS.adminOrders ||
    path === PATHS.adminOrdersUnassigned ||
    path === PATHS.adminOrdersCompleted ||
    path === PATHS.adminOrdersLive ||
    path === PATHS.adminOrdersCancelled ||
    path === PATHS.adminOrdersScheduled ||
    path === PATHS.adminOrdersDelayed
  ) {
    // Page content owns the Order Management heading (chips sit above it).
    return {
      title: "Orders",
      subtitle: "",
    };
  }
  if (isHomeChefsPath(path)) {
    // Page content owns the Home Chefs heading.
    return {
      title: "Home Chefs",
      subtitle: "",
    };
  }
  if (isRidersPath(path)) {
    return {
      title: "Riders",
      subtitle: "",
    };
  }
  if (isCustomersPath(path)) {
    return {
      title: "Customers",
      subtitle: "",
    };
  }
  if (isBusRoutesPath(path)) {
    return {
      title: "Bus / Routes",
      subtitle: "",
    };
  }
  if (isFinancePath(path)) {
    return {
      title: "Finance",
      subtitle: "",
    };
  }
  if (isFoodMenuPath(path)) {
    return {
      title: "Food / Menu",
      subtitle: "",
    };
  }
  if (isAnalyticsPath(path)) {
    return {
      title: "Analytics",
      subtitle: "",
    };
  }
  if (isSupportPath(path)) {
    return {
      title: "Support & Complaints",
      subtitle: "",
    };
  }
  if (path === PATHS.adminUsers) {
    return {
      title: "All Admin Users",
      subtitle: "Admin page ready — no management API connected yet",
    };
  }
  if (path === PATHS.adminSettings) {
    return {
      title: "Settings",
      subtitle: "Manage business details, your account, and saved preferences.",
    };
  }

  const leafItem = findAdminNavLeaf(path);
  if (leafItem) {
    return {
      title: leafItem.label,
      subtitle:
        path === PATHS.adminUsersRoles
          ? ""
          : leafItem.dataSource === "live"
            ? "Connected to live backend data"
            : "Admin page ready — no management API connected yet",
    };
  }

  return { title: "Admin", subtitle: "Aahaa operations" };
}

export function isHomeChefsPath(path: string): boolean {
  return (
    path === PATHS.adminKitchens ||
    path === PATHS.adminChefsActive ||
    path === PATHS.adminChefsPending ||
    path === PATHS.adminChefsSuspended ||
    path === PATHS.adminCookApplications
  );
}

export function isRidersPath(path: string): boolean {
  return (
    path === PATHS.adminDeliveryPartners ||
    path === PATHS.adminRidersOnline ||
    path === PATHS.adminRidersBusy ||
    path === PATHS.adminRidersOffline ||
    path === PATHS.adminRidersKycPending ||
    path === PATHS.adminDeliveryApplications
  );
}

export function isCustomersPath(path: string): boolean {
  return [
    PATHS.adminCustomers,
    PATHS.adminCustomersDetails,
    PATHS.adminCustomersRecent,
    PATHS.adminCustomersFrequent,
  ].some((customerPath) => customerPath === path);
}

export function customersTabFromPath(
  path: string,
): "all" | "recent" | "frequent" {
  if (path === PATHS.adminCustomersRecent) return "recent";
  if (path === PATHS.adminCustomersFrequent) return "frequent";
  return "all";
}

export function isBusRoutesPath(path: string): boolean {
  return (
    path === PATHS.adminBusRoutes ||
    path === PATHS.adminBusActiveRoutes ||
    path === PATHS.adminBusTrips ||
    path === PATHS.adminBusCancelledTrips ||
    path === PATHS.adminBusPassengerOrders
  );
}

export type AdminBusRoutesView =
  | "all"
  | "active"
  | "completed"
  | "passenger-orders"
  | "cancelled";

export function busRoutesViewFromPath(path: string): AdminBusRoutesView {
  if (path === PATHS.adminBusActiveRoutes) return "active";
  if (path === PATHS.adminBusTrips) return "completed";
  if (path === PATHS.adminBusPassengerOrders) return "passenger-orders";
  if (path === PATHS.adminBusCancelledTrips) return "cancelled";
  return "all";
}

export function isFinancePath(path: string): boolean {
  return [
    PATHS.adminPayments,
    PATHS.adminFinancePayouts,
    PATHS.adminFinanceChefPayouts,
    PATHS.adminFinanceRiderPayouts,
    PATHS.adminFinanceRefunds,
    PATHS.adminFinanceSettlements,
  ].some((financePath) => financePath === path);
}

export type AdminFinanceView =
  | "all"
  | "chef-payouts"
  | "rider-payouts"
  | "pending-payouts"
  | "refunds";

export function financeViewFromPath(path: string): AdminFinanceView {
  if (path === PATHS.adminFinanceChefPayouts) return "chef-payouts";
  if (path === PATHS.adminFinanceRiderPayouts) return "rider-payouts";
  if (path === PATHS.adminFinancePayouts) return "pending-payouts";
  if (path === PATHS.adminFinanceRefunds) return "refunds";
  return "all";
}

/** Former Food / Menu submenu routes open the unified Phase 1 page. */
export function isFoodMenuPath(path: string): boolean {
  return (
    path === PATHS.adminFoodMenu ||
    path === PATHS.adminFoodMenuBreakfast ||
    path === PATHS.adminFoodMenuMeals ||
    path === PATHS.adminFoodMenuSnacks ||
    path === PATHS.adminFoodMenuImages ||
    path === PATHS.adminFoodMenuCategories ||
    path === PATHS.adminFoodMenuChefs ||
    path === PATHS.adminFoodMenuPrices ||
    path === PATHS.adminFoodMenuAvailability ||
    path === PATHS.adminFoodMenuActions
  );
}

export type AdminFoodMenuView = "all" | "breakfast" | "meals" | "snacks";

export function foodMenuViewFromPath(path: string): AdminFoodMenuView {
  if (path === PATHS.adminFoodMenuBreakfast) return "breakfast";
  if (path === PATHS.adminFoodMenuMeals) return "meals";
  if (path === PATHS.adminFoodMenuSnacks) return "snacks";
  return "all";
}

/** Former Analytics submenu routes open the unified Analytics page. */
export function isAnalyticsPath(path: string): boolean {
  return (
    path === PATHS.adminReports ||
    path === PATHS.adminAnalyticsOrders ||
    path === PATHS.adminAnalyticsRevenue ||
    path === PATHS.adminAnalyticsChefs ||
    path === PATHS.adminAnalyticsRiders ||
    path === PATHS.adminAnalyticsCustomers ||
    path === PATHS.adminAnalyticsFoodItems ||
    path === PATHS.adminAnalyticsLocations
  );
}

export function analyticsTabFromPath(path: string):
  | "overview"
  | "revenue"
  | "chefs"
  | "riders"
  | "customers" {
  if (path === PATHS.adminAnalyticsRevenue) return "revenue";
  if (path === PATHS.adminAnalyticsChefs) return "chefs";
  if (path === PATHS.adminAnalyticsRiders) return "riders";
  if (path === PATHS.adminAnalyticsCustomers) return "customers";
  return "overview";
}

/** Support & Complaints routes open the unified ticket management page. */
export function isSupportPath(path: string): boolean {
  return (
    path === PATHS.adminSupportTickets ||
    path === PATHS.adminSupportNew ||
    path === PATHS.adminSupportWaiting ||
    path === PATHS.adminSupportResolved ||
    path === PATHS.adminSupportClosed ||
    path === PATHS.adminSupportOpen ||
    path === PATHS.adminSupportInProgress
  );
}

export function supportTabFromPath(path: string):
  | "all"
  | "new"
  | "waiting"
  | "resolved"
  | "closed" {
  if (
    path === PATHS.adminSupportNew ||
    path === PATHS.adminSupportOpen
  ) {
    return "new";
  }
  if (
    path === PATHS.adminSupportWaiting ||
    path === PATHS.adminSupportInProgress
  ) {
    return "waiting";
  }
  if (path === PATHS.adminSupportResolved) return "resolved";
  if (path === PATHS.adminSupportClosed) return "closed";
  return "all";
}

export function isAdminNavPathActive(currentPath: string, itemPath: string): boolean {
  if (itemPath === PATHS.adminKitchens && isHomeChefsPath(currentPath)) {
    return true;
  }
  if (itemPath === PATHS.adminDeliveryPartners && isRidersPath(currentPath)) {
    return true;
  }
  if (itemPath === PATHS.adminCustomers && isCustomersPath(currentPath)) {
    return true;
  }
  if (itemPath === PATHS.adminBusRoutes && isBusRoutesPath(currentPath)) {
    return true;
  }
  if (itemPath === PATHS.adminPayments && isFinancePath(currentPath)) {
    return true;
  }
  if (itemPath === PATHS.adminFoodMenu && isFoodMenuPath(currentPath)) {
    return true;
  }
  if (itemPath === PATHS.adminReports && isAnalyticsPath(currentPath)) {
    return true;
  }
  if (itemPath === PATHS.adminSupportTickets && isSupportPath(currentPath)) {
    return true;
  }
  if (
    itemPath === PATHS.adminOrders &&
    (currentPath === PATHS.adminOrders ||
      currentPath === PATHS.adminOrdersUnassigned ||
      currentPath === PATHS.adminOrdersCompleted ||
      currentPath === PATHS.adminOrdersLive ||
      currentPath === PATHS.adminOrdersCancelled ||
      currentPath === PATHS.adminOrdersScheduled ||
      currentPath === PATHS.adminOrdersDelayed)
  ) {
    return true;
  }
  return currentPath === itemPath;
}

export type AdminOrdersView = "all" | "unassigned" | "completed" | "cancelled";

export function adminOrdersViewFromPath(path: string): AdminOrdersView {
  if (path === PATHS.adminOrdersUnassigned) return "unassigned";
  if (path === PATHS.adminOrdersCompleted) return "completed";
  if (path === PATHS.adminOrdersCancelled) return "cancelled";
  return "all";
}

export function isAdminNavGroupActive(currentPath: string, group: AdminNavGroup): boolean {
  return group.children.some((child) => child.path === currentPath);
}

export function isAdminNavGroupOpen(
  currentPath: string,
  group: AdminNavGroup,
  expandedGroups: Readonly<Record<string, boolean>>,
): boolean {
  return expandedGroups[group.id] ?? isAdminNavGroupActive(currentPath, group);
}
