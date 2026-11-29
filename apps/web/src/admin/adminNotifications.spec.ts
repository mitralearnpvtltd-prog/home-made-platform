import {
  ADMIN_NOTIFICATION_TABS,
  buildAdminNotificationsQuery,
  formatAdminNotificationCategory,
  formatAdminNotificationRole,
  getAdminNotificationsErrorMessage,
} from "./adminNotifications";

describe("Admin Notifications helpers", () => {
  it("uses the categories supported by the Admin Notifications API", () => {
    expect(ADMIN_NOTIFICATION_TABS.map((tab) => tab.id)).toEqual([
      "all",
      "orders",
      "home_chefs",
      "delivery_partners",
      "customers",
      "payment",
      "system_updates",
    ]);
  });

  it("builds a real API query and converts date filters to local-day ISO bounds", () => {
    const expectedStart = new Date(2026, 10, 1, 0, 0, 0, 0);
    const expectedEnd = new Date(2026, 10, 28, 0, 0, 0, 0);
    expectedEnd.setTime(expectedEnd.getTime() - 1);
    expect(
      buildAdminNotificationsQuery(
        "delivery_partners",
        {
          search: "  delayed order ",
          readStatus: "unread",
          priority: "important",
          from: "2026-11-01",
          to: "2026-11-27",
        },
        3,
        25,
      ),
    ).toEqual({
      category: "delivery_partners",
      search: "delayed order",
      readStatus: "unread",
      priority: "important",
      from: expectedStart.toISOString(),
      to: expectedEnd.toISOString(),
      page: 3,
      pageSize: 25,
    });
    const query = buildAdminNotificationsQuery(
      "all",
      {
        search: "",
        readStatus: "",
        priority: "",
        from: "2026-11-01",
        to: "2026-11-27",
      },
      1,
      25,
    );
    expect(new Date(query.from!).toString()).toBe(expectedStart.toString());
    expect(new Date(query.to!).toString()).toBe(expectedEnd.toString());
  });

  it("omits empty filters and labels missing categories without guessing", () => {
    expect(
      buildAdminNotificationsQuery(
        "all",
        {
          search: " ",
          readStatus: "",
          priority: "",
          from: "",
          to: "",
        },
        1,
        50,
      ),
    ).toEqual({
      category: "all",
      search: undefined,
      readStatus: undefined,
      priority: undefined,
      from: undefined,
      to: undefined,
      page: 1,
      pageSize: 50,
    });
    expect(formatAdminNotificationCategory(null)).toBe("Uncategorized");
  });

  it("labels the recipient role codes returned by the API", () => {
    expect(formatAdminNotificationRole("cook")).toBe("Home Chef");
    expect(formatAdminNotificationRole("delivery_partner")).toBe(
      "Delivery Partner",
    );
  });

  it("identifies migration 710 schema errors without mislabeling generic API failures", () => {
    const schemaError = Object.assign(new Error("Request failed"), {
      name: "ApiError",
      details: {
        code: "42703",
        message: "column notifications.admin_category does not exist",
      },
    });
    expect(
      getAdminNotificationsErrorMessage(schemaError),
    ).toContain("20261171000000_admin_notification_management.sql");

    const genericApiError = Object.assign(
      new Error("Unable to load Admin notifications."),
      {
        name: "ApiError",
        details: {
          statusCode: 503,
          error: "Service Unavailable",
        },
      },
    );
    expect(
      getAdminNotificationsErrorMessage(genericApiError),
    ).toBeNull();
  });
});
