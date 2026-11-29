import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = readFileSync(resolve(__dirname, "AuthOverlay.tsx"), "utf8");
const apiSource = readFileSync(resolve(__dirname, "lib/api.ts"), "utf8");

describe("customer registration terms acceptance", () => {
  it("requires an explicit checkbox before requesting registration OTP", () => {
    expect(source).toContain('type="checkbox"');
    expect(source).toContain("required");
    expect(source).toContain("checked={termsAccepted}");
    expect(source).toContain("emailOk && termsAccepted");
  });

  it("submits the accepted current terms version with registration", () => {
    expect(source).not.toContain("CUSTOMER_TERMS_VERSION");
    expect(source).toContain("getCustomerTermsVersion()");
    expect(source).toContain("termsVersion,");
    expect(source).toContain("termsAccepted: true");
    expect(apiSource).toContain(
      'apiRequest<{ termsVersion: string }>("/auth/customer-terms-version")',
    );
  });
});
