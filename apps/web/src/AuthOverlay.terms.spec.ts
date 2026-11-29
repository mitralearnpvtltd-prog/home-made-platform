import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const source = readFileSync(resolve(__dirname, "AuthOverlay.tsx"), "utf8");
const apiSource = readFileSync(resolve(__dirname, "lib/api.ts"), "utf8");

describe("customer registration terms acceptance", () => {
  it("accepts terms by continuing without requiring a checkbox", () => {
    expect(source).not.toContain('type="checkbox"');
    expect(source).not.toContain("termsAccepted &&");
    expect(source).toContain("nameOk && phoneOk && emailOk && termsVersion !== null");
    expect(source).toContain("<LegalLinks className=\"lp-login-legal lp-register-legal\" />");
    expect(source).toContain("By continuing, you agree to our");
    expect(source).toContain("Terms of service");
    expect(source).toContain("Privacy policy");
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

  it("offers login when registration details are already in use", () => {
    expect(source).toContain(
      'const REGISTRATION_DETAILS_CONFLICT =\n  "Unable to complete registration with the supplied details.";',
    );
    expect(source).toContain(
      'const REGISTRATION_DETAILS_CONFLICT_MESSAGE =\n  "This account is already registered. Please log in.";'
    );
    expect(source).toContain("isRegisterOtp && otpMessage === REGISTRATION_DETAILS_CONFLICT");
    expect(source).toContain("? REGISTRATION_DETAILS_CONFLICT_MESSAGE");
    expect(source).toContain(": otpMessage || \"That OTP isn’t correct.");
    expect(source).toContain("Already have an account?");
    expect(source).toContain("onClick={() => navigate(PATHS.login)}");
  });
});
