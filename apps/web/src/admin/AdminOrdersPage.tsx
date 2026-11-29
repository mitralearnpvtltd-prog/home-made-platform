import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  confirmAdminCodCollection,
  completeAdminOrder,
  getAdminDashboard,
  getAdminOrder,
  listAdminOrders,
  type AdminDashboard,
  type AdminOrderDetail,
  type AdminOrderListItem,
  type AdminOrderListResponse,
  type AdminOrderPriority,
  type AdminOrderSortField,
  type AdminOrderSortOrder,
  type AdminOrderStatus,
  type AdminPaymentMethodFilter,
  type AdminPaymentStatus,
} from "../lib/api";
import { AdminDateRangePicker } from "./AdminDateRangePicker";

type SortByOption =
  | "newest"
  | "oldest"
  | "priority_high_to_low"
  | "priority_medium_first"
  | "priority_low_to_high";

const SORT_BY_OPTIONS: Array<{ value: SortByOption; label: string }> = [
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
  { value: "priority_high_to_low", label: "High" },
  { value: "priority_medium_first", label: "Medium" },
  { value: "priority_low_to_high", label: "Low" },
];

function sortParamsForOption(option: SortByOption): {
  sort: AdminOrderSortField;
  order: AdminOrderSortOrder;
} {
  switch (option) {
    case "oldest":
      return { sort: "created_at", order: "asc" };
    case "priority_high_to_low":
      return { sort: "priority", order: "desc" };
    case "priority_medium_first":
      return { sort: "priority_medium", order: "desc" };
    case "priority_low_to_high":
      return { sort: "priority", order: "asc" };
    case "newest":
    default:
      return { sort: "created_at", order: "desc" };
  }
}

function optionForSortParams(
  sort: AdminOrderSortField,
  order: AdminOrderSortOrder,
): SortByOption {
  if (sort === "priority_medium") return "priority_medium_first";
  if (sort === "priority") {
    return order === "asc" ? "priority_low_to_high" : "priority_high_to_low";
  }
  if (sort === "created_at" && order === "asc") return "oldest";
  return "newest";
}

type StatusChip = "all" | "unassigned" | "completed" | "cancelled";

export const ALL_STATUSES: AdminOrderStatus[] = [
  "placed",
  "confirmed",
  "preparing",
  "ready_for_pickup",
  "completed",
  "cancelled",
];

export const ORDER_STATUS_LABELS: Record<AdminOrderStatus, string> = {
  placed: "Placed",
  confirmed: "Accept",
  preparing: "Preparing",
  ready_for_pickup: "Ready for pickup",
  completed: "Completed",
  cancelled: "Cancelled",
};

/** Lifecycle stages shown in the table progress tracker (excludes cancelled). */
export const ORDER_PROGRESS_STAGES: Array<{
  id: Exclude<AdminOrderStatus, "cancelled">;
  label: string;
  shortLabel: string;
}> = [
  { id: "placed", label: "Placed", shortLabel: "Placed" },
  { id: "confirmed", label: "Accept", shortLabel: "Accept" },
  { id: "preparing", label: "Preparing", shortLabel: "Prep" },
  { id: "ready_for_pickup", label: "Ready for pickup", shortLabel: "Ready" },
  { id: "completed", label: "Completed", shortLabel: "Done" },
];

export const ADMIN_PAYMENT_METHOD_LABELS: Record<
  Exclude<AdminPaymentMethodFilter, "unknown">,
  string
> = {
  cash_on_delivery: "Cash on Delivery",
  phonepe: "PhonePe",
  google_pay: "Google Pay",
  paytm: "Paytm",
  upi: "UPI",
  net_banking: "Net Banking",
  card: "Card",
};

export function canConfirmAdminCodCollection(detail: {
  paymentMethod: string | null;
  paymentStatus: string;
  status: string;
}): boolean {
  return (
    detail.paymentMethod === "cash_on_delivery" &&
    detail.paymentStatus === "pending" &&
    detail.status !== "cancelled"
  );
}

