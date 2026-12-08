export type PaymentReturnPhase =
  | "loading"
  | "verifying"
  | "paid"
  | "pending"
  | "failed"
  | "cancelled"
  | "refunded";

/** Immediate post-Cashfree landing: show invoice loading before verify completes. */
export function initialPaymentReturnPhase(): PaymentReturnPhase {
  return "loading";
}

export function mapVerifiedPaymentStatus(input: {
  paymentStatus?: string | null;
  verified?: boolean;
  alreadyPaid?: boolean;
}): PaymentReturnPhase {
  if (input.verified || input.alreadyPaid || input.paymentStatus === "paid") {
    return "paid";
  }
  if (input.paymentStatus === "failed") return "failed";
  if (input.paymentStatus === "refunded") return "refunded";
  if (input.paymentStatus === "cancelled") return "cancelled";
  return "pending";
}

export function shouldRetryPaymentVerification(phase: PaymentReturnPhase): boolean {
  return phase === "pending" || phase === "verifying" || phase === "loading";
}

export function paymentReturnLoadingCopy(phase: PaymentReturnPhase): string {
  if (phase === "loading" || phase === "verifying") {
    return "Generating your invoice...";
  }
  if (phase === "pending") {
    return "Payment is still processing. Please keep this screen open.";
  }
  if (phase === "failed" || phase === "cancelled") {
    return "Payment was not completed. You can retry safely without creating a duplicate order.";
  }
  if (phase === "refunded") {
    return "This payment was refunded.";
  }
  return "Payment confirmed. Preparing your invoice...";
}

/**
 * Decide whether invoice generation UI may mark itself complete.
 * Never complete on unverified/pending/failed payments.
 */
export function canCompleteInvoiceGeneration(phase: PaymentReturnPhase): boolean {
  return phase === "paid";
}
