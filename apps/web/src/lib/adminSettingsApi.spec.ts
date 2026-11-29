import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Admin Settings API integration", () => {
  const api = readFileSync(resolve(__dirname, "api.ts"), "utf8");
  const app = readFileSync(
    resolve(__dirname, "../admin/AdminApp.tsx"),
    "utf8",
  );
  const page = readFileSync(
    resolve(__dirname, "../admin/AdminSettingsPage.tsx"),
    "utf8",
  );

  function functionSource(name: string): string {
    const start = api.indexOf(`export function ${name}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    const end = api.indexOf("\nexport ", start + 1);
    return api.slice(start, end < 0 ? undefined : end);
  }

  it("uses the authenticated backend Settings endpoints", () => {
    const reads = [
      ["getAdminGeneralSettings", "/admin/settings/general"],
      ["getAdminAccountSettings", "/admin/settings/account"],
      [
        "getAdminNotificationPreferences",
        "/admin/settings/notification-preferences",
      ],
      ["getAdminDeliveryPreferences", "/admin/settings/delivery-preferences"],
    ] as const;
    for (const [name, endpoint] of reads) {
      expect(functionSource(name)).toContain(endpoint);
      expect(functionSource(name)).toContain('method: "GET"');
      expect(functionSource(name)).toContain("auth: true");
    }

    const updates = [
      ["updateAdminGeneralSettings", "/admin/settings/general"],
      ["updateAdminAccountName", "/admin/settings/account"],
      [
        "updateAdminNotificationPreferences",
        "/admin/settings/notification-preferences",
      ],
      ["updateAdminDeliveryPreferences", "/admin/settings/delivery-preferences"],
    ] as const;
    for (const [name, endpoint] of updates) {
      const source = functionSource(name);
      expect(source).toContain(endpoint);
      expect(source).toContain("updateAdminSettings");
    }
    expect(api).toContain('method: "PATCH"');
    expect(api).toContain('auth: true');
  });

  it("reads the audit outcome header and distinguishes missing status", () => {
    expect(api).toContain('response.headers.get("X-Admin-Audit-Outcome")');
    expect(api).toContain('let auditOutcome: AdminSettingsAuditOutcome = "unknown"');
    expect(api).toMatch(
      /"persisted"\s*\|\s*"not-persisted"\s*\|\s*"unknown"/,
    );
  });

  it("routes Settings to the dedicated page under the existing permission gate", () => {
    expect(app).toContain('if (path === PATHS.adminSettings)');
    expect(app).toContain("<AdminSettingsPage />");
    expect(app).toContain("<AdminGate path={path}>");
    expect(app).toContain("hasAdminPathPermission(path, permissions)");
  });

  it("shows all requested settings without logo or photo controls and labels delivery as saved-only", () => {
    for (const label of [
      "Website Name",
      "Business Email",
      "Contact Number",
      "Business Address",
      "Admin Name",
      "Email Address",
      "Mobile Number",
      "New Order",
      "Home Chef",
      "Delivery Partner",
      "Payment",
      "Customer",
      "Complaints & Support",
      "Promotions",
      "System Updates",
      "In-App",
      "Desktop / Browser",
      "Mobile Push",
      "Email",
    ]) {
      expect(page).toContain(label);
    }
    expect(page).toContain(
      "Unavailable until a secure password-change flow is implemented.",
    );
    expect(page).toMatch(/Channel integrations are not\s+available yet\./);
    expect(page).not.toContain("Upload Logo");
    expect(page).not.toContain("Profile Photo");
  });
});
