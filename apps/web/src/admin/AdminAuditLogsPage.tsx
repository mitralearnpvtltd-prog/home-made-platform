import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  listAdminAuditLogs,
  type AdminAuditCategory,
  type AdminAuditLogsResponse,
} from "../lib/api";
import { AdminDateRangePicker } from "./AdminDateRangePicker";
import {
  ADMIN_AUDIT_MODULES,
  ADMIN_AUDIT_TABS,
  buildAdminAuditLogsQuery,
  formatAdminAuditLabel,
  type AdminAuditLogFilters,
} from "./adminAuditLogs";

const PAGE_SIZE = 50;

const EMPTY_FILTERS: AdminAuditLogFilters = {
  adminName: "",
  activity: "",
  module: "",
  status: "",
  from: "",
  to: "",
};

function KpiIcon({
  kind,
}: {
  kind: "total" | "login" | "updates" | "failed";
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
  if (kind === "total") {
    return (
      <svg {...common}>
        <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
      </svg>
    );
  }
  if (kind === "login") {
    return (
      <svg {...common}>
        <path d="M10 17l5-5-5-5M15 12H3" />
        <path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" />
      </svg>
    );
  }
  if (kind === "updates") {
    return (
      <svg {...common}>
        <path d="M4 19V5M4 19h16" />
        <path d="M8 15V9M12 15V7M16 15v-3" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8" />
      <path d="m9 9 6 6m0-6-6 6" />
    </svg>
  );
}

function formatCount(value: number): string {
  return value.toLocaleString("en-IN");
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function errorMessage(error: unknown): string {
  return error instanceof ApiError
    ? error.message
    : "Unable to load Audit Logs. Please try again.";
}

export function AdminAuditLogsPage() {
  const [category, setCategory] = useState<AdminAuditCategory>("all");
  const [filters, setFilters] = useState<AdminAuditLogFilters>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] =
    useState<AdminAuditLogFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [data, setData] = useState<AdminAuditLogsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);
    void listAdminAuditLogs(
      buildAdminAuditLogsQuery(category, appliedFilters, page, PAGE_SIZE),
      controller.signal,
    )
      .then((response) => {
        if (!controller.signal.aborted) setData(response);
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(requestError));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [category, appliedFilters, page, reloadVersion]);

  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const kpis = useMemo(
    () => [
      {
        id: "total",
        label: "Total Activities",
        value: data?.kpis.totalActivities,
        icon: "total" as const,
      },
      {
        id: "login",
        label: "Login Activities",
        value: data?.kpis.loginActivities,
        icon: "login" as const,
      },
      {
        id: "updates",
        label: "Update Activities",
        value: data?.kpis.updateActivities,
        icon: "updates" as const,
      },
      {
        id: "failed",
        label: "Failed Actions",
        value: data?.kpis.failedActions,
        icon: "failed" as const,
      },
    ],
    [data],
  );
  const dateRangeError =
    filters.from && filters.to && filters.from > filters.to
      ? "Start date must be on or before end date."
      : null;

  function updateFilter<K extends keyof AdminAuditLogFilters>(
    key: K,
    value: AdminAuditLogFilters[K],
  ) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dateRangeError) return;
    setPage(1);
    setAppliedFilters({ ...filters });
  }

  function clearFilters() {
    setFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setPage(1);
  }

  return (
    <section className="ad-audit" aria-labelledby="ad-audit-title">
      <header className="ad-audit__head">
        <div>
          <h2 id="ad-audit-title">Audit Logs</h2>
          <p>Review recorded Admin activity and security events.</p>
        </div>
      </header>

      <div className="ad-audit__kpis" aria-label="Audit activity summary">
        {kpis.map((kpi) => (
          <article className="ad-orders__kpi ad-audit__kpi" key={kpi.id}>
            <div className="ad-orders__kpi-icon">
              <KpiIcon kind={kpi.icon} />
            </div>
            <div className="ad-orders__kpi-body">
              <span className="ad-orders__kpi-label">{kpi.label}</span>
              <strong className="ad-orders__kpi-value">
                {kpi.value === undefined ? "—" : formatCount(kpi.value)}
              </strong>
            </div>
          </article>
        ))}
      </div>

      <div
        className="ad-audit__tabs"
        role="tablist"
        aria-label="Audit activity categories"
      >
        {ADMIN_AUDIT_TABS.map((tab) => (
          <button
            key={tab.id}
            id={`audit-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={category === tab.id}
            className={category === tab.id ? "is-active" : ""}
            onClick={() => {
              setCategory(tab.id);
              setPage(1);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <form className="ad-audit__filters" onSubmit={applyFilters}>
        <label>
          <span>Admin name</span>
          <input
            type="search"
            maxLength={80}
            value={filters.adminName}
            onChange={(event) => updateFilter("adminName", event.target.value)}
            placeholder="Search Admin"
          />
        </label>
        <label>
          <span>Activity</span>
          <input
            type="search"
            maxLength={80}
            value={filters.activity}
            onChange={(event) => updateFilter("activity", event.target.value)}
            placeholder="Search activity"
          />
        </label>
        <label>
          <span>Module</span>
          <select
            value={filters.module}
            onChange={(event) => updateFilter("module", event.target.value)}
          >
            <option value="">All modules</option>
            {ADMIN_AUDIT_MODULES.map((module) => (
              <option key={module.value} value={module.value}>
                {module.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Status</span>
          <select
            value={filters.status}
            onChange={(event) =>
              updateFilter("status", event.target.value as AdminAuditLogFilters["status"])
            }
          >
            <option value="">All statuses</option>
            <option value="success">Success</option>
            <option value="failed">Failed</option>
          </select>
        </label>
        <div className="ad-audit__date-filter">
          <AdminDateRangePicker
            from={filters.from}
            to={filters.to}
            compact
            error={dateRangeError}
            onChange={({ from, to }) => {
              updateFilter("from", from);
              updateFilter("to", to);
            }}
          />
        </div>
        <div className="ad-audit__filter-actions">
          <button className="ad-btn ad-btn--primary" type="submit" disabled={Boolean(dateRangeError)}>
            Apply filters
          </button>
          <button className="ad-btn ad-btn--ghost" type="button" onClick={clearFilters}>
            Clear
          </button>
        </div>
      </form>

      <section className="ad-audit__table-card" aria-label="Audit activity">
        <div className="ad-audit__table-heading">
          <h3>Activity</h3>
          <span>{data ? `${formatCount(data.total)} records` : ""}</span>
        </div>
        {loading ? (
          <div className="ad-audit__state" role="status">Loading audit activities…</div>
        ) : error ? (
          <div className="ad-audit__state ad-audit__state--error" role="alert">
            <p>{error}</p>
            <button
              className="ad-btn ad-btn--ghost"
              type="button"
              onClick={() => setReloadVersion((version) => version + 1)}
            >
              Try again
            </button>
          </div>
        ) : data?.items.length ? (
          <div className="ad-table-wrap">
            <table className="ad-table ad-audit__table">
              <thead>
                <tr>
                  <th scope="col">Admin Name</th>
                  <th scope="col">Activity</th>
                  <th scope="col">Module</th>
                  <th scope="col">Details</th>
                  <th scope="col">Date &amp; Time</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td>{item.adminName || "System / Unverified attempt"}</td>
                    <td>{formatAdminAuditLabel(item.action)}</td>
                    <td>{formatAdminAuditLabel(item.module)}</td>
                    <td className="ad-audit__details">{item.description}</td>
                    <td>{formatDateTime(item.occurredAt)}</td>
                    <td>
                      <span className={`ad-audit__status is-${item.status}`}>
                        {item.status === "success" ? "Success" : "Failed"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ad-audit__state">
            <strong>No audit activities found</strong>
            <p>Try changing the category or filters.</p>
          </div>
        )}
        {!loading && !error ? (
          <footer className="ad-audit__pagination">
            <span>
              {data?.total
                ? `Page ${page} of ${pageCount}`
                : "Page 1 of 1"}
            </span>
            <div>
              <button
                className="ad-btn ad-btn--ghost"
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </button>
              <button
                className="ad-btn ad-btn--ghost"
                type="button"
                disabled={!data || page >= pageCount}
                onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
              >
                Next
              </button>
            </div>
          </footer>
        ) : null}
      </section>
    </section>
  );
}
