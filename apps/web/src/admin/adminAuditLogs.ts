import type {
  AdminAuditCategory,
  AdminAuditLogsQuery,
  AdminAuditStatus,
} from "../lib/api";

export type AdminAuditLogFilters = {
  adminName: string;
  activity: string;
  module: string;
  status: "" | AdminAuditStatus;
  from: string;
  to: string;
};

export const ADMIN_AUDIT_TABS: Array<{
  id: AdminAuditCategory;
  label: string;
}> = [
  { id: "all", label: "All Activities" },
  { id: "login_security", label: "Login & Security" },
  { id: "user_management", label: "User Management" },
  { id: "order_activities", label: "Order Activities" },
];

export const ADMIN_AUDIT_MODULES = [
  { value: "dashboard", label: "Dashboard" },
  { value: "user_management", label: "User Management" },
  { value: "home_chef_management", label: "Home Chef Management" },
  { value: "food_menu_management", label: "Food & Menu Management" },
  { value: "order_management", label: "Order Management" },
  { value: "rider_management", label: "Rider Management" },
  { value: "delivery_location_tracking", label: "Delivery & Location Tracking" },
  { value: "reviews_ratings", label: "Reviews & Ratings" },
  { value: "promotions_coupons", label: "Promotions & Coupons" },
  { value: "finance_payments", label: "Finance & Payments" },
  { value: "reports_analytics", label: "Reports & Analytics" },
  { value: "customer_support", label: "Customer Support" },
  { value: "notifications", label: "Notifications" },
  { value: "settings_security", label: "Settings & Security" },
  { value: "customer_onboarding", label: "Customer Onboarding" },
  { value: "customer_profile_management", label: "Customer Profile Management" },
  { value: "customer_orders", label: "Customer Orders" },
] as const;

export function buildAdminAuditLogsQuery(
  category: AdminAuditCategory,
  filters: AdminAuditLogFilters,
  page: number,
  pageSize: number,
): AdminAuditLogsQuery {
  return {
    category,
    adminName: filters.adminName.trim() || undefined,
    activity: filters.activity.trim() || undefined,
    module: filters.module || undefined,
    status: filters.status || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    page,
    pageSize,
  };
}

export function formatAdminAuditLabel(value: string): string {
  return value
    .split(/[._]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
