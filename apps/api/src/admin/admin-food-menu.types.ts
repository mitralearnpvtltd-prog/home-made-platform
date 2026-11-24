export type AdminFoodMenuMetricsDto = {
  totalFoodItems: number;
  availableItems: number;
  outOfStock: number;
  /**
   * Always null in Phase 1 — dish moderation/approval is not implemented.
   * Do not infer from is_available.
   */
  pendingApproval: null;
  pendingApprovalNote: string;
};

export type AdminFoodCategoryDto = {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
};

export type AdminFoodItemListItemDto = {
  id: string;
  code: string | null;
  name: string;
  description: string | null;
  price: number;
  spiceLevel: string | null;
  isAvailable: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  category: AdminFoodCategoryDto | null;
  kitchenId: string;
  kitchenName: string;
  cookId: string;
  chefName: string;
  /** First gallery image URL when present; otherwise null (UI shows placeholder). */
  imageUrl: string | null;
};

export type AdminFoodItemListResponseDto = {
  items: AdminFoodItemListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type AdminFoodItemDetailDto = AdminFoodItemListItemDto & {
  allergens: string[];
  tags: string[];
  ingredients: string[];
  images: Array<{
    id: string;
    url: string;
    imageKind: string;
    label: string | null;
    sortOrder: number;
  }>;
};
