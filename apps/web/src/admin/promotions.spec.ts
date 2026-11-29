import { describe, expect, it } from "@jest/globals";
import {
  EMPTY_PROMOTION_FILTERS,
  filterPromotions,
  getPromotionMetrics,
  getPromotionStatus,
  promotionFromForm,
  promotionInputFromForm,
  validatePromotionForm,
  type Promotion,
  type PromotionFormValues,
} from "./promotions";

const NOW = new Date("2026-11-26T12:00:00.000Z");
const rows: Promotion[] = [
  {
    id: "active",
    name: "Lunch Special",
    description: "",
    promotionType: "coupon",
    couponCode: "LUNCH-10",
    discountType: "percentage",
    discountValue: 10,
    targetAudience: "all",
    startsAt: "2026-11-25T00:00:00.000Z",
    endsAt: "2026-11-27T00:00:00.000Z",
    isEnabled: true,
  },
  {
    id: "scheduled",
    name: "Welcome",
    description: "",
    promotionType: "automatic",
    couponCode: null,
    discountType: "fixed_amount",
    discountValue: 50,
    targetAudience: "new",
    startsAt: "2026-11-27T00:00:00.000Z",
    endsAt: "2026-12-01T00:00:00.000Z",
    isEnabled: true,
  },
  {
    id: "expired",
    name: "Old Deal",
    description: "",
    promotionType: "coupon",
    couponCode: "OLD-5",
    discountType: "fixed_amount",
    discountValue: 5,
    targetAudience: "existing",
    startsAt: "2026-11-01T00:00:00.000Z",
    endsAt: "2026-11-26T12:00:00.000Z",
    isEnabled: true,
  },
  {
    id: "draft",
    name: "Disabled",
    description: "",
    promotionType: "automatic",
    couponCode: null,
    discountType: "percentage",
    discountValue: 5,
    targetAudience: "all",
    startsAt: "2026-11-27T00:00:00.000Z",
    endsAt: "2026-12-01T00:00:00.000Z",
    isEnabled: false,
  },
];

const validForm: PromotionFormValues = {
  name: "New Deal",
  description: "Sample",
  promotionType: "coupon",
  couponCode: " deal-10 ",
  discountType: "percentage",
  discountValue: "10",
  overallUsageLimit: "",
  perCustomerUsageLimit: "",
  maximumDiscountCap: "",
  targetAudience: "new",
  startsAt: "2026-11-27T09:00",
  endsAt: "2026-11-28T09:00",
  isEnabled: true,
};

