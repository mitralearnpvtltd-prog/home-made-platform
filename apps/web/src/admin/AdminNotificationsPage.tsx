import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  archiveAdminNotification,
  getAdminNotification,
  listAdminNotifications,
  markAdminNotificationRead,
  type AdminNotification,
  type AdminNotificationCategory,
  type AdminNotificationsResponse,
} from "../lib/api";
import { AdminDateRangePicker } from "./AdminDateRangePicker";
import {
  ADMIN_NOTIFICATION_TABS,
  buildAdminNotificationsQuery,
  EMPTY_ADMIN_NOTIFICATION_FILTERS,
  formatAdminNotificationCategory,
  formatAdminNotificationRole,
  getAdminNotificationsErrorMessage,
  type AdminNotificationFilters,
} from "./adminNotifications";

const PAGE_SIZE = 25;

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
  const migrationMessage = getAdminNotificationsErrorMessage(error);
  if (migrationMessage) return migrationMessage;
  if (error instanceof ApiError) {
    if (error.status === 401 || error.status === 403) {
      return "You no longer have permission to manage Admin notifications.";
    }
    return error.message;
  }
  return "Unable to load Admin notifications. Please try again.";
}

function NotificationIcon({ kind }: { kind: "total" | "unread" | "read" | "important" }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (kind === "total") {
    return (
      <svg {...common}>
        <path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
        <path d="M10 21h4" />
      </svg>
    );
  }
  if (kind === "unread") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
      </svg>
    );
  }
  if (kind === "read") {
    return (
      <svg {...common}>
        <path d="m5 12 4 4L19 6" />
        <circle cx="12" cy="12" r="9" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" />
    </svg>
  );
}

function formatJson(value: Record<string, unknown>): string {
  return JSON.stringify(value, null, 2);
}

