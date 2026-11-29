import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  getAdminDashboard,
  type AdminDashboard,
  type AdminOrderStatusCounts,
} from "../lib/api";
import { navigate, PATHS } from "../navigation";

function money(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

function formatStatusLabel(status: string) {
  if (status === "confirmed") return "Accept";
  return status.replace(/_/g, " ");
}

function greetingForNow(date = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      hour12: false,
    }).format(date),
  );
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

/** Live-order table filters — real Aahaa `orders.status` values only. */
const ORDER_FILTER_STEPS: Array<{
  key: keyof AdminOrderStatusCounts;
  label: string;
}> = [
  { key: "placed", label: "Placed" },
  { key: "confirmed", label: "Accept" },
  { key: "preparing", label: "Preparing" },
  { key: "ready_for_pickup", label: "Ready for Pickup" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
];

/**
 * Reference pipeline labels. Counts use live status totals where a status exists;
 * rider/delivery mid-stages are not in schema yet → shown as "—".
 */
const PIPELINE_STEPS: Array<{
  id: string;
  label: string;
  source?: keyof AdminOrderStatusCounts;
}> = [
  { id: "new", label: "New", source: "placed" },
  { id: "accepted", label: "Accepted", source: "confirmed" },
  { id: "preparing", label: "Preparing", source: "preparing" },
  { id: "ready", label: "Ready", source: "ready_for_pickup" },
  { id: "rider_assigned", label: "Rider Assigned" },
  { id: "picked_up", label: "Picked Up" },
  { id: "out_for_delivery", label: "Out for Delivery" },
  { id: "delivered", label: "Delivered", source: "completed" },
];

type KpiIcon =
  | "orders"
  | "active"
  | "completed"
  | "cancelled"
  | "revenue"
  | "net"
  | "chefs"
  | "riders"
  | "customers"
  | "time"
  | "success"
  | "aov";

type KpiCard = {
  label: string;
  value: string;
  unavailable?: boolean;
  icon: KpiIcon;
};

function KpiGlyph({ icon }: { icon: KpiIcon }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (icon) {
    case "orders":
      return (
        <svg {...common}>
          <path d="M6 7h12l-1 12H7L6 7Z" />
          <path d="M9 7a3 3 0 0 1 6 0" />
        </svg>
      );
    case "active":
      return (
        <svg {...common}>
          <path d="M4 12h3l2-5 4 10 2-5h5" />
        </svg>
      );
    case "completed":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="m8.5 12.5 2.2 2.2 4.8-5" />
        </svg>
      );
    case "cancelled":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="m9 9 6 6M15 9l-6 6" />
        </svg>
      );
    case "revenue":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 7v10M9.5 9.5c.6-1 1.5-1.5 2.5-1.5 1.4 0 2.5.8 2.5 2s-1.1 2-2.5 2h-1c-1.4 0-2.5.8-2.5 2s1.1 2 2.5 2c1 0 1.9-.5 2.5-1.5" />
        </svg>
      );
    case "net":
      return (
        <svg {...common}>
          <path d="M4 16 9 11l3.5 3.5L20 7" />
          <path d="M15 7h5v5" />
        </svg>
      );
    case "chefs":
      return (
        <svg {...common}>
          <path d="M8.5 20v-5.5A3.5 3.5 0 0 1 12 11a3.5 3.5 0 0 1 3.5 3.5V20" />
          <path d="M7 11c0-2.2 1.8-4 4-4h2c2.2 0 4 1.8 4 4" />
          <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
        </svg>
      );
    case "riders":
      return (
        <svg {...common}>
          <circle cx="6.5" cy="16.5" r="2.5" />
          <circle cx="17.5" cy="16.5" r="2.5" />
          <path d="M9 16.5h5.5L12 9H8.5" />
          <path d="M12 9h3l2 4" />
        </svg>
      );
    case "customers":
      return (
        <svg {...common}>
          <circle cx="9" cy="9" r="3" />
          <circle cx="16.5" cy="10" r="2.5" />
          <path d="M3.5 18.5a5.5 5.5 0 0 1 11 0" />
          <path d="M14 18.5a4.5 4.5 0 0 1 6.5 0" />
        </svg>
      );
    case "time":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4.5L15 15" />
        </svg>
      );
    case "success":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <circle cx="12" cy="12" r="3" />
          <path d="M12 4v2M12 18v2M4 12h2M18 12h2" />
        </svg>
      );
    case "aov":
      return (
        <svg {...common}>
          <path d="M6 8h12l-1.2 10.2a1.5 1.5 0 0 1-1.5 1.3H8.7a1.5 1.5 0 0 1-1.5-1.3L6 8Z" />
          <path d="M9 8V7a3 3 0 0 1 6 0v1" />
        </svg>
      );
  }
}