export function canCompleteAdminOrder(order: { status: string }): boolean {
  return order.status === "ready_for_pickup";
}

export function formatAdminOrderPaymentMethod(
  value: string | null | undefined,
): string {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return "Unknown / Not available";

  switch (normalized) {
    case "phonepe":
      return "PhonePe";
    case "googlepay":
    case "google_pay":
    case "gpay":
      return "Google Pay";
    case "paytm":
      return "Paytm";
    case "upi":
      return "UPI";
    case "netbanking":
    case "net_banking":
      return "Net Banking";
    case "card":
    case "credit_card":
    case "debit_card":
      return "Card";
    case "cash":
    case "cod":
    case "cash_on_delivery":
      return "Cash on Delivery";
    default:
      return "Unknown / Not available";
  }
}

const PAYMENT_STATUSES: AdminPaymentStatus[] = [
  "pending",
  "paid",
  "failed",
  "refunded",
];

const STATUS_CHIPS: Array<{ id: StatusChip; label: string }> = [
  { id: "all", label: "All Orders" },
  { id: "unassigned", label: "Unassigned" },
  { id: "completed", label: "Completed" },
  { id: "cancelled", label: "Cancelled" },
];

function KpiIcon({ kind }: { kind: "total" | "new" | "pending" | "delivery" }) {
  const common = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (kind === "total") {
    return (
      <svg {...common}>
        <path d="M6 7h12l-1 12H7L6 7Z" />
        <path d="M9 7a3 3 0 0 1 6 0" />
      </svg>
    );
  }
  if (kind === "new") {
    return (
      <svg {...common}>
        <path d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 1 0-12 0v3.2a2 2 0 0 1-.6 1.4L4 17h5" />
        <path d="M9 17a3 3 0 0 0 6 0" />
      </svg>
    );
  }
  if (kind === "pending") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l2.5 1.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M3 7h11v10H3z" />
      <path d="M14 10h4l3 3v4h-7" />
      <circle cx="6.5" cy="17.5" r="1.5" />
      <circle cx="16.5" cy="17.5" r="1.5" />
    </svg>
  );
}

const PAGE_SIZE = 20;

