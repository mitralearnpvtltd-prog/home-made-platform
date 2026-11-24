import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  getAdminAnalyticsChefs,
  getAdminAnalyticsCustomers,
  getAdminAnalyticsMetrics,
  getAdminAnalyticsOverview,
  getAdminAnalyticsRevenue,
  getAdminAnalyticsRiders,
  type AdminAnalyticsChefs,
  type AdminAnalyticsCustomers,
  type AdminAnalyticsDayPoint,
  type AdminAnalyticsMetrics,
  type AdminAnalyticsNamedCount,
  type AdminAnalyticsOverview,
  type AdminAnalyticsRevenue,
  type AdminAnalyticsRiders,
} from "../lib/api";
import { AdminDateRangePicker } from "./AdminDateRangePicker";

type AnalyticsTab =
  | "overview"
  | "revenue"
  | "chefs"
  | "riders"
  | "customers";

type DatePreset =
  | "today"
  | "last7"
  | "last30"
  | "thisMonth"
  | "custom";

const TABS: Array<{ id: AnalyticsTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "revenue", label: "Revenue" },
  { id: "chefs", label: "Home Chefs" },
  { id: "riders", label: "Riders" },
  { id: "customers", label: "Customers" },
];

const DATE_PRESETS: Array<{ value: DatePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "last7", label: "Last 7 Days" },
  { value: "last30", label: "Last 30 Days" },
  { value: "thisMonth", label: "This Month" },
  { value: "custom", label: "Custom Range" },
];

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function istTodayYmd(): string {
  const ist = new Date(
    new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }),
  );
  return `${ist.getFullYear()}-${pad2(ist.getMonth() + 1)}-${pad2(ist.getDate())}`;
}

function istAddDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return `${utc.getUTCFullYear()}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}`;
}

function isValidYmd(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m! - 1 &&
    date.getUTCDate() === d
  );
}

function resolvePresetRange(
  preset: DatePreset,
  customFrom: string,
  customTo: string,
): { from: string; to: string } | null {
  const today = istTodayYmd();
  if (preset === "today") return { from: today, to: today };
  if (preset === "last7") return { from: istAddDaysYmd(today, -6), to: today };
  if (preset === "last30") return { from: istAddDaysYmd(today, -29), to: today };
  if (preset === "thisMonth") {
    return { from: `${today.slice(0, 7)}-01`, to: today };
  }
  if (!customFrom || !customTo) return null;
  return { from: customFrom, to: customTo };
}

function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("en-IN");
}

function money(value: number | null | undefined, currency = "INR") {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(value);
}

