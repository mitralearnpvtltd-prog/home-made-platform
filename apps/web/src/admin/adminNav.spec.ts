import { PATHS } from "../navigation";
import {
  busRoutesViewFromPath,
  financeViewFromPath,
  foodMenuViewFromPath,
  adminOrdersViewFromPath,
  adminPageTitle,
  customersTabFromPath,
  filterAdminNavigation,
  getAdminLandingPath,
  hasAdminPathPermission,
  isAdminNavGroupOpen,
} from "./adminNav";

describe("Admin navigation permissions", () => {
  it("allows an active dropdown to be collapsed and reopened", () => {
    const group = {
      kind: "group" as const,
      id: "customers",
      label: "Customers",
      children: [
        {
          kind: "link" as const,
          label: "All Customers",
          path: PATHS.adminCustomers,
          dataSource: "live" as const,
        },
      ],
    };

    expect(
      isAdminNavGroupOpen(PATHS.adminCustomers, group, {}),
    ).toBe(true);
    expect(
      isAdminNavGroupOpen(PATHS.adminCustomers, group, { customers: false }),
    ).toBe(false);
    expect(
      isAdminNavGroupOpen(PATHS.adminCustomers, group, { customers: true }),
    ).toBe(true);
  });

  it("shows Bus / Routes, Food / Menu, and Finance submenu destinations", () => {
    const navigation = filterAdminNavigation(
      new Set([
        "delivery_location_tracking.routes",
        "delivery_location_tracking.trips",
        "delivery_location_tracking.passenger_orders",
        "food_menu_management.all_items",
        "finance_payments.all_transactions",
      ]),
    );
    const group = (id: string) =>
      navigation.find((entry) => entry.kind === "group" && entry.id === id);

    expect(group("bus-routes")).toMatchObject({
      kind: "group",
      children: [
        { path: PATHS.adminBusRoutes, label: "All Routes" },
        { path: PATHS.adminBusActiveRoutes, label: "Active Routes" },
        { path: PATHS.adminBusTrips, label: "Completed Trips" },
        { path: PATHS.adminBusPassengerOrders, label: "Passenger Orders" },
        { path: PATHS.adminBusCancelledTrips, label: "Cancelled Trips" },
      ],
    });
    expect(group("food-menu")).toMatchObject({
      kind: "group",
      children: [
        { path: PATHS.adminFoodMenu, label: "All Items" },
        { path: PATHS.adminFoodMenuBreakfast, label: "Breakfast" },
        { path: PATHS.adminFoodMenuMeals, label: "Meals" },
        { path: PATHS.adminFoodMenuSnacks, label: "Snacks" },
      ],
    });
    expect(group("finance")).toMatchObject({
      kind: "group",
      children: [
        { path: PATHS.adminPayments, label: "All Transactions" },
        { path: PATHS.adminFinanceChefPayouts, label: "Chef Payouts" },
        { path: PATHS.adminFinanceRiderPayouts, label: "Rider Payouts" },
        { path: PATHS.adminFinancePayouts, label: "Pending Payouts" },
        { path: PATHS.adminFinanceRefunds, label: "Refunds" },
      ],
    });
    expect(busRoutesViewFromPath(PATHS.adminBusActiveRoutes)).toBe("active");
    expect(busRoutesViewFromPath(PATHS.adminBusTrips)).toBe("completed");
    expect(busRoutesViewFromPath(PATHS.adminBusPassengerOrders)).toBe(
      "passenger-orders",
    );
    expect(busRoutesViewFromPath(PATHS.adminBusCancelledTrips)).toBe(
      "cancelled",
    );
    expect(foodMenuViewFromPath(PATHS.adminFoodMenuBreakfast)).toBe(
      "breakfast",
    );
    expect(foodMenuViewFromPath(PATHS.adminFoodMenuMeals)).toBe("meals");
    expect(foodMenuViewFromPath(PATHS.adminFoodMenuSnacks)).toBe("snacks");
    expect(financeViewFromPath(PATHS.adminFinanceChefPayouts)).toBe(
      "chef-payouts",
    );
    expect(financeViewFromPath(PATHS.adminFinanceRiderPayouts)).toBe(
      "rider-payouts",
    );
    expect(financeViewFromPath(PATHS.adminFinancePayouts)).toBe(
      "pending-payouts",
    );
    expect(financeViewFromPath(PATHS.adminFinanceRefunds)).toBe("refunds");
  });

  it("shows Home Chefs, Riders, and Customers as expandable menus with working destinations", () => {
    const navigation = filterAdminNavigation(
      new Set([
        "home_chef_management.all_home_chefs",
        "home_chef_management.applications",
        "home_chef_management.verification",
        "rider_management.all_riders",
        "rider_management.currently_delivering",
        "rider_management.applications",
        "rider_management.verification",
        "user_management.customers",
      ]),
    );
    const group = (id: string) =>
      navigation.find((entry) => entry.kind === "group" && entry.id === id);

    expect(group("home-chefs")).toMatchObject({
      kind: "group",
      children: [
        { path: PATHS.adminKitchens, label: "All Home Chefs" },
        { path: PATHS.adminCookApplications, label: "Cook Applications" },
        { path: PATHS.adminChefsPending, label: "Verification Pending" },
      ],
    });
    expect(group("riders")).toMatchObject({
      kind: "group",
      children: [
        { path: PATHS.adminDeliveryPartners, label: "All Riders" },
        { path: PATHS.adminRidersBusy, label: "Currently Delivering" },
        { path: PATHS.adminDeliveryApplications, label: "Rider Applications" },
        { path: PATHS.adminRidersKycPending, label: "Verification Pending" },
      ],
    });
    expect(group("customers")).toMatchObject({
      kind: "group",
      children: [
        { path: PATHS.adminCustomers, label: "All Customers" },
        { path: PATHS.adminCustomersRecent, label: "Recently Registered" },
        { path: PATHS.adminCustomersFrequent, label: "Frequent Customers" },
      ],
    });
    expect(customersTabFromPath(PATHS.adminCustomersRecent)).toBe("recent");
    expect(customersTabFromPath(PATHS.adminCustomersFrequent)).toBe("frequent");
  });

  it("shows Orders as a submenu whose links open their matching order views", () => {
    const navigation = filterAdminNavigation(
      new Set(["order_management.all_orders"]),
    );
    const orders = navigation.find(
      (entry) => entry.kind === "group" && entry.id === "orders",
    );

    expect(orders).toMatchObject({
      kind: "group",
      children: [
        { path: PATHS.adminOrders, label: "All Orders" },
        { path: PATHS.adminOrdersUnassigned, label: "Unassigned Orders" },
        { path: PATHS.adminOrdersCompleted, label: "Completed Orders" },
        { path: PATHS.adminOrdersCancelled, label: "Cancelled Orders" },
      ],
    });
    expect(adminOrdersViewFromPath(PATHS.adminOrders)).toBe("all");
    expect(adminOrdersViewFromPath(PATHS.adminOrdersUnassigned)).toBe(
      "unassigned",
    );
    expect(adminOrdersViewFromPath(PATHS.adminOrdersCompleted)).toBe(
      "completed",
    );
    expect(adminOrdersViewFromPath(PATHS.adminOrdersCancelled)).toBe(
      "cancelled",
    );
  });

  it("shows only Roles & Permissions under the Admin Users dropdown", () => {
    const navigation = filterAdminNavigation(
      new Set([
        "user_management.all_admin_users",
        "user_management.roles_permissions",
      ]),
    );
    const adminUsers = navigation.find(
      (entry) => entry.kind === "group" && entry.id === "admin-users",
    );

    expect(adminUsers).toMatchObject({
      kind: "group",
      children: [{ path: PATHS.adminUsersRoles, label: "Roles & Permissions" }],
    });
  });

  it("uses connected page titles and descriptions where configured", () => {
    expect(adminPageTitle(PATHS.adminUsersRoles)).toEqual({
      title: "Roles & Permissions",
      subtitle: "",
    });
    expect(adminPageTitle(PATHS.adminUsers)).toEqual({
      title: "All Admin Users",
      subtitle: "Admin page ready — no management API connected yet",
    });
    expect(adminPageTitle(PATHS.adminNotifications)).toEqual({
      title: "Notifications",
      subtitle: "Connected to live backend data",
    });
    expect(adminPageTitle(PATHS.adminSettings)).toEqual({
      title: "Settings",
      subtitle: "Manage business details, your account, and saved preferences.",
    });
    expect(
      hasAdminPathPermission(
        PATHS.adminNotifications,
        new Set(["notifications.manage"]),
      ),
    ).toBe(true);
  });

  it("allows Home Chef modules but not the dashboard or Admin-only users pages", () => {
    const permissions = new Set([
      "home_chef_management.all_home_chefs",
      "home_chef_management.applications",
      "home_chef_management.verification",
      "food_menu_management.all_items",
      "food_menu_management.categories",
      "food_menu_management.availability",
      "food_menu_management.actions",
    ]);

    expect(hasAdminPathPermission(PATHS.admin, permissions)).toBe(false);
    expect(hasAdminPathPermission(PATHS.adminKitchens, permissions)).toBe(true);
    expect(hasAdminPathPermission(PATHS.adminFoodMenu, permissions)).toBe(true);
    expect(hasAdminPathPermission(PATHS.adminUsersRoles, permissions)).toBe(false);
    expect(getAdminLandingPath(permissions)).toBe(PATHS.adminKitchens);
    expect(
      filterAdminNavigation(permissions).some(
        (entry) => entry.kind === "link" && entry.path === PATHS.admin,
      ),
    ).toBe(false);
  });

  it("allows Rider management and tracking but not Home Chef or Admin-only modules", () => {
    const permissions = new Set([
      "rider_management.all_riders",
      "rider_management.applications",
      "rider_management.verification",
      "rider_management.currently_delivering",
      "delivery_location_tracking.routes",
      "delivery_location_tracking.trips",
      "delivery_location_tracking.passenger_orders",
      "delivery_location_tracking.locations",
      "delivery_location_tracking.zones",
      "delivery_location_tracking.live_tracking",
    ]);

    expect(hasAdminPathPermission(PATHS.adminDeliveryPartners, permissions)).toBe(true);
    expect(hasAdminPathPermission(PATHS.adminBusRoutes, permissions)).toBe(true);
    expect(hasAdminPathPermission(PATHS.adminKitchens, permissions)).toBe(false);
    expect(hasAdminPathPermission(PATHS.admin, permissions)).toBe(false);
    expect(getAdminLandingPath(permissions)).toBe(PATHS.adminDeliveryPartners);
    expect(
      filterAdminNavigation(permissions).some(
        (entry) => entry.kind === "link" && entry.path === PATHS.adminUsers,
      ),
    ).toBe(false);
  });
});
