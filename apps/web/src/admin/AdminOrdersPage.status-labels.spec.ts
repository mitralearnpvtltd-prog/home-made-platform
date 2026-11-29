import { describe, expect, it } from "vitest";
import {
  ALL_STATUSES,
  ORDER_PROGRESS_STAGES,
  ORDER_STATUS_LABELS,
  canConfirmAdminCodCollection,
  canCompleteAdminOrder,
  formatAdminOrderPaymentMethod,
} from "./AdminOrdersPage";

describe("AdminOrdersPage status labels", () => {
  it("maps confirmed status value to Accept label while preserving backend value", () => {
    expect(ALL_STATUSES).toContain("confirmed");
    expect(ORDER_STATUS_LABELS.confirmed).toBe("Accept");
  });

  it("keeps filter/status values unchanged and labels consistent", () => {
    expect(ALL_STATUSES).toEqual([
      "placed",
      "confirmed",
      "preparing",
      "ready_for_pickup",
      "completed",
      "cancelled",
    ]);
    expect(ORDER_STATUS_LABELS).toMatchObject({
      placed: "Placed",
      confirmed: "Accept",
      preparing: "Preparing",
      ready_for_pickup: "Ready for pickup",
      completed: "Completed",
      cancelled: "Cancelled",
    });
  });

  it("shows requested order progression labels in tracker stages", () => {
    expect(ORDER_PROGRESS_STAGES.map((s) => s.label)).toEqual([
      "Placed",
      "Accept",
      "Preparing",
      "Ready for pickup",
      "Completed",
    ]);
    expect(ORDER_PROGRESS_STAGES.map((s) => s.id)).toEqual([
      "placed",
      "confirmed",
      "preparing",
      "ready_for_pickup",
      "completed",
    ]);
  });
});

describe("AdminOrdersPage payment method labels", () => {
  it("maps known payment method values to display labels", () => {
    expect(formatAdminOrderPaymentMethod("phonepe")).toBe("PhonePe");
    expect(formatAdminOrderPaymentMethod("googlepay")).toBe("Google Pay");
    expect(formatAdminOrderPaymentMethod("paytm")).toBe("Paytm");
    expect(formatAdminOrderPaymentMethod("upi")).toBe("UPI");
    expect(formatAdminOrderPaymentMethod("netbanking")).toBe("Net Banking");
    expect(formatAdminOrderPaymentMethod("card")).toBe("Card");
    expect(formatAdminOrderPaymentMethod("cash_on_delivery")).toBe("Cash on Delivery");
  });

  it("does not guess specific UPI app when data only says UPI", () => {
    expect(formatAdminOrderPaymentMethod("UPI")).toBe("UPI");
    expect(formatAdminOrderPaymentMethod("upi_collect")).toBe("Unknown / Not available");
  });

  it("returns Unknown / Not available for missing or unknown payment methods", () => {
    expect(formatAdminOrderPaymentMethod(null)).toBe("Unknown / Not available");
    expect(formatAdminOrderPaymentMethod(undefined)).toBe("Unknown / Not available");
    expect(formatAdminOrderPaymentMethod("")).toBe("Unknown / Not available");
    expect(formatAdminOrderPaymentMethod("unknown_provider")).toBe("Unknown / Not available");
  });
});


describe("AdminOrdersPage COD collection eligibility", () => {
  it("shows confirm action only for pending COD orders that are not cancelled", () => {
    expect(
      canConfirmAdminCodCollection({
        paymentMethod: "cash_on_delivery",
        paymentStatus: "pending",
        status: "confirmed",
      }),
    ).toBe(true);
  });

  describe("AdminOrdersPage order completion eligibility", () => {
    it("allows completion only for ready-for-pickup orders", () => {
      expect(canCompleteAdminOrder({ status: "ready_for_pickup" })).toBe(true);
      expect(canCompleteAdminOrder({ status: "placed" })).toBe(false);
      expect(canCompleteAdminOrder({ status: "confirmed" })).toBe(false);
      expect(canCompleteAdminOrder({ status: "preparing" })).toBe(false);
      expect(canCompleteAdminOrder({ status: "completed" })).toBe(false);
      expect(canCompleteAdminOrder({ status: "cancelled" })).toBe(false);
    });
  });

  it("hides confirm action for cancelled, already collected, or non-COD orders", () => {
    expect(
      canConfirmAdminCodCollection({
        paymentMethod: "cash_on_delivery",
        paymentStatus: "pending",
        status: "cancelled",
      }),
    ).toBe(false);
    expect(
      canConfirmAdminCodCollection({
        paymentMethod: "cash_on_delivery",
        paymentStatus: "paid",
        status: "completed",
      }),
    ).toBe(false);
    expect(
      canConfirmAdminCodCollection({
        paymentMethod: "upi",
        paymentStatus: "pending",
        status: "confirmed",
      }),
    ).toBe(false);
  });
});
