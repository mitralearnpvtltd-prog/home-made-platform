import type {
  AdminFinancePaymentStatus,
  AdminFinanceSortField,
  AdminFinanceSortOrder,
} from './dto/list-admin-finance.query.dto';

export type AdminFinanceMetricsDto = {
  /** Present when filtering by calendar month. */
  month: string | null;
  /** Inclusive IST day bounds when filtering by date range. */
  from: string | null;
  to: string | null;
  timezone: 'Asia/Kolkata';
  /** Gross paid order value (sum of orders.total where payment_status = paid). */
  paidGmv: number;
  paidTransactions: number;
  pendingPayments: number;
  failedPayments: number;
  currency: 'INR';
};

export type AdminFinanceCustomerDto = {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminFinanceTransactionListItemDto = {
  id: string;
  orderNumber: string;
  paymentStatus: AdminFinancePaymentStatus;
  paymentProvider: 'cashfree' | null;
  total: number;
  currency: string;
  kitchenId: string;
  kitchenName: string | null;
  customer: AdminFinanceCustomerDto | null;
  /** Prefer payment_verified_at; else created_at. */
  paymentDate: string;
  createdAt: string;
};

export type AdminFinanceTransactionListResponseDto = {
  items: AdminFinanceTransactionListItemDto[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminFinanceSortField;
  order: AdminFinanceSortOrder;
  month: string | null;
  from: string | null;
  to: string | null;
};

export type AdminFinanceTransactionDetailDto = {
  id: string;
  orderNumber: string;
  paymentStatus: AdminFinancePaymentStatus;
  paymentProvider: 'cashfree' | null;
  cashfreeOrderId: string | null;
  cashfreePaymentId: string | null;
  total: number;
  currency: string;
  kitchenId: string;
  kitchenName: string | null;
  customer: AdminFinanceCustomerDto | null;
  paymentDate: string;
  paymentVerifiedAt: string | null;
  createdAt: string;
};

export type AdminFinanceCsvExportDto = {
  filename: string;
  contentType: 'text/csv; charset=utf-8';
  body: string;
};
