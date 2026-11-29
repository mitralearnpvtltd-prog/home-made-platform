import { useEffect, useMemo, useState, useTransition } from "react";
import {
  ApiError,
  getAdminReviewCustomerContext,
  getAdminReviewOrderContext,
  listAdminReviewHistory,
  listAdminReviewReports,
  listAdminReviews,
  moderateAdminReview,
  updateAdminReviewReport,
  type AdminReviewAction,
  type AdminReviewCustomerContext,
  type AdminReviewModerationEvent,
  type AdminReviewOrderContext,
  type AdminReviewRecord,
  type AdminReviewReport,
} from "../lib/api";
import {
  clampReviewPage,
  filterAdminReviews,
  filterAdminReports,
  loadAllAdminReviews,
  loadAllAdminReviewReports,
  reviewStatus,
  reviewTypeLabel,
  summarizeAdminReviews,
  type AdminReviewFilters,
  type AdminReviewTab,
} from "./adminReviews";

const PAGE_SIZE = 25;
const API_PAGE_SIZE = 100;
const REVIEW_TABS: Array<{ id: AdminReviewTab; label: string }> = [
  { id: "all", label: "All Reviews" },
  { id: "food", label: "Food Reviews" },
  { id: "home_chef", label: "Home Chef Reviews" },
  { id: "rider", label: "Rider Reviews" },
  { id: "reported", label: "Reported Reviews" },
];

const INITIAL_FILTERS: AdminReviewFilters = {
  tab: "all",
  query: "",
  rating: null,
  type: "",
  status: "",
};

type AdminReviewFilterDraft = Omit<AdminReviewFilters, "tab">;

const INITIAL_FILTER_DRAFT: AdminReviewFilterDraft = {
  query: "",
  rating: null,
  type: "",
  status: "",
};

type ReviewKpiIconKind = "total" | "average" | "five-star" | "reported";

function ReviewKpiIcon({ kind }: { kind: ReviewKpiIconKind }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  switch (kind) {
    case "total":
      return (
        <svg {...common}>
          <rect x="5" y="3.5" width="14" height="17" rx="2" />
          <path d="M8 8h8m-8 4h8m-8 4h4" />
        </svg>
      );
    case "average":
      return (
        <svg {...common}>
          <path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />
        </svg>
      );
    case "five-star":
      return (
        <svg {...common}>
          <circle cx="12" cy="10" r="8" />
          <path d="m12 5.7 1.3 2.7 3 .4-2.2 2.1.5 3-2.6-1.4-2.6 1.4.5-3-2.2-2.1 3-.4L12 5.7Z" />
          <path d="m8 17-1 4 5-2 5 2-1-4" />
        </svg>
      );
    case "reported":
      return (
        <svg {...common}>
          <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2V11.5A7.5 7.5 0 0 1 10.5 4h2A7.5 7.5 0 0 1 20 11.5Z" />
          <path d="M12 8v4m0 3h.01" />
        </svg>
      );
  }
}

function messageOf(error: unknown, fallback: string): string {
  return error instanceof ApiError || error instanceof Error
    ? error.message
    : fallback;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });
}

function ratingValue(value: number | string): number {
  const rating = Number(value);
  return Number.isFinite(rating) ? rating : 0;
}

