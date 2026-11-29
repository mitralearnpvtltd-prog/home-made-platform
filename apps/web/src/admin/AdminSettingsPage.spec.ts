import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Admin Settings notification toggles", () => {
  const page = readFileSync(resolve(__dirname, "AdminSettingsPage.tsx"), "utf8");
  const styles = readFileSync(
    resolve(__dirname, "../styles/admin.css"),
    "utf8",
  );

  it("renders all eight notification preferences as controlled toggles", () => {
    const notificationSection = page.slice(
      page.indexOf('title="Notification Preferences"'),
      page.indexOf('title="Delivery Preferences"'),
    );

    expect(notificationSection).toContain('variant="toggle"');
    expect(notificationSection).toContain("checked={notifications[key]}");
    expect(notificationSection).toContain("setNotifications");
    expect(notificationSection).toContain("Save Notification Preferences");

    for (const label of [
      "New Order",
      "Home Chef",
      "Delivery Partner",
      "Payment",
      "Customer",
      "Complaints & Support",
      "Promotions",
      "System Updates",
    ]) {
      expect(page).toContain(`label: "${label}"`);
    }
  });

  it("styles only notification preference switches as compact maroon toggles", () => {
    expect(page.match(/variant="toggle"/g)).toHaveLength(1);
    expect(styles).toContain(".ad-settings__switch-row--toggle");
    expect(styles).toContain(".ad-settings__switch-row input.is-toggle:checked");
    expect(styles).toContain("background: #4b1728;");
    expect(styles).toContain("background: #d5d3d5;");
    expect(styles).toContain("background: #fff;");
    expect(styles).toContain("transition: transform 160ms ease;");

    const deliverySection = page.slice(page.indexOf('title="Delivery Preferences"'));
    expect(deliverySection).not.toContain('variant="toggle"');
  });

  it("uses equal desktop card tracks and a full-width single-column mobile layout", () => {
    const gridRule = styles.match(/\.ad-settings__grid\s*\{([^}]+)\}/)?.[1];
    const cardRule = styles.match(/\.ad-settings__card\s*\{([^}]+)\}/)?.[1];
    const formRule = styles.match(/\.ad-settings__form\s*\{([^}]+)\}/)?.[1];

    expect(gridRule).toContain("grid-template-columns: repeat(2, minmax(0, 1fr))");
    expect(gridRule).toContain("grid-auto-rows: 1fr");
    expect(gridRule).toContain("align-items: stretch");
    expect(cardRule).toContain("height: 100%");
    expect(cardRule).toContain("display: flex");
    expect(formRule).toContain("flex: 1 1 auto");
    expect(styles).toContain(".ad-settings__form > .ad-btn");
    expect(styles).toMatch(
      /@media \(max-width: 900px\)\s*\{[\s\S]*?\.ad-settings__grid\s*\{[\s\S]*?grid-template-columns: 1fr;/,
    );
    expect(styles).toMatch(
      /@media \(max-width: 560px\)\s*\{[\s\S]*?\.ad-settings__card\s*\{[\s\S]*?padding: 0\.8rem;/,
    );
  });
});