function KpiIcon({
  kind,
}: {
  kind: "orders" | "revenue" | "customers" | "chefs" | "riders";
}) {
  const common = {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (kind === "orders") {
    return (
      <svg {...common}>
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
      </svg>
    );
  }
  if (kind === "revenue") {
    return (
      <svg {...common}>
        <path d="M4 19V5M4 19h16" />
        <path d="M8 15V9M12 15V7M16 15v-3" />
      </svg>
    );
  }
  if (kind === "customers") {
    return (
      <svg {...common}>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20v-1a4 4 0 0 1 4-4h4" />
        <circle cx="17" cy="9" r="2.5" />
        <path d="M21 20v-1a3 3 0 0 0-3-3h0" />
      </svg>
    );
  }
  if (kind === "chefs") {
    return (
      <svg {...common}>
        <path d="M7 4v9M7 13c0 2.5 1.5 4 3 5v2" />
        <path d="M5 7h4M17 4v16M15 8h4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 8v4l2.5 1.5" />
      <path d="M5 19h14" />
    </svg>
  );
}

function BarChart({
  title,
  points,
  valuePrefix = "",
  emptyLabel = "No data in this range",
}: {
  title: string;
  points: AdminAnalyticsDayPoint[] | AdminAnalyticsNamedCount[];
  valuePrefix?: string;
  emptyLabel?: string;
}) {
  const normalized = points.map((p) => {
    if ("date" in p) {
      return { label: p.date.slice(5), value: p.value, full: p.date };
    }
    return { label: p.label, value: p.count, full: p.label };
  });
  const max = Math.max(...normalized.map((p) => p.value), 0);
  const hasData = normalized.some((p) => p.value > 0);

  return (
    <article className="ad-analytics__chart-card">
      <h3>{title}</h3>
      {!hasData ? (
        <p className="ad-analytics__chart-empty">{emptyLabel}</p>
      ) : (
        <div className="ad-analytics__bars" role="img" aria-label={title}>
          {normalized.map((p) => {
            const height = max > 0 ? Math.max(4, (p.value / max) * 100) : 0;
            return (
              <div key={p.full} className="ad-analytics__bar-col" title={`${p.full}: ${valuePrefix}${p.value}`}>
                <div className="ad-analytics__bar-track">
                  <div
                    className="ad-analytics__bar"
                    style={{ height: `${height}%` }}
                  />
                </div>
                <span className="ad-analytics__bar-label">{p.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}

const PIE_COLORS = ["#c45c3e", "#2f6f4e", "#c9a227", "#5b6b7c", "#8b5a2b", "#3d5a80"];

function PieChart({
  title,
  slices,
  emptyLabel = "No data",
}: {
  title: string;
  slices: AdminAnalyticsNamedCount[];
  emptyLabel?: string;
}) {
  const total = slices.reduce((sum, s) => sum + s.count, 0);
  const size = 160;
  const radius = 64;
  const cx = size / 2;
  const cy = size / 2;

  let angle = -Math.PI / 2;
  const paths = slices
    .filter((s) => s.count > 0)
    .map((s, index) => {
      const sweep = total > 0 ? (s.count / total) * Math.PI * 2 : 0;
      const start = angle;
      angle += sweep;
      const x1 = cx + radius * Math.cos(start);
      const y1 = cy + radius * Math.sin(start);
      const x2 = cx + radius * Math.cos(angle);
      const y2 = cy + radius * Math.sin(angle);
      const large = sweep > Math.PI ? 1 : 0;
      const d = `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`;
      return {
        id: s.id,
        label: s.label,
        count: s.count,
        d,
        color: PIE_COLORS[index % PIE_COLORS.length]!,
      };
    });

  return (
    <article className="ad-analytics__chart-card">
      <h3>{title}</h3>
      {total === 0 ? (
        <p className="ad-analytics__chart-empty">{emptyLabel}</p>
      ) : (
        <div className="ad-analytics__pie-wrap">
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
            {paths.map((p) => (
              <path key={p.id} d={p.d} fill={p.color} />
            ))}
          </svg>
          <ul className="ad-analytics__legend">
            {slices.map((s, index) => (
              <li key={s.id}>
                <span
                  className="ad-analytics__swatch"
                  style={{ background: PIE_COLORS[index % PIE_COLORS.length] }}
                />
                <span>
                  {s.label} · {formatCount(s.count)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

function RankList({
  title,
  rows,
  emptyLabel,
}: {
  title: string;
  rows: Array<{ id: string; label: string; valueLabel: string }>;
  emptyLabel: string;
}) {
  return (
    <article className="ad-analytics__chart-card">
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="ad-analytics__chart-empty">{emptyLabel}</p>
      ) : (
        <ol className="ad-analytics__rank">
          {rows.map((row, index) => (
            <li key={row.id}>
              <span className="ad-analytics__rank-n">{index + 1}</span>
              <span className="ad-analytics__rank-label">{row.label}</span>
              <strong>{row.valueLabel}</strong>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}

export function AdminAnalyticsPage({
  initialTab = "overview",
}: {
  initialTab?: AnalyticsTab;
}) {
  const [tab, setTab] = useState<AnalyticsTab>(initialTab);
  const [preset, setPreset] = useState<DatePreset>("last30");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [rangeError, setRangeError] = useState<string | null>(null);

  const [metrics, setMetrics] = useState<AdminAnalyticsMetrics | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminAnalyticsOverview | null>(null);
  const [revenue, setRevenue] = useState<AdminAnalyticsRevenue | null>(null);
  const [chefs, setChefs] = useState<AdminAnalyticsChefs | null>(null);
  const [riders, setRiders] = useState<AdminAnalyticsRiders | null>(null);
  const [customers, setCustomers] = useState<AdminAnalyticsCustomers | null>(
    null,
  );
  const [tabLoading, setTabLoading] = useState(false);
  const [tabError, setTabError] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const appliedRange = useMemo(() => {
    if (preset === "custom") {
      if (!isValidYmd(customFrom) || !isValidYmd(customTo)) return null;
      if (customFrom > customTo) return null;
      return { from: customFrom, to: customTo };
    }
    return resolvePresetRange(preset, customFrom, customTo);
  }, [preset, customFrom, customTo]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const data = await getAdminAnalyticsMetrics(controller.signal);
        if (!controller.signal.aborted) {
          setMetrics(data);
          setMetricsError(null);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setMetrics(null);
        setMetricsError(
          err instanceof ApiError
            ? err.message
            : "Unable to load analytics metrics.",
        );
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (preset === "custom") {
      if (!isValidYmd(customFrom) || !isValidYmd(customTo)) {
        setRangeError("Custom range requires valid From and To dates.");
        return;
      }
      if (customFrom > customTo) {
        setRangeError("From date must be on or before To date.");
        return;
      }
    }
    setRangeError(null);
  }, [preset, customFrom, customTo]);

  useEffect(() => {
    // Riders are current snapshots and do not need a date range.
    if (tab !== "riders" && !appliedRange) return;

    const controller = new AbortController();
    void (async () => {
      setTabLoading(true);
      setTabError(null);
      try {
        if (tab === "overview" && appliedRange) {
          const data = await getAdminAnalyticsOverview(
            appliedRange,
            controller.signal,
          );
          if (!controller.signal.aborted) setOverview(data);
        } else if (tab === "revenue" && appliedRange) {
          const data = await getAdminAnalyticsRevenue(
            appliedRange,
            controller.signal,
          );
          if (!controller.signal.aborted) setRevenue(data);
        } else if (tab === "chefs" && appliedRange) {
          const data = await getAdminAnalyticsChefs(
            appliedRange,
            controller.signal,
          );
          if (!controller.signal.aborted) setChefs(data);
        } else if (tab === "riders") {
          const data = await getAdminAnalyticsRiders(controller.signal);
          if (!controller.signal.aborted) setRiders(data);
        } else if (tab === "customers" && appliedRange) {
          const data = await getAdminAnalyticsCustomers(
            appliedRange,
            controller.signal,
          );
          if (!controller.signal.aborted) setCustomers(data);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setTabError(
          err instanceof ApiError
            ? err.message
            : "Unable to load analytics charts.",
        );
      } finally {
        if (!controller.signal.aborted) setTabLoading(false);
      }
    })();
    return () => controller.abort();
  }, [tab, appliedRange]);

  const kpiCards = useMemo(
    () => [
      {
        id: "orders",
        label: "Total Orders",
        value: formatCount(metrics?.totalOrders),
        icon: "orders" as const,
      },
      {
        id: "revenue",
        label: "Total Revenue",
        value: metrics
          ? money(metrics.grossPaidRevenue, metrics.currency)
          : "—",
        icon: "revenue" as const,
      },
      {
        id: "customers",
        label: "Total Customers",
        value: formatCount(metrics?.totalCustomers),
        icon: "customers" as const,
      },
      {
        id: "chefs",
        label: "Total Home Chefs",
        value: formatCount(metrics?.totalHomeChefs),
        icon: "chefs" as const,
      },
      {
        id: "riders",
        label: "Total Riders",
        value: formatCount(metrics?.totalRiders),
        icon: "riders" as const,
      },
    ],
    [metrics],
  );

  const rangeLabel = appliedRange
    ? `${appliedRange.from} → ${appliedRange.to} (IST)`
    : "Select a valid date range";

  return (
    <section className="ad-analytics" aria-labelledby="ad-analytics-title">
      <header className="ad-orders__head ad-analytics__head">
        <div>
          <h2 id="ad-analytics-title">Analytics</h2>
          <p>Operations overview from live orders, payments and accounts</p>
        </div>

        <div className="ad-analytics__date-compact">
          <label className="ad-analytics__date-field">
            <span className="visually-hidden">Date range for charts</span>
            <select
              value={preset}
              aria-label="Chart date range"
              title={`Active chart range: ${rangeLabel}`}
              onChange={(event) => setPreset(event.target.value as DatePreset)}
            >
              {DATE_PRESETS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {preset !== "custom" ? (
            <span className="ad-analytics__range-chip" aria-live="polite">
              {rangeLabel}
            </span>
          ) : null}
        </div>
      </header>

      {preset === "custom" ? (
        <div className="ad-analytics__custom-panel">
          <AdminDateRangePicker
            from={customFrom}
            to={customTo}
            compact
            error={
              customFrom && customTo && customFrom > customTo
                ? "From date must be on or before To date."
                : null
            }
            onChange={({ from, to }) => {
              setCustomFrom(from);
              setCustomTo(to);
            }}
          />
          {rangeError ? (
            <p className="ad-orders__filter-error">{rangeError}</p>
          ) : null}
        </div>
      ) : null}

      {metricsError ? (
        <div className="ad-error">
          <strong>Metrics unavailable</strong>
          <p>{metricsError}</p>
        </div>
      ) : null}

      <div
        className="ad-orders__kpi-row ad-analytics__kpi-row"
        aria-label="All-time analytics metrics"
      >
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

      <div className="ad-orders__tabs" role="tablist" aria-label="Analytics sections">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`ad-orders__chip${tab === item.id ? " is-active" : ""}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tabLoading ? (
        <div className="ad-empty">
          <p>Loading analytics…</p>
        </div>
      ) : null}

      {!tabLoading && tabError ? (
        <div className="ad-error">
          <strong>Charts unavailable</strong>
          <p>{tabError}</p>
        </div>
      ) : null}

      {!tabLoading && !tabError && tab === "overview" && overview ? (
        <div className="ad-analytics__grid">
          <BarChart title="Orders over time" points={overview.ordersOverTime} />
          <BarChart
            title="Gross paid revenue over time"
            points={overview.revenueOverTime}
            valuePrefix="₹"
          />
          <PieChart
            title="Order status distribution"
            slices={overview.orderStatusDistribution}
          />
        </div>
      ) : null}

      {!tabLoading && !tabError && tab === "revenue" && revenue ? (
        <div className="ad-analytics__grid">
          <BarChart
            title="Daily gross paid revenue"
            points={revenue.grossPaidRevenueOverTime}
            valuePrefix="₹"
          />
          <PieChart
            title="Payment status distribution"
            slices={revenue.paymentStatusDistribution}
          />
          <article className="ad-analytics__chart-card">
            <h3>Revenue in range</h3>
            <p className="ad-analytics__stat">
              {money(revenue.grossPaidRevenueTotal, revenue.currency)}
            </p>
            <p className="ad-analytics__muted">
              Gross paid only · payment date = verified_at or created_at (IST)
            </p>
          </article>
        </div>
      ) : null}

      {!tabLoading && !tabError && tab === "chefs" && chefs ? (
        <div className="ad-analytics__grid">
          <BarChart
            title="Orders by chef (in range)"
            points={chefs.ordersByChef.slice(0, 12)}
          />
          <PieChart
            title="Verified vs unverified chefs"
            slices={chefs.verificationDistribution}
            emptyLabel="No cook profiles"
          />
          <RankList
            title="Top chefs by order volume"
            emptyLabel="No orders in this range"
            rows={chefs.topChefsByOrderVolume.map((row) => ({
              id: row.id,
              label: row.label,
              valueLabel: formatCount(row.count) ?? "0",
            }))}
          />
          <p className="ad-analytics__muted ad-analytics__span">
            Verification pie is a current snapshot and ignores the date range.
          </p>
        </div>
      ) : null}

      {!tabLoading && !tabError && tab === "riders" && riders ? (
        <div className="ad-analytics__grid">
          <BarChart
            title="Active assignments by rider"
            points={riders.activeAssignmentsByRider}
            emptyLabel="No active delivery assignments"
          />
          <PieChart
            title="Rider account status"
            slices={riders.accountStatusDistribution}
          />
          <p className="ad-analytics__muted ad-analytics__span">
            Rider charts are current snapshots (account status and active
            assignments). Delivery performance scores are not shown — no SLA /
            on-time fields exist.
          </p>
        </div>
      ) : null}

      {!tabLoading && !tabError && tab === "customers" && customers ? (
        <div className="ad-analytics__grid">
          <BarChart
            title="New customer registrations"
            points={customers.registrationsOverTime}
          />
          <PieChart
            title="Customer order-frequency groups"
            slices={customers.orderFrequencyDistribution}
          />
          <RankList
            title="Top customers by completed orders"
            emptyLabel="No completed orders yet"
            rows={customers.topCustomersByCompletedOrders.map((row) => ({
              id: row.id,
              label: row.label,
              valueLabel: formatCount(row.completedOrders) ?? "0",
            }))}
          />
          <p className="ad-analytics__muted ad-analytics__span">
            Frequency groups and top customers use all-time order counts.
            Registration bars use profiles.created_at within the chart range.
          </p>
        </div>
      ) : null}
    </section>
  );
}
