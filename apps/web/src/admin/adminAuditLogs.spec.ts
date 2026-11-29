import {
  ADMIN_AUDIT_TABS,
  buildAdminAuditLogsQuery,
  formatAdminAuditLabel,
} from "./adminAuditLogs";
import { adminPathPermissions, flattenAdminNav } from "./adminNav";
import { PATHS } from "../navigation";

describe("Admin Audit Logs helpers", () => {
  it("uses the backend category for each requested activity tab", () => {
    expect(ADMIN_AUDIT_TABS.map((tab) => tab.id)).toEqual([
      "all",
      "login_security",
      "user_management",
      "order_activities",
    ]);
  });

  it("omits empty filters and trims text searches when building an API query", () => {
    expect(
      buildAdminAuditLogsQuery(
        "user_management",
        {
          adminName: "  Alex Admin ",
          activity: " ",
          module: "",
          status: "",
          from: "",
          to: "",
        },
        2,
        50,
      ),
    ).toEqual({
      category: "user_management",
      adminName: "Alex Admin",
      activity: undefined,
      module: undefined,
      status: undefined,
      from: undefined,
      to: undefined,
      page: 2,
      pageSize: 50,
    });
  });

  it("passes the selected activity, module, status and date filters to the API", () => {
    expect(
      buildAdminAuditLogsQuery(
        "all",
        {
          adminName: "Morgan",
          activity: "permission update",
          module: "settings_security",
          status: "failed",
          from: "2026-03-01",
          to: "2026-03-15",
        },
        1,
        50,
      ),
    ).toEqual({
      category: "all",
      adminName: "Morgan",
      activity: "permission update",
      module: "settings_security",
      status: "failed",
      from: "2026-03-01",
      to: "2026-03-15",
      page: 1,
      pageSize: 50,
    });
  });

  it("formats action and module codes for readable table labels", () => {
    expect(formatAdminAuditLabel("role_permissions.updated")).toBe(
      "Role Permissions Updated",
    );
    expect(formatAdminAuditLabel("settings_security")).toBe(
      "Settings Security",
    );
  });

  it("keeps the existing Audit Logs permission and live navigation entry", () => {
    expect(adminPathPermissions(PATHS.adminAuditLogs)).toEqual([
      "settings_security.audit_logs",
    ]);
    expect(
      flattenAdminNav().find((item) => item.path === PATHS.adminAuditLogs)
        ?.dataSource,
    ).toBe("live");
  });
});