describe("Promotions page local behavior", () => {
  it("classifies start-inclusive and end-exclusive status", () => {
    expect(getPromotionStatus(rows[0]!, NOW)).toBe("active");
    expect(
      getPromotionStatus(
        { ...rows[0]!, startsAt: NOW.toISOString() },
        NOW,
      ),
    ).toBe("active");
    expect(getPromotionStatus(rows[1]!, NOW)).toBe("scheduled");
    expect(getPromotionStatus(rows[2]!, NOW)).toBe("expired");
    expect(getPromotionStatus(rows[3]!, NOW)).toBe("draft");
  });

  it("calculates KPIs including drafts in Total but excluding them from status counts", () => {
    expect(getPromotionMetrics(rows, NOW)).toEqual({
      total: 4,
      active: 1,
      scheduled: 1,
      expired: 1,
    });
  });

  it("filters tabs and searches both names and coupon codes", () => {
    expect(
      filterPromotions(rows, "active", EMPTY_PROMOTION_FILTERS, NOW).map((row) => row.id),
    ).toEqual(["active"]);
    expect(
      filterPromotions(rows, "all", EMPTY_PROMOTION_FILTERS, NOW).map((row) => row.id),
    ).toEqual(["active", "scheduled", "expired", "draft"]);
    expect(
      filterPromotions(
        rows,
        "all",
        { ...EMPTY_PROMOTION_FILTERS, search: "lunch-10" },
        NOW,
      ).map((row) => row.id),
    ).toEqual(["active"]);
    expect(
      filterPromotions(
        rows,
        "all",
        { ...EMPTY_PROMOTION_FILTERS, search: "welcome" },
        NOW,
      ).map((row) => row.id),
    ).toEqual(["scheduled"]);
  });

  it("combines promotion, discount, and audience filters", () => {
    expect(
      filterPromotions(
        rows,
        "all",
        {
          search: "",
          promotionType: "automatic",
          discountType: "fixed_amount",
          targetAudience: "new",
        },
        NOW,
      ).map((row) => row.id),
    ).toEqual(["scheduled"]);
  });

  it("validates coupon code, discount, and date range", () => {
    expect(validatePromotionForm(validForm)).toBeNull();
    expect(validatePromotionForm({ ...validForm, couponCode: "bad code" }))
      .toContain("letters, numbers, and hyphens");
    expect(validatePromotionForm({ ...validForm, discountValue: "101" }))
      .toContain("cannot exceed 100%");
    expect(validatePromotionForm({ ...validForm, endsAt: validForm.startsAt }))
      .toContain("End date/time");
  });

  it("allows blank usage limits and validates configured limits as positive whole numbers", () => {
    expect(validatePromotionForm(validForm)).toBeNull();
    expect(validatePromotionForm({ ...validForm, overallUsageLimit: "1" })).toBeNull();
    expect(validatePromotionForm({ ...validForm, perCustomerUsageLimit: "3" })).toBeNull();
    for (const value of ["0", "-1", "1.5", "abc"]) {
      expect(
        validatePromotionForm({ ...validForm, overallUsageLimit: value }),
      ).toContain("Overall usage limit must be a whole number greater than zero");
      expect(
        validatePromotionForm({ ...validForm, perCustomerUsageLimit: value }),
      ).toContain("Per-customer usage limit must be a whole number greater than zero");
    }
  });

  it("validates a positive percentage cap and omits it for fixed discounts", () => {
    expect(
      validatePromotionForm({ ...validForm, maximumDiscountCap: "50.25" }),
    ).toBeNull();
    expect(
      validatePromotionForm({ ...validForm, maximumDiscountCap: "0" }),
    ).toContain("Maximum discount cap must be an amount greater than zero");

    const fixed = {
      ...validForm,
      discountType: "fixed_amount" as const,
      maximumDiscountCap: "",
    };
    expect(validatePromotionForm(fixed)).toBeNull();
    expect(promotionFromForm(fixed, "fixed").maximumDiscountCap).toBeNull();
    expect(
      validatePromotionForm({ ...fixed, maximumDiscountCap: "20" }),
    ).toContain("only available for percentage discounts");
  });

  it("stores blank limits as unlimited and restores configured values in edits", () => {
    const unlimited = promotionFromForm(validForm, "unlimited");
    expect(unlimited.overallUsageLimit).toBeNull();
    expect(unlimited.perCustomerUsageLimit).toBeNull();
    expect(
      promotionFromForm(
        {
          ...validForm,
          overallUsageLimit: "100",
          perCustomerUsageLimit: "2",
          maximumDiscountCap: "75.50",
        },
        "limited",
      ),
    ).toMatchObject({
      overallUsageLimit: 100,
      perCustomerUsageLimit: 2,
      maximumDiscountCap: 75.5,
    });
  });

  it("allows automatic promotions without a coupon and normalizes coupon codes", () => {
    const automatic = { ...validForm, promotionType: "automatic" as const };
    expect(validatePromotionForm(automatic)).toBeNull();
    expect(promotionFromForm(validForm, "created").couponCode).toBe("DEAL-10");
    expect(promotionFromForm(automatic, "automatic").couponCode).toBeNull();
  });

  it("builds the backend mutation payload with normalized and unlimited values", () => {
    expect(
      promotionInputFromForm({
        ...validForm,
        name: "  New Deal  ",
        description: "  ",
      }),
    ).toMatchObject({
      name: "New Deal",
      description: null,
      couponCode: "DEAL-10",
      discountValue: 10,
      maximumDiscountCap: null,
      overallUsageLimit: null,
      perCustomerUsageLimit: null,
      promotionType: "coupon",
    });

    expect(
      promotionInputFromForm({
        ...validForm,
        promotionType: "automatic",
        couponCode: "",
        overallUsageLimit: "100",
        perCustomerUsageLimit: "2",
        maximumDiscountCap: "75.50",
      }),
    ).toMatchObject({
      couponCode: null,
      overallUsageLimit: 100,
      perCustomerUsageLimit: 2,
      maximumDiscountCap: 75.5,
    });
  });

});
