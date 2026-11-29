import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Admin Users API client contracts", () => {
  const api = readFileSync(resolve(__dirname, "api.ts"), "utf8");

  function sourceFor(name: string): string {
    const start = api.indexOf(`export function ${name}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    const end = api.indexOf("\nexport ", start + 1);
    return api.slice(start, end < 0 ? undefined : end);
  }

  it("uses authenticated backend endpoints for user creation, role assignment, and permission history", () => {
    expect(sourceFor("listAdminUsers")).toMatch(/\/admin\/users[\s\S]*auth: true/);
    expect(sourceFor("createAdminUser")).toMatch(/\/admin\/users[\s\S]*method: "POST"[\s\S]*auth: true/);
    expect(sourceFor("assignAdminUserRole")).toMatch(/method: "POST"[\s\S]*auth: true/);
    expect(sourceFor("getAdminRolePermissions")).toMatch(/\/admin\/roles\/permissions[\s\S]*auth: true/);
    expect(sourceFor("saveAdminRolePermissions")).toMatch(/method: "PUT"[\s\S]*auth: true/);
    expect(sourceFor("listAdminPermissionHistory")).toMatch(/permissions\/history[\s\S]*auth: true/);
    expect(api).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
  });
});
