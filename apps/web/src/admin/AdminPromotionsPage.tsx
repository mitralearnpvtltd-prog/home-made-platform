import { useEffect, useState, type FormEvent } from "react";
import { navigate, PATHS } from "../navigation";
import {
  ApiError,
  archiveAdminPromotion,
  createAdminPromotion,
  disableAdminPromotion,
  enableAdminPromotion,
  getAdminPromotionMetrics,
  listAdminPromotions,
  updateAdminPromotion,
  type AdminPromotion,
  type AdminPromotionInput,
  type AdminPromotionMetrics,
} from "../lib/api";
import {
  EMPTY_PROMOTION_FILTERS,
  EMPTY_PROMOTION_FORM,
  getPromotionStatus,
  promotionInputFromForm,
  toDateTimeLocal,
  validatePromotionForm,
  type Promotion,
  type PromotionAudience,
  type PromotionDiscountType,
  type PromotionFilters,
  type PromotionFormValues,
  type PromotionTab,
  type PromotionType,
} from "./promotions";

const TABS: { id: PromotionTab; label: string }[] = [
  { id: "all", label: "All Promotions" },
  { id: "active", label: "Active" },
  { id: "scheduled", label: "Scheduled" },
  { id: "expired", label: "Expired" },
];

const AUDIENCE_LABELS: Record<PromotionAudience, string> = {
  all: "All Customers",
  new: "New Customers",
  existing: "Existing Customers",
};

const STATUS_LABELS = {
  active: "Active",
  scheduled: "Scheduled",
  expired: "Expired",
  draft: "Draft / Disabled",
} as const;

type PromotionKpiIconKind = "total" | "active" | "scheduled" | "expired";

function PromotionKpiIcon({ kind }: { kind: PromotionKpiIconKind }) {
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
          <path d="M4 5.5h16v4a2.5 2.5 0 0 0 0 5v4H4v-4a2.5 2.5 0 0 0 0-5v-4Z" />
          <path d="M12 7.5v1m0 2v1m0 2v1m0 2v1" />
        </svg>
      );
    case "active":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="m8 12.2 2.5 2.5L16.5 9" />
        </svg>
      );
    case "scheduled":
      return (
        <svg {...common}>
          <path d="M4 7h11v13H4zM7 4v6m5-6v6M4 11h11" />
          <circle cx="17.5" cy="16.5" r="4.5" />
          <path d="M17.5 14v2.7l1.7 1" />
        </svg>
      );
    case "expired":
      return (
        <svg {...common}>
          <path d="M4 7h16v13H4zM8 4v6m8-6v6M4 11h16" />
          <path d="m10 14 4 4m0-4-4 4" />
        </svg>
      );
  }
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatDiscount(promotion: Promotion): string {
  return promotion.discountType === "percentage"
    ? `${promotion.discountValue}%`
    : `₹${promotion.discountValue.toFixed(2)}`;
}

function formFromPromotion(promotion: Promotion): PromotionFormValues {
  return {
    name: promotion.name,
    description: promotion.description,
    promotionType: promotion.promotionType,
    couponCode: promotion.couponCode ?? "",
    discountType: promotion.discountType,
    discountValue: String(promotion.discountValue),
    overallUsageLimit:
      promotion.overallUsageLimit == null
        ? ""
        : String(promotion.overallUsageLimit),
    perCustomerUsageLimit:
      promotion.perCustomerUsageLimit == null
        ? ""
        : String(promotion.perCustomerUsageLimit),
    maximumDiscountCap:
      promotion.maximumDiscountCap == null
        ? ""
        : String(promotion.maximumDiscountCap),
    targetAudience: promotion.targetAudience,
    startsAt: toDateTimeLocal(promotion.startsAt),
    endsAt: toDateTimeLocal(promotion.endsAt),
    isEnabled: promotion.isEnabled,
  };
}

function toPromotion(row: AdminPromotion): Promotion {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? "",
    promotionType: row.promotionType,
    couponCode: row.couponCode,
    discountType: row.discountType,
    discountValue: row.discountValue,
    overallUsageLimit: row.overallUsageLimit,
    perCustomerUsageLimit: row.perCustomerUsageLimit,
    maximumDiscountCap: row.maximumDiscountCap,
    targetAudience: row.targetAudience,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    isEnabled: row.isEnabled,
  };
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError
    ? error.message
    : error instanceof Error
      ? error.message
      : fallback;
}

