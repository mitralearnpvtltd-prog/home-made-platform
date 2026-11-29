import type {
  AdminNotificationCategory,
  AdminNotificationsQuery,
  AdminNotificationPriority,
  AdminNotificationReadStatus,
} from "../lib/api";

export type AdminNotificationFilters = {
  search: string;
  readStatus: "" | AdminNotificationReadStatus;
  priority: "" | AdminNotificationPriority;
  from: string;
  to: string;
};

export const ADMIN_NOTIFICATION_TABS: Array<{
  id: "all" | AdminNotificationCategory;
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "orders", label: "Orders" },
  { id: "home_chefs", label: "Home Chefs" },
  { id: "delivery_partners", label: "Delivery Partners" },
  { id: "customers", label: "Customers" },
  { id: "payment", label: "Payment" },
  { id: "system_updates", label: "System Updates" },
];

export const EMPTY_ADMIN_NOTIFICATION_FILTERS: AdminNotificationFilters = {
  search: "",
  readStatus: "",
  priority: "",
  from: "",
  to: "",
};

export function buildAdminNotificationsQuery(
  category: "all" | AdminNotificationCategory,
  filters: AdminNotificationFilters,
  page: number,
  pageSize: number,
): AdminNotificationsQuery {
  return {
    category,
    search: filters.search.trim() || undefined,
    readStatus: filters.readStatus || undefined,
    priority: filters.priority || undefined,
    from: toLocalDayBoundary(filters.from, "start"),
    to: toLocalDayBoundary(filters.to, "end"),
    page,
    pageSize,
  };
}

function toLocalDayBoundary(
  value: string,
  edge: "start" | "end",
): string | undefined {
  if (!value) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const localDate = new Date(year, month, day, 0, 0, 0, 0);
  if (
    localDate.getFullYear() !== year ||
    localDate.getMonth() !== month ||
    localDate.getDate() !== day
  ) {
    return value;
  }
  const date =
    edge === "start"
      ? localDate
      : new Date(year, month, day + 1, 0, 0, 0, 0);
  if (edge === "end") date.setTime(date.getTime() - 1);
  return date.toISOString();
}

function collectErrorText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map(collectErrorText).join(" ");
  }
  if (typeof value !== "object" || value === null) return "";
  return Object.values(value).map(collectErrorText).join(" ");
}

export function getAdminNotificationsErrorMessage(
  error: unknown,
): string | null {
  if (!(error instanceof Error) || error.name !== "ApiError") return null;
  const details = "details" in error ? error.details : undefined;
  const diagnostic = `${error.message} ${collectErrorText(details)}`;
  const missingSchemaObject =
    /\b(?:42703|PGRST204)\b/i.test(diagnostic) ||
    /(?:column|field).*(?:does not exist|not found|schema cache)/i.test(
      diagnostic,
    );
  const migration710Column =
    /\b(?:admin_category|priority|archived_at|archived_by)\b/i.test(
      diagnostic,
    );
  if (missingSchemaObject && migration710Column) {
    return "Admin Notifications setup is incomplete. Apply migration 20261171000000_admin_notification_management.sql, then reload this page.";
  }
  return null;
}

export function formatAdminNotificationCategory(
  category: AdminNotificationCategory | null,
): string {
  if (!category) return "Uncategorized";
  return ADMIN_NOTIFICATION_TABS.find((tab) => tab.id === category)?.label ??
    "Uncategorized";
}

export function formatAdminNotificationRole(roleCode: string): string {
  switch (roleCode) {
    case "admin":
      return "Admin";
    case "cook":
      return "Home Chef";
    case "delivery_partner":
      return "Delivery Partner";
    case "customer":
      return "Customer";
    default:
      return roleCode;
  }
}
