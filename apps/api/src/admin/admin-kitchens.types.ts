import type {
  AdminKitchenSortField,
  AdminKitchenSortOrder,
} from './dto/list-admin-kitchens.query.dto';

export type AdminKitchenListItemDto = {
  id: string;
  kitchenName: string;
  cookId: string;
  chefName: string;
  isVerified: boolean;
  hasMenu: boolean;
  isVegetarian: boolean | null;
  rating: number | null;
  adminRating: number | null;
  reviewCount: number;
  fromPrice: number | null;
  photoUrl: string | null;
  createdAt: string;
  tagline: string | null;
  description: string | null;
  foodCategories: string[];
  availabilityStart: string | null;
  availabilityEnd: string | null;
  isActive: boolean;
  archivedAt: string | null;
  /** Present when atomic photo-claim create detected an idempotent retry. */
  alreadyCreated?: boolean;
};

export type AdminKitchenListResponseDto = {
  items: AdminKitchenListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminKitchenSortField;
  order: AdminKitchenSortOrder;
};

export type AdminKitchenListQuery = {
  q?: string;
  verified?: boolean;
  page: number;
  pageSize: number;
  sort: AdminKitchenSortField;
  order: AdminKitchenSortOrder;
};

/** Result of POST /admin/kitchens/upload-photo (no credentials). */
export type AdminKitchenPhotoUploadResultDto = {
  photoUrl: string;
  storagePath: string;
  bucket: string;
  uploadToken: string;
  expiresAt: string;
};

export type AdminKitchenPhotoCleanupRetryResultDto = {
  recovered: {
    expiredActiveMovedToCleanupPending: number;
    expiredClaimsMovedToCleanupPending: number;
  };
  processed: number;
  cleaned: number;
  retryableFailures: number;
  items: Array<{ storagePath: string; status: 'cleaned' | 'retryable' }>;
};

export type DeleteAdminKitchenResultDto = {
  action: 'archived' | 'deleted';
  kitchenId: string;
  kitchenName: string;
};
