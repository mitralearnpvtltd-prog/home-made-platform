import { describe, expect, it } from "vitest";
import {
  canCompleteDeliveryAssignment,
  canConfirmDeliveryCodCollection,
} from "./DeliveryOrdersPage";

describe("DeliveryOrdersPage COD collection eligibility", () => {
  it("shows confirm action only for assigned rider eligible COD pending orders", () => {
    expect(
      canConfirmDeliveryCodCollection({
        paymentMethod: "cash_on_delivery",
        paymentStatus: "pending",
        orderStatus: "confirmed",
      }),
    ).toBe(true);
  });

  describe("DeliveryOrdersPage delivery completion eligibility", () => {
    it("allows only active assignments to be completed", () => {
      expect(canCompleteDeliveryAssignment({ assignmentStatus: "active" })).toBe(true);
      expect(canCompleteDeliveryAssignment({ assignmentStatus: "completed" })).toBe(false);
      expect(canCompleteDeliveryAssignment({ assignmentStatus: "reassigned" })).toBe(false);
      expect(canCompleteDeliveryAssignment({ assignmentStatus: "cancelled" })).toBe(false);
    });
  });

  it("hides confirm action for cancelled, already collected, or non-COD orders", () => {
    expect(
      canConfirmDeliveryCodCollection({
        paymentMethod: "cash_on_delivery",
        paymentStatus: "pending",
        orderStatus: "cancelled",
      }),
    ).toBe(false);
    expect(
      canConfirmDeliveryCodCollection({
        paymentMethod: "cash_on_delivery",
        paymentStatus: "paid",
        orderStatus: "completed",
      }),
    ).toBe(false);
    expect(
      canConfirmDeliveryCodCollection({
        paymentMethod: "card",
        paymentStatus: "pending",
        orderStatus: "confirmed",
      }),
    ).toBe(false);
  });
});
