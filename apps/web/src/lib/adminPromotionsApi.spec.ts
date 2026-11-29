import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Admin promotions API client contract", () => {
  const apiSource = readFileSync(resolve(__dirname, "api.ts"), "utf8");

  function functionSource(name: string): string {
    const start = apiSource.indexOf(`export function ${name}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    const end = apiSource.indexOf("\nexport ", start + 1);
    return apiSource.slice(start, end < 0 ? undefined : end);
  }

  it("uses authenticated list and metrics endpoints with server-side filters", () => {
    const listParams = apiSource.slice(
      apiSource.indexOf("function adminPromotionSearchParams("),
      apiSource.indexOf("\nexport function getAdminPromotionMetrics("),
    );
    expect(listParams).toContain('search.set("search", params.search.trim())');
    expect(listParams).toContain('search.set("status", params.status)');
    expect(listParams).toContain('search.set("promotionType", params.promotionType)');
    expect(listParams).toContain('search.set("discountType", params.discountType)');
    expect(listParams).toContain('search.set("targetAudience", params.targetAudience)');

    expect(functionSource("getAdminPromotionMetrics")).toMatch(
      /"\/admin\/promotions\/metrics"[\s\S]*auth: true/,
    );
    expect(functionSource("listAdminPromotions")).toMatch(
      /`\/admin\/promotions\$\{query \? `\?\$\{query\}` : ""\}`[\s\S]*auth: true/,
    );
  });

  it("routes every write action through the authenticated admin API", () => {
    expect(functionSource("createAdminPromotion")).toMatch(
      /"\/admin\/promotions"[\s\S]*method: "POST"[\s\S]*auth: true/,
    );
    expect(functionSource("updateAdminPromotion")).toMatch(
      /\/admin\/promotions\/\$\{encodeURIComponent\(promotionId\)\}[\s\S]*method: "PATCH"[\s\S]*auth: true/,
    );
    for (const [name, action] of [
      ["enableAdminPromotion", "enable"],
      ["disableAdminPromotion", "disable"],
      ["archiveAdminPromotion", "archive"],
    ]) {
      const source = functionSource(name);
      expect(source).toContain(
        `/admin/promotions/\${encodeURIComponent(promotionId)}/${action}`,
      );
      expect(source).toContain('{ method: "POST", auth: true }');
    }
    expect(apiSource).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
  });
});
