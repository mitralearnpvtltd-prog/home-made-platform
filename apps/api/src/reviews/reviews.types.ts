import type { ReviewType } from './dto/reviews.dto';

export type ReviewPublicItem = {
  id: string;
  type: ReviewType;
  targetType: string;
  orderId: string;
  rating: number;
  body: string | null;
  authorDisplayName: string;
  reviewedAt: string;
};

export type ReviewAdminPage = {
  items: Record<string, unknown>[];
  pageSize: number;
  nextCursor: string | null;
  hasMore: boolean;
};

export type ReviewAdminReportsPage = {
  items: Record<string, unknown>[];
  page: number;
  pageSize: number;
  total: number;
};
