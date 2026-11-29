export type AdminPromotionType = 'coupon' | 'automatic';
export type AdminPromotionDiscountType = 'percentage' | 'fixed_amount';
export type AdminPromotionAudience = 'all' | 'new' | 'existing';
export type AdminPromotionStatus =
  | 'active'
  | 'scheduled'
  | 'expired'
  | 'draft'
  | 'archived';

export type AdminPromotionCodeHistoryItem = {
  code: string;
  createdAt: string;
  retiredAt: string | null;
};

export type AdminPromotionDto = {
  id: string;
  name: string;
  description: string | null;
  promotionType: AdminPromotionType;
  couponCode: string | null;
  couponCodeHistory: AdminPromotionCodeHistoryItem[];
  discountType: AdminPromotionDiscountType;
  discountValue: number;
  maximumDiscountCap: number | null;
  targetAudience: AdminPromotionAudience;
  startsAt: string;
  endsAt: string;
  isEnabled: boolean;
  overallUsageLimit: number | null;
  perCustomerUsageLimit: number | null;
  archivedAt: string | null;
  status: AdminPromotionStatus;
  createdAt: string;
  updatedAt: string;
};

export type AdminPromotionListResponseDto = {
  items: AdminPromotionDto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type AdminPromotionMetricsDto = {
  total: number;
  active: number;
  scheduled: number;
  expired: number;
};