export function AdminNotificationsPage() {
  const [category, setCategory] = useState<"all" | AdminNotificationCategory>("all");
  const [filters, setFilters] = useState<AdminNotificationFilters>(
    EMPTY_ADMIN_NOTIFICATION_FILTERS,
  );
  const [appliedFilters, setAppliedFilters] = useState<AdminNotificationFilters>(
    EMPTY_ADMIN_NOTIFICATION_FILTERS,
  );
  const [page, setPage] = useState(1);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [data, setData] = useState<AdminNotificationsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminNotification | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setActionError(null);
    setData(null);
    void listAdminNotifications(
      buildAdminNotificationsQuery(category, appliedFilters, page, PAGE_SIZE),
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

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError(null);
      setDetailLoading(false);
      return;
    }
    const controller = new AbortController();
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    void getAdminNotification(selectedId, controller.signal)
      .then((notification) => {
        if (!controller.signal.aborted) setDetail(notification);
      })
      .catch((requestError: unknown) => {
        if (!controller.signal.aborted) {
          setDetailError(errorMessage(requestError));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [selectedId, reloadVersion]);

  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  const kpis = useMemo(
    () => [
      { id: "total", label: "Total Notifications", value: data?.kpis.total, icon: "total" as const },
      { id: "unread", label: "Unread", value: data?.kpis.unread, icon: "unread" as const },
      { id: "read", label: "Read", value: data?.kpis.read, icon: "read" as const },
      { id: "important", label: "Important", value: data?.kpis.important, icon: "important" as const },
    ],
    [data],
  );
  const dateRangeError =
    filters.from && filters.to && filters.from > filters.to
      ? "Start date must be on or before end date."
      : null;

  function updateFilter<K extends keyof AdminNotificationFilters>(
    key: K,
    value: AdminNotificationFilters[K],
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
    setFilters(EMPTY_ADMIN_NOTIFICATION_FILTERS);
    setAppliedFilters(EMPTY_ADMIN_NOTIFICATION_FILTERS);
    setPage(1);
  }

  async function markAsRead(notification: AdminNotification) {
    if (notification.isRead || pendingId) return;
    setPendingId(notification.id);
    setActionError(null);
    try {
      await markAdminNotificationRead(notification.id);
      setReloadVersion((version) => version + 1);
    } catch (requestError) {
      setActionError(errorMessage(requestError));
    } finally {
      setPendingId(null);
    }
  }

  async function archive(notification: AdminNotification) {
    if (pendingId) return;
    const confirmed = window.confirm(
      `Archive “${notification.title}”? It will be removed from active notifications but retained in the database.`,
    );
    if (!confirmed) return;
    setPendingId(notification.id);
    setActionError(null);
    try {
      await archiveAdminNotification(notification.id);
      if (selectedId === notification.id) setSelectedId(null);
      setReloadVersion((version) => version + 1);
    } catch (requestError) {
      setActionError(errorMessage(requestError));
    } finally {
      setPendingId(null);
    }
  }

  return (
    <section className="ad-notifications" aria-labelledby="ad-notifications-title">
      <header className="ad-notifications__head">
        <div>
          <h2 id="ad-notifications-title">Notifications</h2>
          <p>Review and manage notifications across all recipient groups.</p>
        </div>
      </header>

      <div className="ad-notifications__kpis" aria-label="Notification summary">
        {kpis.map((kpi) => (
          <article className="ad-orders__kpi ad-notifications__kpi" key={kpi.id}>
            <div className="ad-orders__kpi-icon">
              <NotificationIcon kind={kpi.icon} />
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
        className="ad-notifications__tabs"
        role="tablist"
        aria-label="Notification categories"
      >
        {ADMIN_NOTIFICATION_TABS.map((tab) => (
          <button
            key={tab.id}
            id={`admin-notification-tab-${tab.id}`}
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

      <form className="ad-notifications__filters" onSubmit={applyFilters}>
        <label>
          <span>Search title or description</span>
          <input
            type="search"
            maxLength={100}
            value={filters.search}
            onChange={(event) => updateFilter("search", event.target.value)}
            placeholder="Search notifications"
          />
        </label>
        <label>
          <span>Read status</span>
          <select
            value={filters.readStatus}
            onChange={(event) =>
              updateFilter(
                "readStatus",
                event.target.value as AdminNotificationFilters["readStatus"],
              )
            }
          >
            <option value="">All statuses</option>
            <option value="unread">Unread</option>
            <option value="read">Read</option>
          </select>
        </label>
        <label>
          <span>Priority</span>
          <select
            value={filters.priority}
            onChange={(event) =>
              updateFilter(
                "priority",
                event.target.value as AdminNotificationFilters["priority"],
              )
            }
          >
            <option value="">All priorities</option>
            <option value="important">Important</option>
            <option value="normal">Normal</option>
          </select>
        </label>
        <div className="ad-notifications__date-filter">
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
        <div className="ad-notifications__filter-actions">
          <button
            className="ad-btn ad-btn--primary"
            type="submit"
            disabled={Boolean(dateRangeError)}
          >
            Apply filters
          </button>
          <button className="ad-btn ad-btn--ghost" type="button" onClick={clearFilters}>
            Clear
          </button>
        </div>
      </form>

      {actionError ? (
        <div className="ad-notifications__action-error" role="alert">
          <span>{actionError}</span>
          <button
            type="button"
            className="ad-btn ad-btn--ghost ad-btn--small"
            onClick={() => setReloadVersion((version) => version + 1)}
          >
            Refresh
          </button>
        </div>
      ) : null}

      <section className="ad-notifications__table-card" aria-label="Notifications">
        <div className="ad-notifications__table-heading">
          <h3>Notification list</h3>
          <span>{data ? `${formatCount(data.total)} records` : ""}</span>
        </div>
        {loading ? (
          <div className="ad-notifications__state" role="status">
            Loading notifications…
          </div>
        ) : error ? (
          <div className="ad-notifications__state ad-notifications__state--error" role="alert">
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
            <table className="ad-table ad-notifications__table">
              <thead>
                <tr>
                  <th scope="col">Notification Title</th>
                  <th scope="col">Description</th>
                  <th scope="col">Date &amp; Time</th>
                  <th scope="col">Status</th>
                  <th scope="col">Priority</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((notification) => (
                  <tr key={notification.id}>
                    <td>
                      <div className="ad-notifications__title-cell">
                        <strong>{notification.title}</strong>
                        <small>
                          {formatAdminNotificationCategory(notification.category)}
                        </small>
                      </div>
                    </td>
                    <td className="ad-notifications__description">
                      {notification.description}
                    </td>
                    <td>{formatDateTime(notification.createdAt)}</td>
                    <td>
                      <span
                        className={`ad-notifications__status ${
                          notification.isRead ? "is-read" : "is-unread"
                        }`}
                      >
                        {notification.isRead ? "Read" : "Unread"}
                      </span>
                    </td>
                    <td>
                      <span
                        className={`ad-notifications__priority is-${notification.priority}`}
                      >
                        {notification.priority === "important"
                          ? "Important"
                          : "Normal"}
                      </span>
                    </td>
                    <td>
                      <div className="ad-notifications__actions">
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost ad-btn--small"
                          disabled={notification.isRead || pendingId === notification.id}
                          onClick={() => void markAsRead(notification)}
                        >
                          {pendingId === notification.id && !notification.isRead
                            ? "Saving…"
                            : "Mark as Read"}
                        </button>
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost ad-btn--small"
                          disabled={Boolean(pendingId)}
                          onClick={() => setSelectedId(notification.id)}
                        >
                          View Details
                        </button>
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost ad-btn--small"
                          disabled={Boolean(pendingId)}
                          onClick={() => void archive(notification)}
                        >
                          Archive
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ad-notifications__state">
            <strong>No notifications found</strong>
            <p>Try changing the category or filters.</p>
          </div>
        )}
        {!loading && !error ? (
          <footer className="ad-notifications__pagination">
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

      {selectedId ? (
        <div
          className="ad-orders-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-notification-detail-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close notification details"
            onClick={() => setSelectedId(null)}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-notification-detail-title">
                  {detailLoading && !detail
                    ? "Loading notification…"
                    : detail?.title ?? "Notification details"}
                </h3>
                <p>Full notification and recipient information</p>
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
              <div className="ad-notifications__detail-state" role="status">
                Loading details…
              </div>
            ) : detailError ? (
              <div className="ad-notifications__detail-state ad-notifications__state--error" role="alert">
                <p>{detailError}</p>
              </div>
            ) : detail ? (
              <div className="ad-notifications__detail-body">
                <section>
                  <h4>Notification</h4>
                  <dl>
                    <div><dt>Title</dt><dd>{detail.title}</dd></div>
                    <div><dt>Description</dt><dd>{detail.description}</dd></div>
                    <div><dt>Category</dt><dd>{formatAdminNotificationCategory(detail.category)}</dd></div>
                    <div><dt>Source category</dt><dd>{detail.sourceCategory ? detail.sourceCategory.replace(/_/g, " ") : "—"}</dd></div>
                    <div><dt>Icon type</dt><dd>{detail.iconType || "—"}</dd></div>
                    <div><dt>Status</dt><dd>{detail.isRead ? "Read" : "Unread"}</dd></div>
                    <div><dt>Priority</dt><dd>{detail.priority === "important" ? "Important" : "Normal"}</dd></div>
                    <div><dt>Date &amp; Time</dt><dd>{formatDateTime(detail.createdAt)}</dd></div>
                    <div><dt>Read at</dt><dd>{detail.readAt ? formatDateTime(detail.readAt) : "—"}</dd></div>
                    <div><dt>Action URL</dt><dd>{detail.actionUrl || "—"}</dd></div>
                  </dl>
                </section>
                <section>
                  <h4>Recipient</h4>
                  <dl>
                    <div><dt>Name</dt><dd>{detail.recipient.name || "Name unavailable"}</dd></div>
                    <div><dt>Profile ID</dt><dd>{detail.recipient.id}</dd></div>
                    <div>
                      <dt>Roles</dt>
                      <dd>
                        {detail.recipient.roleCodes.length
                          ? detail.recipient.roleCodes
                              .map(formatAdminNotificationRole)
                              .join(", ")
                          : "No assigned role"}
                      </dd>
                    </div>
                  </dl>
                </section>
                <section>
                  <h4>Metadata</h4>
                  <pre>{formatJson(detail.metadata)}</pre>
                </section>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