function RevenueChart({
  series,
}: {
  series: AdminDashboard["salesOverview"];
}) {
  const maxRevenue = Math.max(...series.map((point) => point.revenue), 1);
  const maxOrders = Math.max(...series.map((point) => point.orderCount), 1);
  const width = 560;
  const height = 210;
  const padX = 28;
  const padY = 24;
  const gap = (width - padX * 2) / Math.max(series.length, 1);
  const plotH = height - padY * 2;

  if (series.every((point) => point.orderCount === 0 && point.revenue === 0)) {
    return (
      <div className="ad-chart__empty">
        No orders or gross paid revenue in the last 14 days yet.
      </div>
    );
  }

  const linePoints = series
    .map((point, index) => {
      const x = padX + index * gap + gap * 0.5;
      const y = height - padY - (point.orderCount / maxOrders) * plotH;
      return `${x},${y}`;
    })
    .join(" ");

  return (
    <svg
      className="ad-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Orders count and gross paid revenue over the last 14 days"
    >
      {series.map((point, index) => {
        const barHeight = (point.revenue / maxRevenue) * plotH;
        const x = padX + index * gap + gap * 0.18;
        const y = height - padY - barHeight;
        const barWidth = gap * 0.64;
        return (
          <g key={point.date}>
            <rect
              x={x}
              y={y}
              width={barWidth}
              height={Math.max(barHeight, 2)}
              rx={5}
              fill={point.revenue > 0 ? "#ff4b2b" : "#f0e4e1"}
              opacity={0.85}
            >
              <title>
                {point.date}: {money(point.revenue)} paid · {point.orderCount} orders
              </title>
            </rect>
            {index % 2 === 0 ? (
              <text
                x={x + barWidth / 2}
                y={height - 6}
                textAnchor="middle"
                fontSize="9"
                fill="#887067"
              >
                {point.date.slice(5)}
              </text>
            ) : null}
          </g>
        );
      })}
      <polyline
        points={linePoints}
        fill="none"
        stroke="#290600"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {series.map((point, index) => {
        const x = padX + index * gap + gap * 0.5;
        const y = height - padY - (point.orderCount / maxOrders) * plotH;
        return (
          <circle key={`dot-${point.date}`} cx={x} cy={y} r="2.5" fill="#290600" />
        );
      })}
    </svg>
  );
}

