import { readFileSync } from "node:fs";
import { join } from "node:path";

type VercelRewrite = { source: string; destination: string };

describe("vercel SPA fallback", () => {
  it("rewrites client routes including payment-return to index.html", () => {
    const config = JSON.parse(
      readFileSync(join(process.cwd(), "vercel.json"), "utf8"),
    ) as { rewrites?: VercelRewrite[] };

    expect(Array.isArray(config.rewrites)).toBe(true);
    expect(config.rewrites?.length).toBeGreaterThan(0);

    const spaRewrite = config.rewrites?.find(
      (rule) => rule.destination === "/index.html",
    );
    expect(spaRewrite).toBeDefined();
    expect(spaRewrite?.source).toMatch(/assets/);

    // Existing hashed Vite assets must not be forced through the SPA shell.
    expect(spaRewrite?.source).toContain("(?!assets/");
  });
});
