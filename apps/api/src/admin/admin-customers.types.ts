import type {
  AdminCustomerSortField,
  AdminCustomerSortOrder,
} from './dto/list-admin-customers.query.dto';

export type AdminCustomerListItemDto = {
  id: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
  createdAt: string;
  totalOrders: number;
  completedOrders: number;
  lastOrderAt: string | null;
};

export type AdminCustomerListResponseDto = {
  items: AdminCustomerListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminCustomerSortField;
  order: AdminCustomerSortOrder;
};

export type AdminCustomerListQuery = {
  name?: string;
  phone?: string;
  registeredFrom?: string;
  registeredTo?: string;
  lastOrderFrom?: string;
  lastOrderTo?: string;
  minCompletedOrders?: number;
  page: number;
  pageSize: number;
  sort: AdminCustomerSortField;
  order: AdminCustomerSortOrder;
};

export type AdminCustomerRecentOrderDto = {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  total: number;
  currency: string;
  pickupStopName: string | null;
  kitchenName: string | null;
  createdAt: string;
};

export type AdminCustomerDetailDto = {
  id: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
  createdAt: string;
  orderSummary: {
    totalOrders: number;
    completedOrders: number;
    lastOrderAt: string | null;
  };
  recentOrders: AdminCustomerRecentOrderDto[];
};
