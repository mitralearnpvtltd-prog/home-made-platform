import type {
  AdminDeliveryPartnerSortField,
  AdminDeliveryPartnerSortOrder,
  AdminDeliveryPartnerStatus,
} from './dto/list-admin-delivery-partners.query.dto';

export type AdminDeliveryPartnerCurrentDeliveryDto = {
  assignmentId: string;
  orderId: string;
  orderNumber: string | null;
};

export type AdminDeliveryPartnerListItemDto = {
  id: string;
  displayName: string;
  status: AdminDeliveryPartnerStatus;
  phone: string | null;
  createdAt: string;
  currentDelivery: AdminDeliveryPartnerCurrentDeliveryDto | null;
};

export type AdminDeliveryPartnerListResponseDto = {
  items: AdminDeliveryPartnerListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminDeliveryPartnerSortField;
  order: AdminDeliveryPartnerSortOrder;
};

export type AdminDeliveryPartnerListQuery = {
  q?: string;
  status?: AdminDeliveryPartnerStatus;
  currentlyDelivering: boolean;
  page: number;
  pageSize: number;
  sort: AdminDeliveryPartnerSortField;
  order: AdminDeliveryPartnerSortOrder;
};
