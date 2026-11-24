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
  reviewCount: number;
  fromPrice: number | null;
  photoUrl: string | null;
  createdAt: string;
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
};
