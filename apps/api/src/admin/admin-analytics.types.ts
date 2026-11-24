export type AdminAnalyticsMetricsDto = {
  totalOrders: number;
  /** SUM(orders.total) where payment_status = paid. Not net revenue. */
  grossPaidRevenue: number;
  totalCustomers: number;
  totalHomeChefs: number;
  /** All registered delivery_partners regardless of account status. */
  totalRiders: number;
  currency: string;
  timezone: string;
};

export type AdminAnalyticsDayPointDto = {
  date: string;
  value: number;
};

export type AdminAnalyticsNamedCountDto = {
  id: string;
  label: string;
  count: number;
};

export type AdminAnalyticsNamedAmountDto = {
  id: string;
  label: string;
  amount: number;
};

export type AdminAnalyticsOverviewDto = {
  from: string;
  to: string;
  timezone: string;
  /** orders.created_at buckets */
  ordersOverTime: AdminAnalyticsDayPointDto[];
  /**
   * Paid order totals bucketed by coalesce(payment_verified_at, created_at).
   * Gross paid revenue only.
   */
  revenueOverTime: AdminAnalyticsDayPointDto[];
  /** orders.status distribution for orders created in range */
  orderStatusDistribution: AdminAnalyticsNamedCountDto[];
};

export type AdminAnalyticsRevenueDto = {
  from: string;
  to: string;
  timezone: string;
  grossPaidRevenueOverTime: AdminAnalyticsDayPointDto[];
  /** payment_status for orders whose reporting date falls in range */
  paymentStatusDistribution: AdminAnalyticsNamedCountDto[];
  grossPaidRevenueTotal: number;
  currency: string;
};

export type AdminAnalyticsChefsDto = {
  from: string;
  to: string;
  timezone: string;
  /** Orders created in range, grouped by kitchen/chef */
  ordersByChef: AdminAnalyticsNamedCountDto[];
  topChefsByOrderVolume: AdminAnalyticsNamedCountDto[];
  /** Current snapshot — not date-filtered */
  verificationDistribution: AdminAnalyticsNamedCountDto[];
};

export type AdminAnalyticsRidersDto = {
  timezone: string;
  /** Current active assignments by partner */
  activeAssignmentsByRider: AdminAnalyticsNamedCountDto[];
  /** Current delivery_partners.status snapshot */
  accountStatusDistribution: AdminAnalyticsNamedCountDto[];
};

export type AdminAnalyticsCustomersDto = {
  from: string;
  to: string;
  timezone: string;
  /** Customer-role profiles created in range */
  registrationsOverTime: AdminAnalyticsDayPointDto[];
  /**
   * Derived from all-time order counts per customer (snapshot frequency groups).
   * Not invented cohorts beyond order counts.
   */
  orderFrequencyDistribution: AdminAnalyticsNamedCountDto[];
  topCustomersByCompletedOrders: Array<{
    id: string;
    label: string;
    completedOrders: number;
  }>;
};
