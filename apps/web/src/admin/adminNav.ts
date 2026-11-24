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
  leaf("Orders", PATHS.adminOrders, "live"),
  leaf("Home Chefs", PATHS.adminKitchens, "live"),
  leaf("Riders", PATHS.adminDeliveryPartners, "live"),
  leaf("Customers", PATHS.adminCustomers, "live"),
  leaf("Bus / Routes", PATHS.adminBusRoutes, "live"),
  leaf("Food / Menu", PATHS.adminFoodMenu, "live"),
  {
    kind: "group",
    id: "locations-zones",
    label: "Locations & Zones",
    children: [
      leaf("Locations", PATHS.adminLocations),
      leaf("Zones", PATHS.adminZones),
    ],
  },
  leaf("Finance", PATHS.adminPayments, "live"),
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
      leaf("All Reviews", PATHS.adminReviews),
      leaf("Ratings", PATHS.adminReviewsRatings),
    ],
  },
  leaf("Analytics", PATHS.adminReports, "live"),
  leaf("Notifications", PATHS.adminNotifications),
  {
    kind: "group",
    id: "admin-users",
    label: "Admin Users",
    children: [
      leaf("All Admin Users", PATHS.adminUsers),
      leaf("Roles & Permissions", PATHS.adminUsersRoles),
    ],
  },
  leaf("Audit Logs", PATHS.adminAuditLogs),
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

  const leafItem = findAdminNavLeaf(path);
  if (leafItem) {
    return {
      title: leafItem.label,
      subtitle:
        leafItem.dataSource === "live"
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
  return (
    path === PATHS.adminCustomers || path === PATHS.adminCustomersDetails
  );
}

export function isBusRoutesPath(path: string): boolean {
  return (
    path === PATHS.adminBusRoutes ||
    path === PATHS.adminBusTrips ||
    path === PATHS.adminBusPassengerOrders
  );
}

export function isFinancePath(path: string): boolean {
  return (
    path === PATHS.adminPayments ||
    path === PATHS.adminFinancePayouts ||
    path === PATHS.adminFinanceRefunds ||
    path === PATHS.adminFinanceSettlements
  );
}

/** Former Food / Menu submenu routes open the unified Phase 1 page. */
export function isFoodMenuPath(path: string): boolean {
  return (
    path === PATHS.adminFoodMenu ||
    path === PATHS.adminFoodMenuImages ||
    path === PATHS.adminFoodMenuCategories ||
    path === PATHS.adminFoodMenuChefs ||
    path === PATHS.adminFoodMenuPrices ||
    path === PATHS.adminFoodMenuAvailability ||
    path === PATHS.adminFoodMenuActions
  );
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
      currentPath === PATHS.adminOrdersLive ||
      currentPath === PATHS.adminOrdersCancelled ||
      currentPath === PATHS.adminOrdersScheduled ||
      currentPath === PATHS.adminOrdersDelayed)
  ) {
    return true;
  }
  return currentPath === itemPath;
}

export function isAdminNavGroupActive(currentPath: string, group: AdminNavGroup): boolean {
  return group.children.some((child) => child.path === currentPath);
}