function money(value: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function formatOrderStatus(status: string) {
  if (status in ORDER_STATUS_LABELS) {
    return ORDER_STATUS_LABELS[status as AdminOrderStatus];
  }
  const normalized = status.replace(/_/g, " ").trim();
  if (!normalized) return "Unknown";
  return normalized.replace(/\b\w/g, (char) => char.toUpperCase());
}

function orderStatusBadgeClass(status: string) {
  if (status in ORDER_STATUS_LABELS) return `ad-badge is-${status}`;
  return "ad-badge is-status-unknown";
}

function orderProgressIndex(status: string): number | null {
  if (status === "cancelled") return null;
  const index = ORDER_PROGRESS_STAGES.findIndex((stage) => stage.id === status);
  return index >= 0 ? index : null;
}

function OrderProgressTracker({ status }: { status: string }) {
  if (status === "cancelled") {
    return (
      <span className="ad-badge is-cancelled" title="Cancelled">
        Cancelled
      </span>
    );
  }

  const currentIndex = orderProgressIndex(status);
  if (currentIndex === null) {
    return (
      <span className={orderStatusBadgeClass(status)}>
        {formatOrderStatus(status)}
      </span>
    );
  }

  const allDone = status === "completed";

  return (
    <ol
      className="ad-orders__progress"
      aria-label={`Order progress: ${formatOrderStatus(status)}`}
    >
      {ORDER_PROGRESS_STAGES.map((stage, index) => {
        const done = allDone || index < currentIndex;
        const current = !allDone && index === currentIndex;
        const connectorActive = allDone || index < currentIndex;
        return (
          <li
            key={stage.id}
            className={[
              "ad-orders__progress-step",
              done ? "is-done" : "",
              current ? "is-current" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {index > 0 ? (
              <span
                className={`ad-orders__progress-line${
                  connectorActive || current ? " is-active" : ""
                }`}
                aria-hidden="true"
              />
            ) : null}
            <span className="ad-orders__progress-dot" aria-hidden="true" />
            <span className="ad-orders__progress-label">
              <span className="ad-orders__progress-label-full">
                {stage.label}
              </span>
              <span className="ad-orders__progress-label-short">
                {stage.shortLabel}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Sentence case for filter dropdown labels only (first character upper, rest lower). */
function sentenceCaseLabel(value: string) {
  const normalized = value.replace(/_/g, " ").toLowerCase();
  if (!normalized) return normalized;
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function formatPriorityLabel(priority: AdminOrderPriority | null | undefined) {
  if (!priority) return "—";
  return sentenceCaseLabel(priority);
}

function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined) return null;
  return value.toLocaleString("en-IN");
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function display(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function customerLabel(order: AdminOrderListItem) {
  return (
    order.customer?.fullName?.trim() ||
    order.collectorName?.trim() ||
    "—"
  );
}

function isValidYmd(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(t);
}

type Filters = {
  q: string;
  status: "" | AdminOrderStatus;
  paymentStatus: "" | AdminPaymentStatus;
  paymentMethod: "" | AdminPaymentMethodFilter;
  from: string;
  to: string;
};

const EMPTY_FILTERS: Filters = {
  q: "",
  status: "",
  paymentStatus: "",
  paymentMethod: "",
  from: "",
  to: "",
};

function filtersForChip(chip: StatusChip, base: Filters = EMPTY_FILTERS): Filters {
  let status: Filters["status"] = "";
  if (chip === "cancelled") status = "cancelled";
  if (chip === "completed") status = "completed";
  return {
    ...base,
    status,
  };
}

export function AdminOrdersPage({
  initialView = "all",
}: {
  initialView?: StatusChip;
}) {
  const [statusChip, setStatusChip] = useState<StatusChip>(initialView);
  const [draft, setDraft] = useState<Filters>(() =>
    filtersForChip(initialView),
  );
  const [applied, setApplied] = useState<Filters>(() =>
    filtersForChip(initialView),
  );
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<AdminOrderSortField>("created_at");
  const [order, setOrder] = useState<AdminOrderSortOrder>("desc");
  const [ordersReloadKey, setOrdersReloadKey] = useState(0);
  const [data, setData] = useState<AdminOrderListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminOrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [collectError, setCollectError] = useState<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const [completionError, setCompletionError] = useState<string | null>(null);
  const [completionNotice, setCompletionNotice] = useState<string | null>(null);

  const handleConfirmCodCollection = async () => {
    if (!detail || collecting) return;
    const confirmed = window.confirm(
      `Confirm cash collected for order ${detail.orderNumber}? This will mark the COD payment as paid.`,
    );
    if (!confirmed) return;
    setCollecting(true);
    setCollectError(null);
    try {
      await confirmAdminCodCollection(detail.id);
      const refreshed = await getAdminOrder(detail.id);
      setDetail(refreshed);
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) =>
                item.id === refreshed.id
                  ? { ...item, paymentStatus: refreshed.paymentStatus, paymentMethod: refreshed.paymentMethod }
                  : item,
              ),
            }
          : prev,
      );
    } catch (err) {
      setCollectError(
        err instanceof ApiError ? err.message : "Unable to confirm cash collection.",
      );
    } finally {
      setCollecting(false);
    }
  };

  const handleCompleteOrder = async () => {
    if (!detail || completing || !canCompleteAdminOrder(detail)) return;
    const confirmed = window.confirm(
      `Mark order ${detail.orderNumber} as completed? This confirms that the customer received or picked up the food.`,
    );
    if (!confirmed) return;

    setCompleting(true);
    setCompletionError(null);
    setCompletionNotice(null);
    try {
      await completeAdminOrder(detail.id);
      setDetail((current) =>
        current ? { ...current, status: "completed" } : current,
      );
      setData((current) =>
        current
          ? {
              ...current,
              items: current.items.map((item) =>
                item.id === detail.id ? { ...item, status: "completed" } : item,
              ),
            }
          : current,
      );
      setOrdersReloadKey((current) => current + 1);
      setCompletionNotice("Order marked completed.");
      try {
        const refreshed = await getAdminOrder(detail.id);
        setDetail(refreshed);
      } catch {
        setCompletionNotice(
          "Order marked completed. The latest order details could not be refreshed.",
        );
      }
    } catch (err) {
      setCompletionError(
        err instanceof ApiError ? err.message : "Unable to complete this order.",
      );
    } finally {
      setCompleting(false);
    }
  };

  const dateRangeError = useMemo(() => {
    if (draft.from && !isValidYmd(draft.from)) return "From date must be YYYY-MM-DD.";
    if (draft.to && !isValidYmd(draft.to)) return "To date must be YYYY-MM-DD.";
    if (draft.from && draft.to && draft.from > draft.to) {
      return "From date must be on or before To date.";
    }
    return null;
  }, [draft.from, draft.to]);

  useEffect(() => {
    const controller = new AbortController();
    void getAdminDashboard(controller.signal)
      .then((payload) => setDashboard(payload))
      .catch(() => {
        if (controller.signal.aborted) return;
        setDashboard(null);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const effectiveStatus: "" | AdminOrderStatus =
      statusChip === "cancelled"
        ? "cancelled"
        : statusChip === "completed"
          ? "completed"
          : applied.status;

    void listAdminOrders(
      {
        q: applied.q.trim() || undefined,
        status: effectiveStatus || undefined,
        paymentStatus: applied.paymentStatus || undefined,
        paymentMethod: applied.paymentMethod || undefined,
        from: applied.from || undefined,
        to: applied.to || undefined,
        unassigned: statusChip === "unassigned" ? true : undefined,
        page,
        pageSize: PAGE_SIZE,
        sort,
        order,
      },
      controller.signal,
    )
      .then((response) => setData(response))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load orders.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [statusChip, applied, page, sort, order, ordersReloadKey]);

  useEffect(() => {
    setCompletionError(null);
    setCompletionNotice(null);
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      setCollectError(null);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    void getAdminOrder(selectedId, controller.signal)
      .then((row) => setDetail(row))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setDetail(null);
        setDetailError(
          err instanceof ApiError
            ? err.message
            : "Unable to load order detail.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selectedId]);

  function selectChip(chip: StatusChip) {
    setStatusChip(chip);
    setPage(1);
    setDraft((prev) => filtersForChip(chip, prev));
    setApplied((prev) => filtersForChip(chip, prev));
  }

  function applyFilters() {
    if (dateRangeError) return;
    const nextStatus = draft.status;
    if (nextStatus === "cancelled") {
      setStatusChip("cancelled");
    } else if (nextStatus === "completed") {
      setStatusChip("completed");
    } else if (statusChip === "unassigned") {
      if (nextStatus) setStatusChip("all");
    } else if (
      nextStatus &&
      (statusChip === "cancelled" || statusChip === "completed")
    ) {
      setStatusChip("all");
    }
    setPage(1);
    setApplied({ ...draft });
  }

  function clearFilters() {
    const cleared = filtersForChip(statusChip);
    setDraft(cleared);
    setApplied(cleared);
    setPage(1);
  }

  function toggleSort(field: AdminOrderSortField) {
    setPage(1);
    if (sort === field) {
      setOrder((prev) => (prev === "asc" ? "desc" : "asc"));
      return;
    }
    setSort(field);
    setOrder(field === "created_at" || field === "updated_at" ? "desc" : "asc");
  }

  function chipCount(chip: StatusChip): number | null {
    if (!dashboard) return null;
    if (chip === "all") return dashboard.metrics.totalOrders;
    if (chip === "unassigned") return dashboard.metrics.unassignedOrders;
    if (chip === "completed") return dashboard.metrics.completedOrders;
    if (chip === "cancelled") return dashboard.metrics.cancelledOrders;
    return null;
  }

  const kpiCards = [
    {
      id: "total",
      label: "Total Orders",
      value: dashboard ? formatCount(dashboard.metrics.totalOrders) : "—",
      icon: "total" as const,
    },
    {
      id: "new",
      label: "New Orders",
      value: dashboard
        ? formatCount(dashboard.metrics.orderStatusCounts.placed)
        : "—",
      icon: "new" as const,
    },
    {
      id: "pending",
      label: "Pending Orders",
      value: dashboard ? formatCount(dashboard.metrics.pendingOrders) : "—",
      icon: "pending" as const,
    },
    {
      id: "delivery",
      label: "Out for Delivery",
      value: "—",
      icon: "delivery" as const,
    },
  ];

  return (
    <section className="ad-orders" aria-labelledby="ad-orders-title">
      <header className="ad-orders__head">
        <div>
          <h2 id="ad-orders-title">Order Management</h2>
          <p>Manage and monitor all customer orders.</p>
        </div>
        {data ? (
          <small>
            {data.total.toLocaleString("en-IN")} matching order
            {data.total === 1 ? "" : "s"}
          </small>
        ) : null}
      </header>

      <div className="ad-orders__kpi-row" aria-label="Order metrics">
        {kpiCards.map((card) => (
          <article key={card.id} className="ad-orders__kpi">
            <div className="ad-orders__kpi-icon">
              <KpiIcon kind={card.icon} />
            </div>
            <div className="ad-orders__kpi-body">
              <span className="ad-orders__kpi-label">{card.label}</span>
              <strong className="ad-orders__kpi-value">{card.value}</strong>
            </div>
          </article>
        ))}
      </div>

      <div className="ad-orders__chips" role="tablist" aria-label="Order category">
        {STATUS_CHIPS.map((chip) => {
          const count = chipCount(chip.id);
          const active = statusChip === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`ad-orders__chip${active ? " is-active" : ""}`}
              onClick={() => selectChip(chip.id)}
            >
              <span>{chip.label}</span>
              {count !== null ? (
                <span className="ad-orders__chip-count">· {formatCount(count)}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="ad-card ad-orders__toolbar">
        <div className="ad-orders__filters-row">
          <label className="ad-orders__filter-field ad-orders__filter-field--search">
            <span>Order number</span>
            <input
              type="search"
              value={draft.q}
              placeholder="Search order number"
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, q: event.target.value }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
          </label>

          <label className="ad-orders__filter-field">
            <span>Order status</span>
            <select
              value={draft.status}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  status: event.target.value as Filters["status"],
                }))
              }
            >
              <option value="">All Statuses</option>
              {ALL_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {ORDER_STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </label>

          <label className="ad-orders__filter-field">
            <span>Payment status</span>
            <select
              value={draft.paymentStatus}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  paymentStatus: event.target.value as Filters["paymentStatus"],
                }))
              }
            >
              <option value="">All payments</option>
              {PAYMENT_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {sentenceCaseLabel(status)}
                </option>
              ))}
            </select>
          </label>

          <label className="ad-orders__filter-field">
            <span>Payment method</span>
            <select
              value={draft.paymentMethod}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  paymentMethod: event.target.value as Filters["paymentMethod"],
                }))
              }
            >
              <option value="" disabled hidden>
                Payment Method
              </option>
              {(
                Object.keys(ADMIN_PAYMENT_METHOD_LABELS) as Array<
                  Exclude<AdminPaymentMethodFilter, "unknown">
                >
              ).map((method) => (
                <option key={method} value={method}>
                  {ADMIN_PAYMENT_METHOD_LABELS[method]}
                </option>
              ))}
            </select>
          </label>

          <div className="ad-orders__filter-dates">
            <AdminDateRangePicker
              from={draft.from}
              to={draft.to}
              error={dateRangeError}
              compact
              onChange={(next) =>
                setDraft((prev) => ({ ...prev, from: next.from, to: next.to }))
              }
            />
          </div>

          <label className="ad-orders__filter-field ad-orders__filter-field--sort">
            <span>Sort by</span>
            <select
              value={optionForSortParams(sort, order)}
              onChange={(event) => {
                const next = sortParamsForOption(
                  event.target.value as SortByOption,
                );
                setPage(1);
                setSort(next.sort);
                setOrder(next.order);
              }}
            >
              {SORT_BY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <div className="ad-orders__filter-actions">
            <button
              type="button"
              className="ad-btn ad-btn--primary"
              onClick={applyFilters}
              disabled={Boolean(dateRangeError)}
            >
              Apply Filters
            </button>
            <button
              type="button"
              className="ad-btn ad-btn--ghost"
              onClick={clearFilters}
            >
              Clear Filters
            </button>
          </div>
        </div>
      </div>

      <div className="ad-card ad-orders__table-card">
        {loading ? (
          <div className="ad-empty">
            <p>Loading orders…</p>
          </div>
        ) : null}

        {!loading && error ? (
          <div className="ad-error">
            <strong>Orders unavailable</strong>
            <p>{error}</p>
          </div>
        ) : null}

        {!loading && !error && data && data.items.length === 0 ? (
          <div className="ad-empty">
            <strong>No orders found</strong>
            <p>No orders match the current search and filters.</p>
          </div>
        ) : null}

        {!loading && !error && data && data.items.length > 0 ? (
          <>
            <div className="ad-table-wrap ad-orders__table-wrap">
              <table className="ad-table">
                <thead>
                  <tr>
                    <th>
                      <button
                        type="button"
                        className="ad-orders__sort"
                        onClick={() => toggleSort("order_number")}
                      >
                        Order number
                      </button>
                    </th>
                    <th>Customer</th>
                    <th>Kitchen</th>
                    <th>Pickup</th>
                    <th>Drop</th>
                    <th>Priority</th>
                    <th>
                      <button
                        type="button"
                        className="ad-orders__sort"
                        onClick={() => toggleSort("status")}
                      >
                        Status
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className="ad-orders__sort"
                        onClick={() => toggleSort("payment_status")}
                      >
                        Payment
                      </button>
                    </th>
                    <th>Payment Method</th>
                    <th>
                      <button
                        type="button"
                        className="ad-orders__sort"
                        onClick={() => toggleSort("total")}
                      >
                        Amount
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className="ad-orders__sort"
                        onClick={() => toggleSort("created_at")}
                      >
                        Created
                      </button>
                    </th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <button
                          type="button"
                          className="ad-orders__id"
                          onClick={() => setSelectedId(row.id)}
                        >
                          {row.orderNumber}
                        </button>
                      </td>
                      <td>{customerLabel(row)}</td>
                      <td>{display(row.kitchenName)}</td>
                      <td>{display(row.pickupStopName)}</td>
                      <td>{display(row.journeyTo)}</td>
                      <td>
                        {row.priority ? (
                          <span className={`ad-badge is-priority-${row.priority}`}>
                            {formatPriorityLabel(row.priority)}
                          </span>
                        ) : (
                          <span className="ad-orders__priority-empty">—</span>
                        )}
                      </td>
                      <td className="ad-orders__status-cell">
                        <OrderProgressTracker status={row.status} />
                      </td>
                      <td>
                        <span className={`ad-badge is-${row.paymentStatus}`}>
                          {row.paymentStatus}
                        </span>
                      </td>
                      <td>{formatAdminOrderPaymentMethod(row.paymentMethod)}</td>
                      <td>{money(row.total, row.currency)}</td>
                      <td>{formatDateTime(row.createdAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost ad-orders__view"
                          onClick={() => setSelectedId(row.id)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="ad-orders__pager">
              <span>
                Page {data.page} of {Math.max(data.totalPages, 1)} ·{" "}
                {data.total.toLocaleString("en-IN")} total
              </span>
              <div className="ad-orders__pager-actions">
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  disabled={page <= 1}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  disabled={data.totalPages === 0 || page >= data.totalPages}
                  onClick={() => setPage((prev) => prev + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>

      {selectedId ? (
        <div
          className="ad-orders-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-order-detail-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close order detail"
            onClick={() => setSelectedId(null)}
          />
          <aside className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-order-detail-title">Order detail</h3>
                <p>{detail?.orderNumber ?? "Loading…"}</p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => setSelectedId(null)}
              >
                Close
              </button>
            </header>

            {detailLoading ? (
              <div className="ad-empty">
                <p>Loading order detail…</p>
              </div>
            ) : null}

            {!detailLoading && detailError ? (
              <div className="ad-error">
                <strong>Detail unavailable</strong>
                <p>{detailError}</p>
              </div>
            ) : null}

            {!detailLoading && !detailError && detail ? (
              <div className="ad-orders-drawer__body">
                <section>
                  <h4>Order information</h4>
                  <dl className="ad-orders-dl">
                    <div>
                      <dt>Order number</dt>
                      <dd>{detail.orderNumber}</dd>
                    </div>
                    <div>
                      <dt>Order ID</dt>
                      <dd>{detail.id}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <span className={orderStatusBadgeClass(detail.status)}>
                          {formatOrderStatus(detail.status)}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt>Priority</dt>
                      <dd>
                        {detail.priority ? (
                          <span
                            className={`ad-badge is-priority-${detail.priority}`}
                          >
                            {formatPriorityLabel(detail.priority)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Payment</dt>
                      <dd>
                        <span className={`ad-badge is-${detail.paymentStatus}`}>
                          {detail.paymentStatus}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt>Payment provider</dt>
                      <dd>{display(detail.paymentProvider)}</dd>
                      <dt>Payment method</dt>
                      <dd>{formatAdminOrderPaymentMethod(detail.paymentMethod)}</dd>
                    </div>
                    {detail.paymentMethod === "cash_on_delivery" ? (
                      <div>
                        <dt>Cash collection</dt>
                        <dd>
                          {detail.paymentStatus === "paid" && detail.paymentCollectedAt
                            ? `Collected ${formatDateTime(detail.paymentCollectedAt)}${
                                detail.paymentCollectionSource
                                  ? ` by ${detail.paymentCollectionSource}`
                                  : ""
                              }${
                                detail.paymentCollectedBy
                                  ? ` (${detail.paymentCollectedBy})`
                                  : ""
                              }`
                            : detail.status === "cancelled"
                              ? "Cancelled - collection not required"
                              : "Pending collection"}
                        </dd>
                      </div>
                    ) : null}
                    <div>
                      <dt>Created</dt>
                      <dd>{formatDateTime(detail.createdAt)}</dd>
                    </div>
                    <div>
                      <dt>Updated</dt>
                      <dd>{formatDateTime(detail.updatedAt)}</dd>
                    </div>
                  </dl>
                  {detail.paymentMethod === "cash_on_delivery" &&
                  detail.paymentStatus === "pending" &&
                  detail.status !== "cancelled" ? (
                    <div className="ad-orders-collect">
                      <button
                        type="button"
                        className="ad-btn ad-btn--primary"
                        onClick={() => void handleConfirmCodCollection()}
                        disabled={collecting}
                      >
                        {collecting ? "Confirming..." : "Confirm cash collected"}
                      </button>
                      {collectError ? (
                        <p className="ad-error" role="alert">{collectError}</p>
                      ) : null}
                    </div>
                  ) : null}
                  {canCompleteAdminOrder(detail) ? (
                    <div className="ad-orders-collect">
                      <button
                        type="button"
                        className="ad-btn ad-btn--primary"
                        onClick={() => void handleCompleteOrder()}
                        disabled={completing}
                      >
                        {completing ? "Completing..." : "Mark Completed"}
                      </button>
                      <p>
                        Confirm only after the customer has received or picked up
                        the food.
                      </p>
                      {completionError ? (
                        <p className="ad-error" role="alert">{completionError}</p>
                      ) : null}
                    </div>
                  ) : null}
                  {completionNotice ? (
                    <p className="ad-orders__hint" role="status">
                      {completionNotice}
                    </p>
                  ) : null}
                </section>

                <section>
                  <h4>Customer and pickup</h4>
                  <dl className="ad-orders-dl">
                    <div>
                      <dt>Customer name</dt>
                      <dd>{display(detail.customer?.fullName)}</dd>
                    </div>
                    <div>
                      <dt>Customer email</dt>
                      <dd>{display(detail.customer?.email)}</dd>
                    </div>
                    <div>
                      <dt>Customer phone</dt>
                      <dd>{display(detail.customer?.phone)}</dd>
                    </div>
                    <div>
                      <dt>Collector name</dt>
                      <dd>{display(detail.collectorName)}</dd>
                    </div>
                    <div>
                      <dt>Collector phone</dt>
                      <dd>{display(detail.collectorPhone)}</dd>
                    </div>
                    <div>
                      <dt>Kitchen</dt>
                      <dd>{display(detail.kitchenName)}</dd>
                    </div>
                    <div>
                      <dt>Pickup stop</dt>
                      <dd>{display(detail.pickupStopName)}</dd>
                    </div>
                    <div>
                      <dt>Pickup time</dt>
                      <dd>{display(detail.pickupTime)}</dd>
                    </div>
                  </dl>
                </section>

                <section>
                  <h4>Journey</h4>
                  <dl className="ad-orders-dl">
                    <div>
                      <dt>From</dt>
                      <dd>{display(detail.journeyFrom)}</dd>
                    </div>
                    <div>
                      <dt>To</dt>
                      <dd>{display(detail.journeyTo)}</dd>
                    </div>
                    <div>
                      <dt>Date</dt>
                      <dd>{display(detail.journeyDate)}</dd>
                    </div>
                    <div>
                      <dt>Bus number</dt>
                      <dd>{display(detail.busNumber)}</dd>
                    </div>
                    <div>
                      <dt>Seat number</dt>
                      <dd>{display(detail.seatNumber)}</dd>
                    </div>
                  </dl>
                </section>

                <section>
                  <h4>Order items</h4>
                  {detail.items.length === 0 ? (
                    <p className="ad-orders__hint">
                      No line items returned for this order.
                    </p>
                  ) : (
                    <div className="ad-table-wrap">
                      <table className="ad-table">
                        <thead>
                          <tr>
                            <th>Item</th>
                            <th>Qty</th>
                            <th>Unit</th>
                            <th>Line</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.items.map((item) => (
                            <tr key={item.id}>
                              <td>{item.dishName}</td>
                              <td>{item.quantity}</td>
                              <td>{money(item.unitPrice, detail.currency)}</td>
                              <td>{money(item.lineTotal, detail.currency)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section>
                  <h4>Price breakdown</h4>
                  <dl className="ad-orders-dl">
                    <div>
                      <dt>Subtotal</dt>
                      <dd>{money(detail.subtotal, detail.currency)}</dd>
                    </div>
                    <div>
                      <dt>Pickup service fee</dt>
                      <dd>{money(detail.pickupServiceFee, detail.currency)}</dd>
                    </div>
                    <div>
                      <dt>Tax</dt>
                      <dd>{money(detail.taxAmount, detail.currency)}</dd>
                    </div>
                    <div>
                      <dt>Total</dt>
                      <dd>
                        <strong>{money(detail.total, detail.currency)}</strong>
                      </dd>
                    </div>
                    <div>
                      <dt>Currency</dt>
                      <dd>{display(detail.currency)}</dd>
                    </div>
                  </dl>
                </section>
              </div>
            ) : null}
          </aside>
        </div>
      ) : null}
    </section>
  );
}
