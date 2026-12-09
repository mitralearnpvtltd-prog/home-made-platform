import {
  canCompleteInvoiceGeneration,
  initialPaymentReturnPhase,
  mapVerifiedPaymentStatus,
  paymentReturnLoadingCopy,
  shouldRetryPaymentVerification,
} from "./paymentReturnFlow";

describe("paymentReturnFlow", () => {
  it("starts on the invoice loading phase immediately after Cashfree return", () => {
    expect(initialPaymentReturnPhase()).toBe("loading");
    expect(paymentReturnLoadingCopy("loading")).toMatch(/Generating your invoice/i);
    expect(canCompleteInvoiceGeneration("loading")).toBe(false);
  });

  it("maps verify results without marking unpaid states complete", () => {
    expect(
      mapVerifiedPaymentStatus({ paymentStatus: "paid", verified: true }),
    ).toBe("paid");
    expect(mapVerifiedPaymentStatus({ alreadyPaid: true })).toBe("paid");
    expect(
      mapVerifiedPaymentStatus({ paymentStatus: "pending", verified: true }),
    ).toBe("pending");
    expect(mapVerifiedPaymentStatus({ paymentStatus: "failed" })).toBe("failed");
    expect(mapVerifiedPaymentStatus({ paymentStatus: "pending" })).toBe("pending");
    expect(canCompleteInvoiceGeneration("pending")).toBe(false);
    expect(canCompleteInvoiceGeneration("failed")).toBe(false);
    expect(canCompleteInvoiceGeneration("paid")).toBe(true);
  });

  it("keeps retrying while payment is still settling", () => {
    expect(shouldRetryPaymentVerification("loading")).toBe(true);
    expect(shouldRetryPaymentVerification("verifying")).toBe(true);
    expect(shouldRetryPaymentVerification("pending")).toBe(true);
    expect(shouldRetryPaymentVerification("paid")).toBe(false);
    expect(shouldRetryPaymentVerification("cancelled")).toBe(false);
  });
});
