import type { AdminPromotionInput } from "../lib/api";

export type PromotionType = "coupon" | "automatic";
export type PromotionDiscountType = "percentage" | "fixed_amount";
export type PromotionAudience = "all" | "new" | "existing";
export type PromotionStatus = "active" | "scheduled" | "expired" | "draft";
export type PromotionTab = "all" | Exclude<PromotionStatus, "draft">;

export type Promotion = {
  id: string;
  name: string;
  description: string;
  promotionType: PromotionType;
  couponCode: string | null;
  discountType: PromotionDiscountType;
  discountValue: number;
  overallUsageLimit?: number | null;
  perCustomerUsageLimit?: number | null;
  maximumDiscountCap?: number | null;
  targetAudience: PromotionAudience;
  startsAt: string;
  endsAt: string;
  isEnabled: boolean;
};

export type PromotionFormValues = {
  name: string;
  description: string;
  promotionType: PromotionType;
  couponCode: string;
  discountType: PromotionDiscountType;
  discountValue: string;
  overallUsageLimit: string;
  perCustomerUsageLimit: string;
  maximumDiscountCap: string;
  targetAudience: PromotionAudience;
  startsAt: string;
  endsAt: string;
  isEnabled: boolean;
};

export type PromotionFilters = {
  search: string;
  promotionType: PromotionType | "";
  discountType: PromotionDiscountType | "";
  targetAudience: PromotionAudience | "";
};

export const EMPTY_PROMOTION_FORM: PromotionFormValues = {
  name: "",
  description: "",
  promotionType: "coupon",
  couponCode: "",
  discountType: "percentage",
  discountValue: "",
  overallUsageLimit: "",
  perCustomerUsageLimit: "",
  maximumDiscountCap: "",
  targetAudience: "all",
  startsAt: "",
  endsAt: "",
  isEnabled: false,
};

export const EMPTY_PROMOTION_FILTERS: PromotionFilters = {
  search: "",
  promotionType: "",
  discountType: "",
  targetAudience: "",
};

export function getPromotionStatus(
  promotion: Pick<Promotion, "isEnabled" | "startsAt" | "endsAt">,
  now: Date = new Date(),
): PromotionStatus {
  const nowMs = now.getTime();
  const startsAt = Date.parse(promotion.startsAt);
  const endsAt = Date.parse(promotion.endsAt);

  if (Number.isFinite(endsAt) && nowMs >= endsAt) return "expired";
  if (!promotion.isEnabled) return "draft";
  if (Number.isFinite(startsAt) && nowMs < startsAt) return "scheduled";
  return "active";
}

export function getPromotionMetrics(
  promotions: Promotion[],
  now: Date = new Date(),
): Record<"total" | "active" | "scheduled" | "expired", number> {
  const metrics = {
    total: promotions.length,
    active: 0,
    scheduled: 0,
    expired: 0,
  };
  for (const promotion of promotions) {
    const status = getPromotionStatus(promotion, now);
    if (status !== "draft") metrics[status] += 1;
  }
  return metrics;
}

export function filterPromotions(
  promotions: Promotion[],
  tab: PromotionTab,
  filters: PromotionFilters,
  now: Date = new Date(),
): Promotion[] {
  const query = filters.search.trim().toLowerCase();
  return promotions.filter((promotion) => {
    const status = getPromotionStatus(promotion, now);
    if (tab !== "all" && status !== tab) return false;
    if (
      query &&
      !promotion.name.toLowerCase().includes(query) &&
      !(promotion.couponCode ?? "").toLowerCase().includes(query)
    ) {
      return false;
    }
    if (filters.promotionType && promotion.promotionType !== filters.promotionType) {
      return false;
    }
    if (filters.discountType && promotion.discountType !== filters.discountType) {
      return false;
    }
    if (filters.targetAudience && promotion.targetAudience !== filters.targetAudience) {
      return false;
    }
    return true;
  });
}

export function validatePromotionForm(
  values: PromotionFormValues,
): string | null {
  if (!values.name.trim()) return "Promotion name is required.";
  if (
    values.promotionType === "coupon" &&
    !/^[A-Za-z0-9-]+$/.test(values.couponCode.trim())
  ) {
    return "Enter a coupon code using only letters, numbers, and hyphens.";
  }

  const discountValue = Number(values.discountValue);
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    return "Discount value must be greater than zero.";
  }
  if (values.discountType === "percentage" && discountValue > 100) {
    return "Percentage discount cannot exceed 100%.";
  }
  for (const [label, value] of [
    ["Overall usage limit", values.overallUsageLimit],
    ["Per-customer usage limit", values.perCustomerUsageLimit],
  ] as const) {
    if (value.trim() && !/^[1-9]\d*$/.test(value.trim())) {
      return `${label} must be a whole number greater than zero, or left blank for unlimited.`;
    }
  }
  if (
    values.discountType === "percentage" &&
    values.maximumDiscountCap.trim()
  ) {
    const cap = Number(values.maximumDiscountCap);
    if (!Number.isFinite(cap) || cap <= 0) {
      return "Maximum discount cap must be an amount greater than zero, or left blank.";
    }
  }
  if (
    values.discountType === "fixed_amount" &&
    values.maximumDiscountCap.trim()
  ) {
    return "Maximum discount cap is only available for percentage discounts.";
  }
  if (
    !values.startsAt ||
    !values.endsAt ||
    !Number.isFinite(Date.parse(values.startsAt)) ||
    !Number.isFinite(Date.parse(values.endsAt))
  ) {
    return "Start and end date/time are required.";
  }
  if (Date.parse(values.startsAt) >= Date.parse(values.endsAt)) {
    return "End date/time must be after the start date/time.";
  }
  return null;
}

export function promotionFromForm(
  values: PromotionFormValues,
  id: string,
): Promotion {
  return {
    id,
    name: values.name.trim(),
    description: values.description.trim(),
    promotionType: values.promotionType,
    couponCode:
      values.promotionType === "coupon"
        ? values.couponCode.trim().toUpperCase()
        : null,
    discountType: values.discountType,
    discountValue: Number(values.discountValue),
    overallUsageLimit: values.overallUsageLimit.trim()
      ? Number(values.overallUsageLimit)
      : null,
    perCustomerUsageLimit: values.perCustomerUsageLimit.trim()
      ? Number(values.perCustomerUsageLimit)
      : null,
    maximumDiscountCap:
      values.discountType === "percentage" && values.maximumDiscountCap.trim()
        ? Number(values.maximumDiscountCap)
        : null,
    targetAudience: values.targetAudience,
    startsAt: new Date(values.startsAt).toISOString(),
    endsAt: new Date(values.endsAt).toISOString(),
    isEnabled: values.isEnabled,
  };
}

export function promotionInputFromForm(
  values: PromotionFormValues,
): AdminPromotionInput {
  const promotion = promotionFromForm(values, "");
  return {
    name: promotion.name,
    description: promotion.description || null,
    promotionType: promotion.promotionType,
    couponCode: promotion.couponCode,
    discountType: promotion.discountType,
    discountValue: promotion.discountValue,
    maximumDiscountCap: promotion.maximumDiscountCap ?? null,
    targetAudience: promotion.targetAudience,
    startsAt: promotion.startsAt,
    endsAt: promotion.endsAt,
    isEnabled: promotion.isEnabled,
    overallUsageLimit: promotion.overallUsageLimit ?? null,
    perCustomerUsageLimit: promotion.perCustomerUsageLimit ?? null,
  };
}

export function toDateTimeLocal(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}