function reportStatus(reports: AdminReviewReport[]): string {
  if (reports.length === 0) return "No reports";
  const open = reports.filter((report) => report.status === "open").length;
  const resolved = reports.filter((report) => report.status === "resolved").length;
  const dismissed = reports.filter((report) => report.status === "dismissed").length;
  return [
    open ? `${open} open` : "",
    resolved ? `${resolved} resolved` : "",
    dismissed ? `${dismissed} dismissed` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function AdminReviewDialog({
  review,
  reports,
  reportsLoading,
  reportsError,
  onRetryReports,
  onClose,
}: {
  review: AdminReviewRecord;
  reports: AdminReviewReport[];
  reportsLoading: boolean;
  reportsError: string | null;
  onRetryReports: () => void;
  onClose: () => void;
}) {
  const [history, setHistory] = useState<AdminReviewModerationEvent[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [customer, setCustomer] = useState<AdminReviewCustomerContext | null>(null);
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerError, setCustomerError] = useState<string | null>(null);
  const [order, setOrder] = useState<AdminReviewOrderContext | null>(null);
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [customerRequestVersion, setCustomerRequestVersion] = useState(0);
  const [orderRequestVersion, setOrderRequestVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(null);
    void listAdminReviewHistory(review.id, controller.signal)
      .then(setHistory)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setHistoryError(messageOf(error, "Unable to load moderation history."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [review.id]);

  useEffect(() => {
    if (customerRequestVersion === 0 || !review.author_profile_id) return;
    const controller = new AbortController();
    setCustomerLoading(true);
    setCustomerError(null);
    setCustomer(null);
    void getAdminReviewCustomerContext(review.author_profile_id, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setCustomer(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setCustomerError(messageOf(error, "Customer details are unavailable."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCustomerLoading(false);
      });
    return () => controller.abort();
  }, [customerRequestVersion, review.author_profile_id]);

  useEffect(() => {
    if (orderRequestVersion === 0 || !review.order_id) return;
    const controller = new AbortController();
    setOrderLoading(true);
    setOrderError(null);
    setOrder(null);
    void getAdminReviewOrderContext(review.order_id, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setOrder(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setOrderError(messageOf(error, "Order details are unavailable."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setOrderLoading(false);
      });
    return () => controller.abort();
  }, [orderRequestVersion, review.order_id]);

  return (
    <div className="ad-reviews__overlay" role="presentation">
      <button
        type="button"
        className="ad-reviews__backdrop"
        aria-label="Close review details"
        onClick={onClose}
      />
      <section
        className="ad-reviews__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ad-review-dialog-title"
      >
        <header className="ad-reviews__dialog-head">
          <div>
            <h2 id="ad-review-dialog-title">Review details</h2>
            <p>{reviewTypeLabel(review.review_type)} review</p>
          </div>
          <button type="button" className="ad-btn ad-btn--ghost" onClick={onClose}>
            Close
          </button>
        </header>

        <div className="ad-reviews__dialog-body">
          <div className="ad-reviews__detail-grid">
            <div>
              <span>Customer</span>
              <strong>{review.author_display_name || "Deleted customer"}</strong>
            </div>
            <div>
              <span>Rating</span>
              <strong>{ratingValue(review.rating)} / 5</strong>
            </div>
            <div>
              <span>Date</span>
              <strong>{formatDate(review.reviewed_at)}</strong>
            </div>
            <div>
              <span>Status</span>
              <strong>{reviewStatus(review)}</strong>
            </div>
          </div>

          <section className="ad-reviews__full-text">
            <h3>Review</h3>
            <p>{review.body?.trim() || "No written review."}</p>
          </section>

          <section className="ad-reviews__detail-section">
            <div className="ad-reviews__subhead">
              <h3>Related order</h3>
              {review.order_id ? (
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  onClick={() => setOrderRequestVersion((version) => version + 1)}
                >
                  {orderRequestVersion ? "Refresh order" : "View order"}
                </button>
              ) : null}
            </div>
            {!review.order_id ? <p>No linked order is available for this legacy review.</p> : null}
            {orderLoading ? <p role="status">Loading order details…</p> : null}
            {orderError ? <p className="ad-reviews__inline-error">{orderError}</p> : null}
            {order ? (
              <dl className="ad-reviews__safe-details">
                <div><dt>Order</dt><dd>{order.orderNumber}</dd></div>
                <div><dt>Status</dt><dd>{order.status.replace(/_/g, " ")}</dd></div>
                <div><dt>Placed</dt><dd>{formatDate(order.createdAt)}</dd></div>
                <div><dt>Items</dt><dd>{order.itemCount}</dd></div>
              </dl>
            ) : null}
          </section>

          <section className="ad-reviews__detail-section">
            <div className="ad-reviews__subhead">
              <h3>Customer context</h3>
              {review.author_profile_id ? (
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  onClick={() =>
                    setCustomerRequestVersion((version) => version + 1)
                  }
                >
                  {customerRequestVersion
                    ? "Refresh context"
                    : "View customer details"}
                </button>
              ) : null}
            </div>
            {!review.author_profile_id ? <p>Customer profile is unavailable.</p> : null}
            {customerLoading ? <p role="status">Loading customer context…</p> : null}
            {customerError ? (
              <p className="ad-reviews__inline-error">{customerError}</p>
            ) : null}
            {customer ? (
              <dl className="ad-reviews__safe-details">
                <div>
                  <dt>Name</dt>
                  <dd>{customer.fullName || "Deleted customer"}</dd>
                </div>
                <div>
                  <dt>Registered</dt>
                  <dd>{formatDate(customer.createdAt)}</dd>
                </div>
                <div>
                  <dt>Total orders</dt>
                  <dd>{customer.orderSummary.totalOrders}</dd>
                </div>
                <div>
                  <dt>Completed orders</dt>
                  <dd>{customer.orderSummary.completedOrders}</dd>
                </div>
              </dl>
            ) : null}
          </section>

          {reportsLoading || reportsError || reports.length > 0 ? (
            <section className="ad-reviews__detail-section">
              <h3>
                Reports
                {reportsLoading || reportsError ? "" : ` (${reports.length})`}
              </h3>
              {reportsLoading ? <p role="status">Loading report history…</p> : null}
              {reportsError ? (
                <div className="ad-error" role="alert">
                  <p>{reportsError}</p>
                  <button
                    type="button"
                    className="ad-btn ad-btn--ghost"
                    onClick={onRetryReports}
                  >
                    Retry reports
                  </button>
                </div>
              ) : null}
              {reports.map((report) => (
                <article className="ad-reviews__report" key={report.id}>
                  <div>
                    <span className={`ad-reviews__state is-${report.status}`}>
                      {report.status}
                    </span>
                    <time>{formatDate(report.created_at)}</time>
                  </div>
                  <p>{report.reason}</p>
                </article>
              ))}
            </section>
          ) : null}

          <section className="ad-reviews__detail-section">
            <h3>Moderation history</h3>
            {historyLoading ? <p role="status">Loading history…</p> : null}
            {historyError ? (
              <p className="ad-reviews__inline-error">{historyError}</p>
            ) : null}
            {history.length >= 500 ? (
              <p className="ad-reviews__inline-error">
                Showing the newest 500 events. Older history may not be shown.
              </p>
            ) : null}
            {!historyLoading && !historyError && history.length === 0 ? (
              <p>No moderation events recorded.</p>
            ) : null}
            {history.length > 0 ? (
              <ol className="ad-reviews__timeline">
                {history.map((event) => (
                  <li key={event.id}>
                    <strong>{event.action.replace(/_/g, " ")}</strong>
                    <span>{event.actor_kind} · {formatDate(event.created_at)}</span>
                    {event.note ? <p>{event.note}</p> : null}
                  </li>
                ))}
              </ol>
            ) : null}
          </section>
        </div>
      </section>
    </div>
  );
}

export function AdminReviewsPage() {
  const [reviews, setReviews] = useState<AdminReviewRecord[]>([]);
  const [reports, setReports] = useState<AdminReviewReport[]>([]);
  const [filters, setFilters] = useState<AdminReviewFilters>(INITIAL_FILTERS);
  const [filterDraft, setFilterDraft] =
    useState<AdminReviewFilterDraft>(INITIAL_FILTER_DRAFT);
  const [isApplyingFilters, startApplyingFilters] = useTransition();
  const [page, setPage] = useState(1);
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [reviewsRefreshKey, setReviewsRefreshKey] = useState(0);
  const [reportsRefreshKey, setReportsRefreshKey] = useState(0);
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setReviewsLoading(true);
    setReviewsError(null);
    setReviews([]);
    void loadAllAdminReviews(
      (cursor, pageSize, signal) =>
        listAdminReviews(
          { pageSize, ...(cursor ? { cursor } : {}) },
          signal,
        ),
      controller.signal,
      API_PAGE_SIZE,
    )
      .then(setReviews)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setReviewsError(messageOf(error, "Unable to load review records."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setReviewsLoading(false);
      });
    return () => controller.abort();
  }, [reviewsRefreshKey]);

  useEffect(() => {
    const controller = new AbortController();
    setReportsLoading(true);
    setReportsError(null);
    setReports([]);
    void loadAllAdminReviewReports(
      (pageNumber, pageSize, signal) =>
        listAdminReviewReports(
          { page: pageNumber, pageSize },
          signal,
        ),
      controller.signal,
      API_PAGE_SIZE,
    )
      .then(setReports)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setReportsError(
            messageOf(error, "Unable to load every review report."),
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setReportsLoading(false);
      });
    return () => controller.abort();
  }, [reportsRefreshKey]);

  const filteredReviews = useMemo(
    () => filterAdminReviews(reviews, reports, filters),
    [filters, reports, reviews],
  );
  const pageCount = Math.max(1, Math.ceil(filteredReviews.length / PAGE_SIZE));
  const pageReviews = filteredReviews.slice(
    (page - 1) * PAGE_SIZE,
    page * PAGE_SIZE,
  );
  const filteredReports = useMemo(
    () => filterAdminReports(reports, reviews, filters),
    [filters, reports, reviews],
  );
  const reportQueueLoading = reportsLoading || reviewsLoading;
  const reportQueueError = reportsError ?? reviewsError;
  const summary = useMemo(
    () => summarizeAdminReviews(reviews, reports),
    [reports, reviews],
  );
  useEffect(() => {
    setPage((current) =>
      clampReviewPage(current, filteredReviews.length, PAGE_SIZE),
    );
  }, [filteredReviews.length]);
  const reportsByReview = useMemo(() => {
    const result = new Map<string, AdminReviewReport[]>();
    for (const report of reports) {
      const current = result.get(report.review_id) ?? [];
      current.push(report);
      result.set(report.review_id, current);
    }
    return result;
  }, [reports]);
  const reviewsById = useMemo(
    () => new Map(reviews.map((review) => [review.id, review])),
    [reviews],
  );
  const selectedReview = reviews.find((review) => review.id === selectedReviewId);

  function applyFilters() {
    startApplyingFilters(() => {
      setFilters((current) => ({ ...current, ...filterDraft }));
      setPage(1);
    });
  }

  function resetFilters() {
    setFilterDraft(INITIAL_FILTER_DRAFT);
    startApplyingFilters(() => {
      setFilters((current) => ({ ...current, ...INITIAL_FILTER_DRAFT }));
      setPage(1);
    });
  }

  function selectTab(tab: AdminReviewTab) {
    setFilters((current) => ({ ...current, tab }));
    setPage(1);
  }

  async function runReviewAction(
    review: AdminReviewRecord,
    action: AdminReviewAction,
  ) {
    const prompts: Record<AdminReviewAction, string> = {
      hide: "Hide this review from public listings? Admins will still be able to view it.",
      unhide: "Make this review visible in public listings again?",
      delete: "Soft-delete this review? It will remain available to Admin with its moderation history.",
    };
    if (!window.confirm(prompts[action])) return;

    setActionId(review.id);
    setActionError(null);
    setSuccess(null);
    try {
      await moderateAdminReview(review.id, action);
      setSuccess(
        action === "delete"
          ? "Review soft-deleted."
          : action === "hide"
            ? "Review hidden."
            : "Review unhidden.",
      );
      setPage(1);
      setReviewsRefreshKey((key) => key + 1);
    } catch (error) {
      setActionError(messageOf(error, "Unable to update review."));
    } finally {
      setActionId(null);
    }
  }

  async function runReportAction(
    report: AdminReviewReport,
    status: "resolved" | "dismissed",
  ) {
    const verb = status === "resolved" ? "resolve" : "dismiss";
    if (!window.confirm(`Confirm ${verb} this report?`)) return;
    setActionId(report.id);
    setActionError(null);
    setSuccess(null);
    try {
      await updateAdminReviewReport(report.id, status);
      setSuccess(`Report ${status}.`);
      setReportsRefreshKey((key) => key + 1);
    } catch (error) {
      setActionError(messageOf(error, `Unable to ${verb} report.`));
    } finally {
      setActionId(null);
    }
  }

  return (
    <section className="ad-section ad-reviews" aria-labelledby="ad-reviews-title">
      <header className="ad-section__head">
        <h2 id="ad-reviews-title">Reviews &amp; Ratings</h2>
        <p>Review verified purchase feedback, reports, and moderation history.</p>
      </header>

      <section className="ad-reviews__kpis" aria-label="Review metrics">
        <article className="ad-reviews__kpi">
          <div className="ad-orders__kpi-icon ad-reviews__kpi-icon">
            <ReviewKpiIcon kind="total" />
          </div>
          <div className="ad-reviews__kpi-body">
            <span>Total Reviews</span>
            <strong>
              {reviewsLoading
                ? "…"
                : reviewsError
                  ? "Unavailable"
                  : reviews.length.toLocaleString("en-IN")}
            </strong>
            <small>Includes hidden, deleted, and legacy records</small>
          </div>
        </article>
        <article className="ad-reviews__kpi">
          <div className="ad-orders__kpi-icon ad-reviews__kpi-icon">
            <ReviewKpiIcon kind="average" />
          </div>
          <div className="ad-reviews__kpi-body">
            <span>Average Rating</span>
            <strong>
              {reviewsLoading || reviewsError || summary.averageRating === null
                ? reviewsLoading
                  ? "…"
                  : reviewsError
                    ? "Unavailable"
                    : "—"
                : summary.averageRating.toFixed(1)}
            </strong>
            <small>Visible, non-deleted reviews</small>
          </div>
        </article>
        <article className="ad-reviews__kpi">
          <div className="ad-orders__kpi-icon ad-reviews__kpi-icon">
            <ReviewKpiIcon kind="five-star" />
          </div>
          <div className="ad-reviews__kpi-body">
            <span>5-Star Reviews</span>
            <strong>
              {reviewsLoading
                ? "…"
                : reviewsError
                  ? "Unavailable"
                  : summary.fiveStarReviews.toLocaleString("en-IN")}
            </strong>
            <small>Visible, non-deleted reviews</small>
          </div>
        </article>
        <article className="ad-reviews__kpi">
          <div className="ad-orders__kpi-icon ad-reviews__kpi-icon">
            <ReviewKpiIcon kind="reported" />
          </div>
          <div className="ad-reviews__kpi-body">
            <span>Reported Reviews</span>
            <strong>
              {reportsLoading
                ? "…"
                : reportsError
                  ? "Unavailable"
                  : summary.reportedReviews.toLocaleString("en-IN")}
            </strong>
            <small>Unique reviews with one or more reports</small>
          </div>
        </article>
      </section>

      {reviewsError ? (
        <div className="ad-error" role="alert">
          <strong>Could not load reviews</strong>
          <p>{reviewsError}</p>
          <button
            type="button"
            className="ad-btn ad-btn--ghost"
            onClick={() => setReviewsRefreshKey((key) => key + 1)}
          >
            Try again
          </button>
        </div>
      ) : null}
      {actionError ? <div className="ad-error" role="alert">{actionError}</div> : null}
      {success ? <p className="ad-reviews__success" role="status">{success}</p> : null}

      <div className="ad-reviews__toolbar">
        <div className="ad-tabs" role="tablist" aria-label="Review categories">
          {REVIEW_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filters.tab === tab.id}
              className={filters.tab === tab.id ? "is-active" : ""}
              onClick={() => selectTab(tab.id)}
            >
              {tab.label}
              {tab.id === "reported" ? (
                <span>
                  {reportsLoading
                    ? " …"
                    : reportsError
                      ? " (unavailable)"
                      : ` ${summary.reportedReviews}`}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <div
          className="ad-reviews__filters"
          aria-busy={isApplyingFilters}
        >
          <label>
            <span>Search customer or review</span>
            <input
              type="search"
              value={filterDraft.query}
              onChange={(event) =>
                setFilterDraft((current) => ({
                  ...current,
                  query: event.target.value,
                }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyFilters();
                }
              }}
              placeholder="Name or review text"
            />
          </label>
          <label>
            <span>Rating</span>
            <select
              value={filterDraft.rating ?? ""}
              onChange={(event) =>
                setFilterDraft((current) => ({
                  ...current,
                  rating: event.target.value ? Number(event.target.value) : null,
                }))
              }
            >
              <option value="">All ratings</option>
              {[5, 4, 3, 2, 1].map((rating) => (
                <option key={rating} value={rating}>{rating} stars</option>
              ))}
            </select>
          </label>
          <label>
            <span>Review type</span>
            <select
              value={filterDraft.type}
              onChange={(event) =>
                setFilterDraft((current) => ({
                  ...current,
                  type: event.target.value as AdminReviewFilterDraft["type"],
                }))
              }
            >
              <option value="">All types</option>
              <option value="food">Food</option>
              <option value="home_chef">Home Chef</option>
              <option value="rider">Rider</option>
              <option value="legacy">Legacy</option>
            </select>
          </label>
          <label>
            <span>Review status</span>
            <select
              value={filterDraft.status}
              onChange={(event) =>
                setFilterDraft((current) => ({
                  ...current,
                  status: event.target.value as AdminReviewFilterDraft["status"],
                }))
              }
            >
              <option value="">All statuses</option>
              <option value="visible">Visible</option>
              <option value="hidden">Hidden</option>
              <option value="deleted">Deleted</option>
            </select>
          </label>
          <div className="ad-reviews__filter-actions">
            <div className="ad-reviews__filter-buttons">
              <button
                type="button"
                className="ad-btn ad-btn--primary"
                disabled={isApplyingFilters}
                onClick={applyFilters}
              >
                {isApplyingFilters ? "Applying…" : "Apply Filters"}
              </button>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={isApplyingFilters}
                onClick={resetFilters}
              >
                Reset Filters
              </button>
              {isApplyingFilters ? (
                <span role="status">Applying filters…</span>
              ) : null}
            </div>
            <button
              type="button"
              className="ad-btn ad-btn--ghost"
              disabled={reviewsLoading || reportsLoading}
              onClick={() => {
                setReviewsRefreshKey((key) => key + 1);
                setReportsRefreshKey((key) => key + 1);
              }}
            >
              Refresh all
            </button>
          </div>
        </div>
      </div>

      {filters.tab === "reported" && reportQueueLoading ? (
        <div className="ad-empty" role="status">
          <p>Loading all reviews and reports…</p>
        </div>
      ) : null}
      {filters.tab === "reported" && reportQueueError ? (
        <div className="ad-error" role="alert">
          <strong>Could not load the complete reported-review list</strong>
          <p>{reportQueueError}</p>
          <button
            type="button"
            className="ad-btn ad-btn--ghost"
            onClick={() => {
              if (reportsError) {
                setReportsRefreshKey((key) => key + 1);
              } else {
                setReviewsRefreshKey((key) => key + 1);
              }
            }}
          >
            Retry reported reviews
          </button>
        </div>
      ) : null}
      {reviewsLoading && reviews.length === 0 ? (
        <div className="ad-empty" role="status">
          <p>Loading review records…</p>
        </div>
      ) : null}
      {pageReviews.length > 0 ? (
        <>
          <div className="ad-table-wrap ad-reviews__table-wrap">
            <table className="ad-table ad-reviews__table">
              <thead>
                <tr>
                  <th scope="col">Customer / Review</th>
                  <th scope="col">Type</th>
                  <th scope="col">Rating</th>
                  <th scope="col">Related order</th>
                  <th scope="col">Date</th>
                  <th scope="col">Visibility</th>
                  <th scope="col">Reports</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pageReviews.map((review) => {
                  const linkedReports = reportsByReview.get(review.id) ?? [];
                  const status = reviewStatus(review);
                  return (
                    <tr key={review.id}>
                      <td data-label="Customer / Review">
                        <strong className="ad-reviews__customer">
                          {review.author_display_name || "Deleted customer"}
                        </strong>
                        <p className="ad-reviews__excerpt">
                          {review.body?.trim()
                            ? `${review.body.trim().slice(0, 120)}${review.body.trim().length > 120 ? "…" : ""}`
                            : "No written review"}
                        </p>
                        <button
                          type="button"
                          className="ad-reviews__text-button"
                          onClick={() => setSelectedReviewId(review.id)}
                        >
                          View full review
                        </button>
                      </td>
                      <td data-label="Type">{reviewTypeLabel(review.review_type)}</td>
                      <td data-label="Rating">
                        <span className="ad-reviews__rating" aria-label={`${ratingValue(review.rating)} out of 5 stars`}>
                          {"★".repeat(Math.max(0, Math.min(5, Math.round(ratingValue(review.rating)))))}
                        </span>
                        <small>{ratingValue(review.rating)} / 5</small>
                      </td>
                      <td data-label="Related order">
                        {review.order_id ? (
                          <button
                            type="button"
                            className="ad-reviews__text-button"
                            onClick={() => setSelectedReviewId(review.id)}
                            title={review.order_id}
                          >
                            View order
                          </button>
                        ) : (
                          <span>Unavailable</span>
                        )}
                      </td>
                      <td data-label="Date">{formatDate(review.reviewed_at || review.created_at)}</td>
                      <td data-label="Visibility">
                        <span className={`ad-reviews__state is-${status}`}>
                          {status === "deleted" ? "Soft-deleted" : status}
                        </span>
                      </td>
                      <td data-label="Reports">
                        {reportsLoading
                          ? "Loading…"
                          : reportsError
                            ? "Unavailable"
                            : reportStatus(linkedReports)}
                      </td>
                      <td data-label="Actions">
                        <div className="ad-reviews__row-actions">
                          {status !== "deleted" ? (
                            <>
                              <button
                                type="button"
                                className="ad-btn ad-btn--ghost"
                                disabled={actionId === review.id}
                                onClick={() =>
                                  void runReviewAction(
                                    review,
                                    review.is_hidden ? "unhide" : "hide",
                                  )
                                }
                              >
                                {review.is_hidden ? "Unhide" : "Hide"}
                              </button>
                              <button
                                type="button"
                                className="ad-btn ad-btn--ghost"
                                disabled={actionId === review.id}
                                onClick={() => void runReviewAction(review, "delete")}
                              >
                                Soft-delete
                              </button>
                            </>
                          ) : (
                            <span>Retained</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <footer className="ad-reviews__pager">
            <span>
              Showing {filteredReviews.length ? (page - 1) * PAGE_SIZE + 1 : 0}–
              {Math.min(page * PAGE_SIZE, filteredReviews.length)} of{" "}
              {filteredReviews.length.toLocaleString("en-IN")} filtered reviews
              {` · ${reviews.length.toLocaleString("en-IN")} total records`}
            </span>
            <div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </button>
              <span>Page {page} of {pageCount}</span>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={page >= pageCount}
                onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
              >
                Next
              </button>
            </div>
          </footer>
        </>
      ) : null}

      {(filters.tab !== "reported" ||
        (!reportQueueLoading && !reportQueueError)) &&
      (reportQueueLoading ||
        reportQueueError ||
        filteredReports.length > 0) ? (
        <section className="ad-reviews__reports" aria-labelledby="ad-reviews-reports-title">
          <header>
            <h3 id="ad-reviews-reports-title">Reports for filtered reviews</h3>
            <small>
              {reportQueueLoading
                ? "Loading complete review and report data…"
                : reportQueueError
                  ? "Report filtering is unavailable until retry succeeds."
                  : `${filteredReports.length} reports match the current tab and filters.`}
            </small>
          </header>
          {reportQueueLoading ? (
            <p role="status">Loading report queue…</p>
          ) : reportQueueError ? (
            <div className="ad-error" role="alert">
              <p>{reportQueueError}</p>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => {
                  if (reportsError) {
                    setReportsRefreshKey((key) => key + 1);
                  } else {
                    setReviewsRefreshKey((key) => key + 1);
                  }
                }}
              >
                Retry report data
              </button>
            </div>
          ) : (
            filteredReports.map((report) => (
              <article className="ad-reviews__report-row" key={report.id}>
                <div className="ad-reviews__report-copy">
                  <strong>
                    {reviewsById.get(report.review_id)?.author_display_name ||
                      "Deleted customer"}
                  </strong>
                  <span className={`ad-reviews__state is-${report.status}`}>
                    {report.status}
                  </span>
                  <p>{report.reason}</p>
                  <small>{formatDate(report.created_at)}</small>
                </div>
                <div className="ad-reviews__row-actions">
                  {report.status === "open" ? (
                    <>
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={actionId === report.id}
                        onClick={() => void runReportAction(report, "resolved")}
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={actionId === report.id}
                        onClick={() => void runReportAction(report, "dismissed")}
                      >
                        Dismiss
                      </button>
                    </>
                  ) : (
                    <span>Reviewed</span>
                  )}
                </div>
              </article>
            ))
          )}
        </section>
      ) : null}

      {selectedReview ? (
        <AdminReviewDialog
          key={selectedReview.id}
          review={selectedReview}
          reports={reportsByReview.get(selectedReview.id) ?? []}
          reportsLoading={reportsLoading}
          reportsError={reportsError}
          onRetryReports={() =>
            setReportsRefreshKey((key) => key + 1)
          }
          onClose={() => setSelectedReviewId(null)}
        />
      ) : null}
    </section>
  );
}