export function AdminDashboardPage() {
  const [data, setData] = useState<AdminDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [orderTab, setOrderTab] = useState<"all" | keyof AdminOrderStatusCounts>("all");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void getAdminDashboard(controller.signal)
      .then((dashboard) => setData(dashboard))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to load dashboard metrics.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  /** Reference-style 12 KPI slots — live values only; no invented trends. */
  const kpiCards = useMemo((): KpiCard[] => {
    if (!data) return [];
    const m = data.metrics;
    return [
      { label: "Total Orders", value: String(m.totalOrders), icon: "orders" },
      {
        label: "Active Orders",
        value: String(m.pendingOrders),
        icon: "active",
      },
      { label: "Completed", value: String(m.completedOrders), icon: "completed" },
      { label: "Cancelled", value: String(m.cancelledOrders), icon: "cancelled" },
      {
        label: "Revenue",
        value: money(m.totalRevenue),
        icon: "revenue",
      },
      {
        label: "Net Revenue",
        value: "—",
        unavailable: true,
        icon: "net",
      },
      {
        label: "Active Home Chefs",
        value: String(m.listedKitchens),
        icon: "chefs",
      },
      {
        label: "Active Riders",
        value: String(m.activeDeliveryPartners),
        icon: "riders",
      },
      {
        label: "Total Customers",
        value: String(m.registeredCustomers),
        icon: "customers",
      },
      {
        label: "Avg. Delivery Time",
        value: "—",
        unavailable: true,
        icon: "time",
      },
      {
        label: "Delivery Success Rate",
        value: "—",
        unavailable: true,
        icon: "success",
      },
      {
        label: "Avg. Order Value (AOV)",
        value: "—",
        unavailable: true,
        icon: "aov",
      },
    ];
  }, [data]);

  const alerts = useMemo(() => {
    if (!data) return [];
    const items: Array<{
      id: string;
      title: string;
      detail: string;
      path: string;
      tone: "warn" | "danger" | "info";
    }> = [];
    if (data.metrics.pendingCookApplications > 0) {
      items.push({
        id: "cook-apps",
        title: `${data.metrics.pendingCookApplications} pending cook application${data.metrics.pendingCookApplications === 1 ? "" : "s"}`,
        detail: "Review home chef applications awaiting a decision.",
        path: PATHS.adminCookApplications,
        tone: "warn",
      });
    }
    if (data.metrics.pendingDeliveryApplications > 0) {
      items.push({
        id: "rider-apps",
        title: `${data.metrics.pendingDeliveryApplications} pending rider application${data.metrics.pendingDeliveryApplications === 1 ? "" : "s"}`,
        detail: "Review delivery partner applications awaiting a decision.",
        path: PATHS.adminDeliveryApplications,
        tone: "warn",
      });
    }
    if (data.metrics.failedPayments > 0) {
      items.push({
        id: "failed-payments",
        title: `${data.metrics.failedPayments} failed payment${data.metrics.failedPayments === 1 ? "" : "s"}`,
        detail: "Orders with payment_status failed.",
        path: PATHS.adminOrders,
        tone: "danger",
      });
    }
    return items;
  }, [data]);

  const filteredOrders = useMemo(() => {
    if (!data) return [];
    if (orderTab === "all") return data.recentOrders;
    return data.recentOrders.filter((order) => order.status === orderTab);
  }, [data, orderTab]);

  if (loading) {
    return (
      <div className="ad-empty">
        <p>Loading live dashboard…</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="ad-error">
        <strong>Dashboard unavailable</strong>
        <p>{error ?? "No dashboard data returned."}</p>
      </div>
    );
  }

  const counts = data.metrics.orderStatusCounts;
  const generatedLabel = new Date(data.generatedAt).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
  });

  return (
    <div className="ad-dash">
      <header className="ad-dash__intro">
        <h2>
          {greetingForNow()}, Admin{" "}
          <span className="ad-dash__wave" aria-hidden="true">
            👋
          </span>
        </h2>
        <p>Here&apos;s what&apos;s happening on your platform today.</p>
        <small>Updated {generatedLabel} (IST)</small>
      </header>

      <div className="ad-metrics-stack" aria-label="Key metrics">
        <section className="ad-metrics ad-metrics--row6">
          {kpiCards.slice(0, 6).map((metric) => (
            <article
              key={metric.label}
              className={`ad-metric is-${metric.icon}${metric.unavailable ? " is-unavailable" : ""}`}
            >
              <span className={`ad-metric__icon is-${metric.icon}`} aria-hidden="true">
                <KpiGlyph icon={metric.icon} />
              </span>
              <div className="ad-metric__body">
                <small>{metric.label}</small>
                <strong>{metric.value}</strong>
              </div>
            </article>
          ))}
        </section>
        <section className="ad-metrics ad-metrics--row6">
          {kpiCards.slice(6, 12).map((metric) => (
            <article
              key={metric.label}
              className={`ad-metric is-${metric.icon}${metric.unavailable ? " is-unavailable" : ""}`}
            >
              <span className={`ad-metric__icon is-${metric.icon}`} aria-hidden="true">
                <KpiGlyph icon={metric.icon} />
              </span>
              <div className="ad-metric__body">
                <small>{metric.label}</small>
                <strong>{metric.value}</strong>
              </div>
            </article>
          ))}
        </section>
      </div>

      <section className="ad-dash__ops" aria-label="Pipeline, live operations, and alerts">
        <div className="ad-dash__ops-main">
          <article className="ad-card ad-pipeline">
            <div className="ad-card__head">
              <h2>Order Pipeline (Live)</h2>
              <small>Live counts where status exists</small>
            </div>
            <ol className="ad-pipeline__steps">
              {PIPELINE_STEPS.map((step, index) => (
                <li key={step.id} className={`ad-pipeline__step is-${step.id}`}>
                  {index > 0 ? (
                    <span className="ad-pipeline__arrow" aria-hidden="true">
                      →
                    </span>
                  ) : null}
                  <div className="ad-pipeline__body">
                    <strong>
                      {step.source != null ? counts[step.source] : "—"}
                    </strong>
                    <span>{step.label}</span>
                  </div>
                </li>
              ))}
            </ol>
          </article>

          <div className="ad-dash__ops-live" aria-label="Live operations">
            <article className="ad-card ad-dash__orders">
              <div className="ad-card__head">
                <h2>Live Orders (Recent)</h2>
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  onClick={() => navigate(PATHS.adminOrders)}
                >
                  View all
                </button>
              </div>
              <div className="ad-tabs" role="tablist" aria-label="Filter recent orders">
                <button
                  type="button"
                  role="tab"
                  className={orderTab === "all" ? "is-active" : undefined}
                  aria-selected={orderTab === "all"}
                  onClick={() => setOrderTab("all")}
                >
                  All
                </button>
                {ORDER_FILTER_STEPS.map((step) => (
                  <button
                    key={step.key}
                    type="button"
                    role="tab"
                    className={orderTab === step.key ? "is-active" : undefined}
                    aria-selected={orderTab === step.key}
                    onClick={() => setOrderTab(step.key)}
                  >
                    {step.label}
                  </button>
                ))}
              </div>
              {filteredOrders.length === 0 ? (
                <p className="ad-module-note">No recent orders in this filter.</p>
              ) : (
                <div className="ad-table-wrap">
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>Order ID</th>
                        <th>Collector</th>
                        <th>Kitchen</th>
                        <th>Pickup</th>
                        <th>Amount</th>
                        <th>Status</th>
                        <th>Payment</th>
                        <th>Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredOrders.map((order) => (
                        <tr key={order.id}>
                          <td>{order.orderNumber}</td>
                          <td>{order.collectorName}</td>
                          <td>{order.kitchenName ?? "—"}</td>
                          <td>{order.pickupStopName ?? "—"}</td>
                          <td>{money(order.total)}</td>
                          <td>
                            <span className={`ad-badge is-${order.status}`}>
                              {formatStatusLabel(order.status)}
                            </span>
                          </td>
                          <td>
                            <span className={`ad-badge is-${order.paymentStatus}`}>
                              {order.paymentStatus}
                            </span>
                          </td>
                          <td>{new Date(order.createdAt).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </article>

            <article className="ad-card ad-map-panel" aria-label="Live rider tracking">
              <div className="ad-card__head">
                <h2>Live Rider Tracking</h2>
                <small>Map</small>
              </div>
              <div className="ad-map-panel__empty">
                <strong>Tracking map not connected</strong>
                <p>
                  Partner GPS exists for delivery sessions, but there is no admin map
                  API yet. Pins and rider presence are not shown.
                </p>
                <ul className="ad-map-legend" aria-label="Legend (inactive)">
                  <li><span className="is-available" /> Available</li>
                  <li><span className="is-on-order" /> On Order</li>
                  <li><span className="is-picking" /> Picking Up</li>
                  <li><span className="is-delayed" /> Delayed</li>
                </ul>
              </div>
            </article>
          </div>
        </div>

        <article className="ad-card ad-alerts" aria-label="Operations alerts">
          <div className="ad-card__head">
            <h2>Operations Alerts ({alerts.length})</h2>
            <small>Live counts only</small>
          </div>
          {alerts.length === 0 ? (
            <p className="ad-module-note">
              No pending applications or failed payments right now.
            </p>
          ) : (
            <ul className="ad-alerts__list">
              {alerts.map((alert) => (
                <li key={alert.id}>
                  <button
                    type="button"
                    className={`ad-alerts__item is-${alert.tone}`}
                    onClick={() => navigate(alert.path)}
                  >
                    <span className={`ad-alerts__dot is-${alert.tone}`} aria-hidden="true" />
                    <span>
                      <strong>{alert.title}</strong>
                      <small>{alert.detail}</small>
                    </span>
                    <span className="ad-alerts__chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </article>
      </section>

      <section className="ad-dash__quad" aria-label="Trends and rankings">
        <article className="ad-card ad-dash__quad-card">
          <div className="ad-card__head">
            <h2>Orders &amp; Revenue Trend</h2>
          </div>
          <div className="ad-dash__quad-body">
            <RevenueChart series={data.salesOverview} />
            <div className="ad-chart-legend">
              <span><i className="is-revenue" /> Gross paid revenue</span>
              <span><i className="is-orders" /> Order count</span>
            </div>
          </div>
        </article>

        <article className="ad-card ad-dash__quad-card">
          <div className="ad-card__head">
            <h2>Top Home Chefs</h2>
            <small>Today</small>
          </div>
          <div className="ad-dash__quad-body">
            <div className="ad-rank-empty">
              <p>
                Ranking is not available yet — no admin aggregate for chef order
                counts or ratings on this endpoint.
              </p>
            </div>
          </div>
        </article>

        <article className="ad-card ad-dash__quad-card">
          <div className="ad-card__head">
            <h2>Top Food Items</h2>
            <small>Today</small>
          </div>
          <div className="ad-dash__quad-body">
            <div className="ad-rank-empty">
              <p>
                Ranking is not available yet — dish sales are not returned by the
                dashboard API.
              </p>
            </div>
          </div>
        </article>

        <article className="ad-card ad-dash__quad-card ad-quick-card">
          <div className="ad-card__head">
            <h2>Quick Actions</h2>
          </div>
          <div className="ad-dash__quad-body">
            <div className="ad-quick ad-quick--cards">
              <button
                type="button"
                className="ad-quick__card is-rider"
                disabled
                title="Assign rider is not available — no admin assign API yet"
              >
                <span className="ad-quick__icon" aria-hidden="true">
                  <KpiGlyph icon="riders" />
                </span>
                <strong>Assign Rider</strong>
              </button>
              <button
                type="button"
                className="ad-quick__card is-chef"
                onClick={() => navigate(PATHS.adminCookApplications)}
              >
                <span className="ad-quick__icon" aria-hidden="true">
                  <KpiGlyph icon="chefs" />
                </span>
                <strong>Approve Chef</strong>
              </button>
              <button
                type="button"
                className="ad-quick__card is-menu"
                onClick={() => navigate(PATHS.adminFoodMenu)}
              >
                <span className="ad-quick__icon" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7 4v9M7 13c0 2.5 1.5 4 3 5v2" />
                    <path d="M5 7h4M17 4v16M15 8h4" />
                  </svg>
                </span>
                <strong>Manage Menu</strong>
              </button>
              <button
                type="button"
                className="ad-quick__card is-offer"
                onClick={() => navigate(PATHS.adminPromotionsCreate)}
              >
                <span className="ad-quick__icon" aria-hidden="true">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 3 4.5 7.5v9L12 21l7.5-4.5v-9L12 3Z" />
                    <path d="M12 12 4.5 7.5M12 12l7.5-4.5M12 12v9" />
                  </svg>
                </span>
                <strong>Create Offer</strong>
              </button>
            </div>
          </div>
        </article>
      </section>
    </div>
  );
}
