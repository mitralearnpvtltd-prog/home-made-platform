import type {
  AdminOrderSortField,
  AdminOrderSortOrder,
  AdminOrderStatus,
  AdminPaymentMethodFilter,
  AdminPaymentStatus,
} from './dto/list-admin-orders.query.dto';

export type AdminOrderCustomerDto = {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminOrderItemDto = {
  id: string;
  dishId: string | null;
  dishCode: string;
  dishName: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
};

export type AdminOrderPriority = 'high' | 'medium' | 'low';

export type AdminOrderListItemDto = {
  id: string;
  orderNumber: string;
  status: AdminOrderStatus;
  paymentStatus: AdminPaymentStatus;
  /**
   * Waiting-time priority from created_at vs server now.
   * Null for completed/cancelled (no delivery priority).
   */
  priority: AdminOrderPriority | null;
  /** Present only when Cashfree payment refs exist on the order. */
  paymentProvider: 'cashfree' | null;
  /** Raw payment method when known from stored payment data; null/unknown otherwise. */
  paymentMethod: string | null;
  total: number;
  currency: string;
  collectorName: string;
  kitchenId: string;
  kitchenName: string | null;
  pickupStopName: string;
  /** Journey / bus snapshots for Passenger Orders (read-only). */
  journeyFrom: string | null;
  journeyTo: string | null;
  busNumber: string | null;
  customer: AdminOrderCustomerDto | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminOrderDetailDto = {
  id: string;
  orderNumber: string;
  status: AdminOrderStatus;
  paymentStatus: AdminPaymentStatus;
  /** Waiting-time priority; null for completed/cancelled. */
  priority: AdminOrderPriority | null;
  paymentProvider: 'cashfree' | null;
  /** Raw payment method when known from stored payment data; null/unknown otherwise. */
  paymentMethod: string | null;
  paymentCollectedAt: string | null;
  paymentCollectedBy: string | null;
  paymentCollectionSource: 'rider' | 'admin' | null;
  collectorName: string;
  collectorPhone: string;
  collectionPoint: string | null;
  kitchenNote: string | null;
  pickupNote: string | null;
  kitchenId: string;
  kitchenName: string | null;
  pickupStopName: string;
  pickupTime: string | null;
  journeyFrom: string | null;
  journeyTo: string | null;
  journeyDate: string | null;
  busNumber: string | null;
  seatNumber: string | null;
  subtotal: number;
  pickupServiceFee: number;
  taxAmount: number;
  total: number;
  currency: string;
  items: AdminOrderItemDto[];
  itemCount: number;
  customer: AdminOrderCustomerDto | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminOrderListResponseDto = {
  items: AdminOrderListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminOrderSortField;
  order: AdminOrderSortOrder;
};

export type AdminOrderListQuery = {
  q?: string;
  journey?: string;
  busNumber?: string;
  status?: AdminOrderStatus;
  paymentStatus?: AdminPaymentStatus;
  paymentMethod?: AdminPaymentMethodFilter;
  from?: string;
  to?: string;
  /** No active delivery partner assignment. */
  unassigned?: boolean;
  page: number;
  pageSize: number;
  sort: AdminOrderSortField;
  order: AdminOrderSortOrder;
};