const PAGE_SIZE = 20;

export function AdminPromotionsPage({ path }: { path: string }) {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [metrics, setMetrics] = useState<AdminPromotionMetrics | null>(null);
  const [tab, setTab] = useState<PromotionTab>("all");
  const [filters, setFilters] =
    useState<PromotionFilters>(EMPTY_PROMOTION_FILTERS);
  const [page, setPage] = useState(1);
  const [listTotal, setListTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [listLoading, setListLoading] = useState(true);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyPromotionId, setBusyPromotionId] = useState<string | null>(null);
  const [formSubmitting, setFormSubmitting] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] =
    useState<PromotionFormValues>(EMPTY_PROMOTION_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (path === PATHS.adminPromotionsCreate) openCreateForm();
    else setEditorOpen(false);
  }, [path]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setMetricsLoading(true);
      setMetricsError(null);
      try {
        const result = await getAdminPromotionMetrics(controller.signal);
        if (controller.signal.aborted) return;
        setMetrics(result);
      } catch (error) {
        if (controller.signal.aborted) return;
        setMetrics(null);
        setMetricsError(
          getErrorMessage(error, "Unable to load promotion metrics."),
        );
      } finally {
        if (!controller.signal.aborted) setMetricsLoading(false);
      }
    })();
    return () => controller.abort();
  }, [refreshKey]);

  useEffect(() => {
    const controller = new AbortController();
    setListLoading(true);
    setListError(null);
    const timeout = window.setTimeout(() => {
      void (async () => {
        try {
          const result = await listAdminPromotions(
            {
              search: filters.search,
              status: tab,
              promotionType: filters.promotionType || undefined,
              discountType: filters.discountType || undefined,
              targetAudience: filters.targetAudience || undefined,
              page,
              pageSize: PAGE_SIZE,
            },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setPromotions(result.items.map(toPromotion));
          setListTotal(result.total);
          setTotalPages(result.totalPages);
        } catch (error) {
          if (controller.signal.aborted) return;
          setPromotions([]);
          setListTotal(0);
          setTotalPages(0);
          setListError(
            getErrorMessage(error, "Unable to load promotions."),
          );
        } finally {
          if (!controller.signal.aborted) setListLoading(false);
        }
      })();
    }, filters.search.trim() ? 300 : 0);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [
    filters.discountType,
    filters.promotionType,
    filters.search,
    filters.targetAudience,
    page,
    refreshKey,
    tab,
  ]);

  const now = new Date();
  const visiblePromotions = promotions;

  function openCreateForm() {
    setEditingId(null);
    setForm(EMPTY_PROMOTION_FORM);
    setFormError(null);
    setActionError(null);
    setNotice(null);
    setEditorOpen(true);
  }

  function openEditForm(promotion: Promotion) {
    setEditingId(promotion.id);
    setForm(formFromPromotion(promotion));
    setFormError(null);
    setActionError(null);
    setNotice(null);
    setEditorOpen(true);
  }

  function closeEditor() {
    if (formSubmitting) return;
    setEditorOpen(false);
    setFormError(null);
    if (path === PATHS.adminPromotionsCreate) navigate(PATHS.adminOffers);
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = validatePromotionForm(form);
    if (error) {
      setFormError(error);
      return;
    }
    const input: AdminPromotionInput = promotionInputFromForm(form);
    setFormSubmitting(true);
    setFormError(null);
    setNotice(null);
    try {
      if (editingId) {
        await updateAdminPromotion(editingId, input);
      } else {
        await createAdminPromotion(input);
      }
      setEditorOpen(false);
      setNotice(editingId ? "Promotion updated." : "Promotion created.");
      setPage(1);
      setRefreshKey((current) => current + 1);
      if (path === PATHS.adminPromotionsCreate) navigate(PATHS.adminOffers);
    } catch (requestError) {
      setFormError(
        getErrorMessage(
          requestError,
          editingId ? "Unable to update promotion." : "Unable to create promotion.",
        ),
      );
    } finally {
      setFormSubmitting(false);
    }
  }

  async function toggleEnabled(promotion: Promotion) {
    setBusyPromotionId(promotion.id);
    setActionError(null);
    setNotice(null);
    try {
      if (promotion.isEnabled) {
        await disableAdminPromotion(promotion.id);
      } else {
        await enableAdminPromotion(promotion.id);
      }
      setNotice(
        `${promotion.name} ${promotion.isEnabled ? "disabled" : "enabled"}.`,
      );
      setPage(1);
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setActionError(
        getErrorMessage(
          requestError,
          `Unable to ${promotion.isEnabled ? "disable" : "enable"} promotion.`,
        ),
      );
    } finally {
      setBusyPromotionId(null);
    }
  }

  async function archivePromotion(promotion: Promotion) {
    const confirmed = window.confirm(
      `Permanently archive “${promotion.name}”? This cannot be undone. Coupon and usage history will be retained.`,
    );
    if (!confirmed) return;

    setBusyPromotionId(promotion.id);
    setActionError(null);
    setNotice(null);
    try {
      await archiveAdminPromotion(promotion.id);
      setNotice(`${promotion.name} was archived.`);
      setPage(1);
      setRefreshKey((current) => current + 1);
    } catch (requestError) {
      setActionError(
        getErrorMessage(requestError, "Unable to archive promotion."),
      );
    } finally {
      setBusyPromotionId(null);
    }
  }

  return (
    <section className="ad-promotions" aria-label="Promotions management">
      <header className="ad-orders__head">
        <div>
          <h2>Promotion management</h2>
          <p>
            Manage promotions through the admin API. Promotions are not applied
            at checkout, and usage limits are configuration only.
          </p>
        </div>
        <button
          type="button"
          className="ad-btn ad-btn--primary"
          onClick={openCreateForm}
        >
          Create Promotion
        </button>
      </header>

      {notice ? (
        <p className="ad-promotions__notice" role="status">{notice}</p>
      ) : null}
      {actionError ? (
        <p className="ad-error" role="alert">{actionError}</p>
      ) : null}

      <div className="ad-orders__kpi-row" aria-label="Promotion metrics">
        {([
          ["total", "Total Promotions"],
          ["active", "Active Promotions"],
          ["scheduled", "Scheduled Promotions"],
          ["expired", "Expired Promotions"],
        ] as const).map(([key, label]) => (
          <article
            className="ad-orders__kpi ad-promotions__kpi"
            key={key}
          >
            <div className="ad-orders__kpi-icon ad-promotions__kpi-icon">
              <PromotionKpiIcon kind={key} />
            </div>
            <div className="ad-orders__kpi-body ad-promotions__kpi-body">
              <span className="ad-orders__kpi-label">{label}</span>
              <strong className="ad-orders__kpi-value">
                {metrics ? metrics[key] : metricsLoading ? "…" : "—"}
              </strong>
            </div>
          </article>
        ))}
      </div>
      {metricsError ? (
        <p className="ad-error" role="alert">{metricsError}</p>
      ) : null}

      <div
        className="ad-orders__chips"
        role="tablist"
        aria-label="Promotion status"
      >
        {TABS.map((item) => (
          <button
            type="button"
            role="tab"
            key={item.id}
            aria-selected={tab === item.id}
            className={`ad-orders__chip${tab === item.id ? " is-active" : ""}`}
            onClick={() => {
              setTab(item.id);
              setPage(1);
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="ad-card ad-promotions__filters">
        <div className="ad-orders__filters-row">
          <label className="ad-orders__filter-field ad-orders__filter-field--search">
            <span>Promotion name or coupon code</span>
            <input
              type="search"
              value={filters.search}
              placeholder="Search promotions"
              onChange={(event) => {
                setFilters((current) => ({
                  ...current,
                  search: event.target.value,
                }));
                setPage(1);
              }}
            />
          </label>
          <label className="ad-orders__filter-field">
            <span>Promotion type</span>
            <select
              value={filters.promotionType}
              onChange={(event) => {
                setFilters((current) => ({
                  ...current,
                  promotionType: event.target.value as PromotionType | "",
                }));
                setPage(1);
              }}
            >
              <option value="">All types</option>
              <option value="coupon">Coupon</option>
              <option value="automatic">Automatic</option>
            </select>
          </label>
          <label className="ad-orders__filter-field">
            <span>Discount type</span>
            <select
              value={filters.discountType}
              onChange={(event) => {
                setFilters((current) => ({
                  ...current,
                  discountType: event.target.value as PromotionDiscountType | "",
                }));
                setPage(1);
              }}
            >
              <option value="">All discounts</option>
              <option value="percentage">Percentage</option>
              <option value="fixed_amount">Fixed Amount</option>
            </select>
          </label>
          <label className="ad-orders__filter-field">
            <span>Target audience</span>
            <select
              value={filters.targetAudience}
              onChange={(event) => {
                setFilters((current) => ({
                  ...current,
                  targetAudience: event.target.value as PromotionAudience | "",
                }));
                setPage(1);
              }}
            >
              <option value="">All audiences</option>
              <option value="all">All Customers</option>
              <option value="new">New Customers</option>
              <option value="existing">Existing Customers</option>
            </select>
          </label>
        </div>
      </div>

      <div className="ad-card ad-promotions__list">
        <div className="ad-card__head">
          <h2>Promotions</h2>
          <small>
            {listLoading
              ? "Loading promotions…"
              : `${visiblePromotions.length} shown · ${listTotal} total`}
          </small>
        </div>
        {listError ? (
          <div className="ad-error" role="alert">{listError}</div>
        ) : listLoading ? (
          <div className="ad-chart__empty" role="status">
            Loading promotions…
          </div>
        ) : visiblePromotions.length === 0 ? (
          <div className="ad-chart__empty">
            {listTotal === 0 && tab === "all" && !filters.search.trim() &&
            !filters.promotionType && !filters.discountType &&
            !filters.targetAudience
              ? "No promotions have been created yet."
              : "No promotions match the selected tab and filters."}
          </div>
        ) : (
          <div className="ad-table-wrap">
            <table className="ad-table">
              <thead>
                <tr>
                  <th scope="col">Promotion</th>
                  <th scope="col">Type</th>
                  <th scope="col">Discount</th>
                  <th scope="col">Audience</th>
                  <th scope="col">Schedule</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visiblePromotions.map((promotion) => {
                  const status = getPromotionStatus(promotion, now);
                  return (
                    <tr key={promotion.id}>
                      <td>
                        <strong>{promotion.name}</strong>
                        {promotion.description ? (
                          <span className="ad-promotions__description">
                            {promotion.description}
                          </span>
                        ) : null}
                        {promotion.couponCode ? (
                          <code className="ad-promotions__code">
                            {promotion.couponCode}
                          </code>
                        ) : null}
                      </td>
                      <td>{promotion.promotionType === "coupon" ? "Coupon" : "Automatic"}</td>
                      <td>{formatDiscount(promotion)}</td>
                      <td>{AUDIENCE_LABELS[promotion.targetAudience]}</td>
                      <td>
                        <span className="ad-promotions__date">
                          Starts {formatDate(promotion.startsAt)}
                        </span>
                        <span className="ad-promotions__date">
                          Ends {formatDate(promotion.endsAt)}
                        </span>
                      </td>
                      <td>
                        <span className={`ad-badge is-${status}`}>
                          {STATUS_LABELS[status]}
                        </span>
                      </td>
                      <td>
                        <div className="ad-promotions__actions">
                          <button
                            type="button"
                            className="ad-btn ad-btn--ghost ad-btn--small"
                            disabled={busyPromotionId === promotion.id}
                            onClick={() => openEditForm(promotion)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="ad-btn ad-btn--ghost ad-btn--small"
                            disabled={busyPromotionId === promotion.id}
                            onClick={() => toggleEnabled(promotion)}
                          >
                            {busyPromotionId === promotion.id
                              ? "Saving…"
                              : promotion.isEnabled
                                ? "Disable"
                                : "Enable"}
                          </button>
                          <button
                            type="button"
                            className="ad-btn ad-btn--ghost ad-btn--small"
                            disabled={busyPromotionId === promotion.id}
                            onClick={() => archivePromotion(promotion)}
                          >
                            Archive
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!listLoading && !listError && totalPages > 1 ? (
          <div className="ad-promotions__pagination" aria-label="Promotion pages">
            <span>
              Page {page} of {totalPages}
            </span>
            <div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost ad-btn--small"
                disabled={page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </button>
              <button
                type="button"
                className="ad-btn ad-btn--ghost ad-btn--small"
                disabled={page >= totalPages}
                onClick={() => setPage((current) => current + 1)}
              >
                Next
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {editorOpen ? (
        <div
          className="ad-orders-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-promotions-editor-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close promotion form"
            onClick={closeEditor}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-promotions-editor-title">
                  {editingId ? "Edit Promotion" : "Create Promotion"}
                </h3>
                <p>
                  Changes are saved through the admin API. Usage limits are
                  configuration only and are not enforced at checkout.
                </p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={closeEditor}
                disabled={formSubmitting}
              >
                Close
              </button>
            </header>
            {formError ? (
              <div className="ad-error" role="alert">
                <strong>Check the promotion details</strong>
                <p>{formError}</p>
              </div>
            ) : null}
            <form className="ad-promotions__form" onSubmit={submitForm}>
              <label>
                <span>Promotion name</span>
                <input
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, name: event.target.value }))
                  }
                  required
                />
              </label>
              <label>
                <span>Description</span>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      description: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                <span>Promotion type</span>
                <select
                  value={form.promotionType}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      promotionType: event.target.value as PromotionType,
                      couponCode:
                        event.target.value === "automatic"
                          ? ""
                          : current.couponCode,
                    }))
                  }
                >
                  <option value="coupon">Coupon</option>
                  <option value="automatic">Automatic</option>
                </select>
              </label>
              {form.promotionType === "coupon" ? (
                <label>
                  <span>Coupon code</span>
                  <input
                    value={form.couponCode}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        couponCode: event.target.value,
                      }))
                    }
                    placeholder="e.g. WELCOME-10"
                    required
                  />
                  <small>Letters, numbers, and hyphens only; saved uppercase.</small>
                </label>
              ) : null}
              <label>
                <span>Discount type</span>
                <select
                  value={form.discountType}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      discountType: event.target.value as PromotionDiscountType,
                      maximumDiscountCap:
                        event.target.value === "fixed_amount"
                          ? ""
                          : current.maximumDiscountCap,
                    }))
                  }
                >
                  <option value="percentage">Percentage</option>
                  <option value="fixed_amount">Fixed Amount (₹)</option>
                </select>
              </label>
              <label>
                <span>
                  {form.discountType === "percentage"
                    ? "Percentage discount"
                    : "Fixed discount amount (₹)"}
                </span>
                <input
                  type="number"
                  min="0.01"
                  max={form.discountType === "percentage" ? "100" : undefined}
                  step="0.01"
                  value={form.discountValue}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      discountValue: event.target.value,
                    }))
                  }
                  required
                />
              </label>
              {form.discountType === "percentage" ? (
                <label>
                  <span>Maximum discount cap (₹, optional)</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={form.maximumDiscountCap}
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        maximumDiscountCap: event.target.value,
                      }))
                    }
                    placeholder="No cap"
                  />
                </label>
              ) : null}
              <label>
                <span>Overall usage limit (optional)</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={form.overallUsageLimit}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      overallUsageLimit: event.target.value,
                    }))
                  }
                  placeholder="Unlimited"
                />
              </label>
              <label>
                <span>Per-customer usage limit (optional)</span>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={form.perCustomerUsageLimit}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      perCustomerUsageLimit: event.target.value,
                    }))
                  }
                  placeholder="Unlimited"
                />
              </label>
              <label>
                <span>Target audience</span>
                <select
                  value={form.targetAudience}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      targetAudience: event.target.value as PromotionAudience,
                    }))
                  }
                >
                  <option value="all">All Customers</option>
                  <option value="new">New Customers</option>
                  <option value="existing">Existing Customers</option>
                </select>
              </label>
              <label>
                <span>Start date and time (your local time)</span>
                <input
                  type="datetime-local"
                  value={form.startsAt}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      startsAt: event.target.value,
                    }))
                  }
                  required
                />
              </label>
              <label>
                <span>End date and time (exclusive, your local time)</span>
                <input
                  type="datetime-local"
                  value={form.endsAt}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      endsAt: event.target.value,
                    }))
                  }
                  required
                />
              </label>
              <label className="ad-promotions__enabled">
                <input
                  type="checkbox"
                  checked={form.isEnabled}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      isEnabled: event.target.checked,
                    }))
                  }
                />
                <span>Enabled</span>
              </label>
              <div className="ad-promotions__form-actions">
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  onClick={closeEditor}
                  disabled={formSubmitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="ad-btn ad-btn--primary"
                  disabled={formSubmitting}
                >
                  {formSubmitting
                    ? "Saving…"
                    : editingId
                      ? "Save Changes"
                      : "Create Promotion"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}
