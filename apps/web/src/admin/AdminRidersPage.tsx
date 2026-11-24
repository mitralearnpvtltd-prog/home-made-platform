import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  createAdminDeliveryPartner,
  getAdminDashboard,
  listAdminDeliveryPartnerApplications,
  listAdminDeliveryPartners,
  type AdminDashboard,
  type AdminDeliveryPartnerAccountStatus,
  type AdminDeliveryPartnerListItem,
  type AdminDeliveryPartnerListResponse,
  type AdminDeliveryPartnerSortField,
  type AdminDeliveryPartnerSortOrder,
} from "../lib/api";
import { AdminApplicationsPanel } from "./AdminApplicationsPanel";

type RidersTab = "all" | "delivering" | "applications" | "verification";

type AccountStatusFilter = "" | AdminDeliveryPartnerAccountStatus;

type Filters = {
  q: string;
  status: AccountStatusFilter;
};

type CreateRiderForm = {
  displayName: string;
  phone: string;
  status: AdminDeliveryPartnerAccountStatus;
};

const EMPTY_CREATE: CreateRiderForm = {
  displayName: "",
  phone: "",
  status: "active",
};

const PAGE_SIZE = 20;

const TABS: Array<{ id: RidersTab; label: string }> = [
  { id: "all", label: "All Riders" },
  { id: "delivering", label: "Currently Delivering" },
  { id: "applications", label: "Rider Applications" },
  { id: "verification", label: "Verification Pending" },
];

function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined) return null;
  return value.toLocaleString("en-IN");
}

function display(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function accountStatusLabel(status: string) {
  if (status === "active") return "Active";
  if (status === "inactive") return "Inactive";
  if (status === "suspended") return "Suspended";
  return status;
}

function KpiIcon({
  kind,
}: {
  kind: "total" | "active" | "pending" | "suspended";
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
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20v-1a4 4 0 0 1 4-4h4" />
        <circle cx="17" cy="9" r="2.5" />
        <path d="M22 20v-1a3 3 0 0 0-3-3h-1" />
      </svg>
    );
  }
  if (kind === "active") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="m9 12 2 2 4-4" />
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
      <circle cx="12" cy="12" r="8" />
      <path d="M8 12h8" />
    </svg>
  );
}

export function AdminRidersPage({
  initialTab = "all",
}: {
  initialTab?: RidersTab;
}) {
  const [tab, setTab] = useState<RidersTab>(initialTab);
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const [totalRiders, setTotalRiders] = useState<number | null>(null);
  const [activeRiders, setActiveRiders] = useState<number | null>(null);
  const [suspendedRiders, setSuspendedRiders] = useState<number | null>(null);
  const [deliveringCount, setDeliveringCount] = useState<number | null>(null);
  const [applicationCount, setApplicationCount] = useState<number | null>(null);

  const [draft, setDraft] = useState<Filters>({ q: "", status: "" });
  const [applied, setApplied] = useState<Filters>({ q: "", status: "" });
  const [page, setPage] = useState(1);
  const [sort, setSort] =
    useState<AdminDeliveryPartnerSortField>("created_at");
  const [order, setOrder] =
    useState<AdminDeliveryPartnerSortOrder>("desc");

  const [list, setList] = useState<AdminDeliveryPartnerListResponse | null>(
    null,
  );
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminDeliveryPartnerListItem | null>(
    null,
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateRiderForm>(EMPTY_CREATE);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createNotice, setCreateNotice] = useState<string | null>(null);
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const [metricsRefreshKey, setMetricsRefreshKey] = useState(0);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const [dash, total, active, suspended, delivering, apps] =
          await Promise.all([
            getAdminDashboard(controller.signal),
            listAdminDeliveryPartners(
              { page: 1, pageSize: 1 },
              controller.signal,
            ),
            listAdminDeliveryPartners(
              { status: "active", page: 1, pageSize: 1 },
              controller.signal,
            ),
            listAdminDeliveryPartners(
              { status: "suspended", page: 1, pageSize: 1 },
              controller.signal,
            ),
            listAdminDeliveryPartners(
              { currentlyDelivering: true, page: 1, pageSize: 1 },
              controller.signal,
            ),
            listAdminDeliveryPartnerApplications(undefined, controller.signal),
          ]);
        if (controller.signal.aborted) return;
        setDashboard(dash);
        setDashboardError(null);
        setTotalRiders(total.total);
        setActiveRiders(active.total);
        setSuspendedRiders(suspended.total);
        setDeliveringCount(delivering.total);
        setApplicationCount(apps.length);
      } catch (err) {
        if (controller.signal.aborted) return;
        setDashboardError(
          err instanceof ApiError
            ? err.message
            : "Unable to load rider metrics.",
        );
      }
    })();
    return () => controller.abort();
  }, [metricsRefreshKey]);

  useEffect(() => {
    if (tab === "applications" || tab === "verification") return;

    const controller = new AbortController();
    void (async () => {
      setListLoading(true);
      setListError(null);
      try {
        const data = await listAdminDeliveryPartners(
          {
            q: applied.q,
            status: applied.status || undefined,
            currentlyDelivering: tab === "delivering" ? true : undefined,
            page,
            pageSize: PAGE_SIZE,
            sort,
            order,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setList(data);
          if (tab === "delivering") setDeliveringCount(data.total);
          if (tab === "all" && !applied.q && !applied.status) {
            setTotalRiders(data.total);
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setList(null);
        setListError(
          err instanceof ApiError
            ? err.message
            : "Unable to load delivery partners.",
        );
      } finally {
        if (!controller.signal.aborted) setListLoading(false);
      }
    })();
    return () => controller.abort();
  }, [tab, applied, page, sort, order, listRefreshKey]);

  async function submitCreate() {
    const displayName = createForm.displayName.trim();
    const phone = createForm.phone.trim();
    if (displayName.length < 2) {
      setCreateError("Rider name is required (min 2 characters).");
      return;
    }
    if (phone.replace(/\D/g, "").length < 10) {
      setCreateError("Enter a valid 10-digit Indian mobile number.");
      return;
    }

    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await createAdminDeliveryPartner({
        displayName,
        phone,
        status: createForm.status,
      });
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);
      setCreateNotice(`${created.displayName} was added as a rider.`);
      setDetail(created);
      setListRefreshKey((k) => k + 1);
      setMetricsRefreshKey((k) => k + 1);
      if (tab !== "all" && tab !== "delivering") {
        setTab("all");
        setPage(1);
      }
    } catch (err) {
      setCreateError(
        err instanceof ApiError ? err.message : "Unable to create rider.",
      );
    } finally {
      setCreateBusy(false);
    }
  }

  const kpiCards = useMemo(
    () => [
      {
        id: "total",
        label: "Total Riders",
        value: formatCount(totalRiders) ?? "—",
        icon: "total" as const,
      },
      {
        id: "active",
        label: "Active Riders",
        value: formatCount(activeRiders) ?? "—",
        icon: "active" as const,
      },
      {
        id: "pending",
        label: "Pending Approval",
        value:
          formatCount(dashboard?.metrics.pendingDeliveryApplications) ?? "—",
        icon: "pending" as const,
      },
      {
        id: "suspended",
        label: "Suspended Riders",
        value: formatCount(suspendedRiders) ?? "—",
        icon: "suspended" as const,
      },
    ],
    [totalRiders, activeRiders, suspendedRiders, dashboard],
  );

  function tabCount(id: RidersTab): number | null {
    if (id === "all") return totalRiders;
    if (id === "delivering") return deliveringCount;
    if (id === "applications") return applicationCount;
    return null;
  }

  function selectTab(next: RidersTab) {
    setTab(next);
    setPage(1);
    setDetail(null);
  }

  function applyFilters() {
    setApplied({ ...draft });
    setPage(1);
  }

  function clearFilters() {
    const empty: Filters = { q: "", status: "" };
    setDraft(empty);
    setApplied(empty);
    setPage(1);
  }

  function toggleSort(field: AdminDeliveryPartnerSortField) {
    if (sort === field) {
      setOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSort(field);
      setOrder(field === "display_name" ? "asc" : "desc");
    }
    setPage(1);
  }

  const showFilters = tab === "all" || tab === "delivering";

  return (
    <section className="ad-riders" aria-labelledby="ad-riders-title">
      <header className="ad-orders__head">
        <div>
          <h2 id="ad-riders-title">Riders</h2>
          <p>Manage delivery partners and rider applications.</p>
        </div>
        <div className="ad-riders__head-actions">
          {dashboardError ? <small>{dashboardError}</small> : null}
          <button
            type="button"
            className="ad-btn ad-btn--primary"
            onClick={() => {
              setCreateOpen(true);
              setCreateError(null);
              setCreateNotice(null);
              setCreateForm(EMPTY_CREATE);
            }}
          >
            Add Rider
          </button>
        </div>
      </header>

      {createNotice ? (
        <div className="ad-card ad-riders__notice">
          <p>{createNotice}</p>
          <button
            type="button"
            className="ad-btn ad-btn--ghost"
            onClick={() => setCreateNotice(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="ad-orders__kpi-row" aria-label="Rider metrics">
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

      <div className="ad-orders__chips" role="tablist" aria-label="Rider category">
        {TABS.map((chip) => {
          const count = tabCount(chip.id);
          const active = tab === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`ad-orders__chip${active ? " is-active" : ""}`}
              onClick={() => selectTab(chip.id)}
            >
              <span>{chip.label}</span>
              {count !== null ? (
                <span className="ad-orders__chip-count">
                  · {formatCount(count)}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {tab === "applications" ? (
        <div className="ad-card ad-riders__apps">
          <AdminApplicationsPanel initialTab="delivery" deliveryOnly />
        </div>
      ) : null}

      {tab === "verification" ? (
        <div className="ad-card ad-orders__table-card">
          <div className="ad-empty">
            <strong>Rider verification is not available yet</strong>
            <p>
              Registered delivery partners do not have a KYC or verification
              field. Pending applications are reviewed under Rider Applications
              — they are not registered riders awaiting verification.
            </p>
          </div>
        </div>
      ) : null}

      {showFilters ? (
        <>
          <div className="ad-card ad-orders__toolbar">
            <div className="ad-orders__filters-row">
              <label className="ad-orders__filter-field ad-orders__filter-field--search">
                <span>Rider name</span>
                <input
                  type="search"
                  value={draft.q}
                  placeholder="Search rider name"
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, q: event.target.value }))
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter") applyFilters();
                  }}
                />
              </label>

              <label className="ad-orders__filter-field">
                <span>Location</span>
                <select
                  disabled
                  title="Location is not stored on registered delivery partners yet"
                >
                  <option>Not available yet</option>
                </select>
              </label>

              <label className="ad-orders__filter-field">
                <span>Vehicle type</span>
                <select
                  disabled
                  title="Vehicle type is not stored on registered delivery partners yet"
                >
                  <option>Not available yet</option>
                </select>
              </label>

              <label className="ad-orders__filter-field">
                <span>Account status</span>
                <select
                  value={draft.status}
                  onChange={(event) =>
                    setDraft((prev) => ({
                      ...prev,
                      status: event.target.value as AccountStatusFilter,
                    }))
                  }
                >
                  <option value="">All statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="suspended">Suspended</option>
                </select>
              </label>

              <div className="ad-orders__filter-actions">
                <button
                  type="button"
                  className="ad-btn ad-btn--primary"
                  onClick={applyFilters}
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
            <p className="ad-riders__filter-note">
              Location and vehicle filters stay disabled until those fields
              exist on registered partners. Account status is not verification
              or online presence.
              {tab === "delivering"
                ? " Currently Delivering means an active delivery assignment — not GPS-confirmed movement."
                : null}
            </p>
          </div>

          <div className="ad-card ad-orders__table-card">
            {listLoading ? (
              <div className="ad-empty">
                <p>Loading riders…</p>
              </div>
            ) : null}

            {!listLoading && listError ? (
              <div className="ad-error">
                <strong>Riders unavailable</strong>
                <p>{listError}</p>
              </div>
            ) : null}

            {!listLoading && !listError && list && list.items.length === 0 ? (
              <div className="ad-empty">
                <strong>No riders found</strong>
                <p>
                  {tab === "delivering"
                    ? "No delivery partners currently have an active assignment."
                    : "No registered partners match the current filters."}
                </p>
              </div>
            ) : null}

            {!listLoading && !listError && list && list.items.length > 0 ? (
              <>
                <div className="ad-table-wrap ad-orders__table-wrap">
                  <table className="ad-table">
                    <thead>
                      <tr>
                        <th>
                          <button
                            type="button"
                            className="ad-orders__sort"
                            onClick={() => toggleSort("display_name")}
                          >
                            Rider name
                          </button>
                        </th>
                        <th>Phone</th>
                        <th>
                          <button
                            type="button"
                            className="ad-orders__sort"
                            onClick={() => toggleSort("status")}
                          >
                            Account status
                          </button>
                        </th>
                        <th>Current delivery</th>
                        <th>
                          <button
                            type="button"
                            className="ad-orders__sort"
                            onClick={() => toggleSort("created_at")}
                          >
                            Registered
                          </button>
                        </th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.items.map((row) => (
                        <tr key={row.id}>
                          <td>{display(row.displayName)}</td>
                          <td>{display(row.phone)}</td>
                          <td>
                            <span
                              className={`ad-badge ${
                                row.status === "active"
                                  ? "is-priority-low"
                                  : row.status === "suspended"
                                    ? "is-priority-high"
                                    : "is-priority-medium"
                              }`}
                            >
                              {accountStatusLabel(row.status)}
                            </span>
                          </td>
                          <td>
                            {row.currentDelivery
                              ? display(
                                  row.currentDelivery.orderNumber ??
                                    row.currentDelivery.orderId,
                                )
                              : "—"}
                          </td>
                          <td>{formatDateTime(row.createdAt)}</td>
                          <td>
                            <button
                              type="button"
                              className="ad-btn ad-btn--ghost ad-orders__view"
                              onClick={() => setDetail(row)}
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
                    Page {list.page} of {Math.max(list.totalPages, 1)} ·{" "}
                    {list.total.toLocaleString("en-IN")} rider
                    {list.total === 1 ? "" : "s"}
                  </span>
                  <div className="ad-orders__pager-actions">
                    <button
                      type="button"
                      className="ad-btn ad-btn--ghost"
                      disabled={list.page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      className="ad-btn ad-btn--ghost"
                      disabled={list.page >= list.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        </>
      ) : null}

      {createOpen ? (
        <div
          className="ad-orders-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-rider-create-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close create rider"
            onClick={() => !createBusy && setCreateOpen(false)}
          />
          <div className="ad-orders-drawer__panel ad-support__drawer">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-rider-create-title">Add Rider</h3>
                <p>
                  Links an existing signed-up account as a delivery partner. Does
                  not create a login — the rider must already be registered.
                </p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={createBusy}
                onClick={() => setCreateOpen(false)}
              >
                Close
              </button>
            </header>

            <div className="ad-orders-drawer__body ad-support__create">
              <label>
                <span>Rider name</span>
                <input
                  value={createForm.displayName}
                  placeholder="e.g. Ravi Kumar"
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      displayName: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                <span>Phone</span>
                <input
                  type="tel"
                  value={createForm.phone}
                  placeholder="10-digit mobile or +91…"
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      phone: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                <span>Account status</span>
                <select
                  value={createForm.status}
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      status: event.target
                        .value as AdminDeliveryPartnerAccountStatus,
                    }))
                  }
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="suspended">Suspended</option>
                </select>
              </label>

              {createError ? (
                <div className="ad-error">
                  <p>{createError}</p>
                </div>
              ) : null}

              <div className="ad-support__create-actions">
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  disabled={createBusy}
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="ad-btn ad-btn--primary"
                  disabled={createBusy}
                  onClick={() => void submitCreate()}
                >
                  {createBusy ? "Creating…" : "Create rider"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {detail ? (
        <div
          className="ad-orders-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-rider-detail-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close rider details"
            onClick={() => setDetail(null)}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-rider-detail-title">
                  {display(detail.displayName)}
                </h3>
                <p>{accountStatusLabel(detail.status)} account</p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => setDetail(null)}
              >
                Close
              </button>
            </header>
            <dl className="ad-orders-dl">
              <div>
                <dt>Phone</dt>
                <dd>{display(detail.phone)}</dd>
              </div>
              <div>
                <dt>Account status</dt>
                <dd>{accountStatusLabel(detail.status)}</dd>
              </div>
              <div>
                <dt>Current delivery</dt>
                <dd>
                  {detail.currentDelivery
                    ? display(
                        detail.currentDelivery.orderNumber ??
                          detail.currentDelivery.orderId,
                      )
                    : "—"}
                </dd>
              </div>
              <div>
                <dt>Registered</dt>
                <dd>{formatDateTime(detail.createdAt)}</dd>
              </div>
            </dl>
            <p className="ad-orders__hint">
              Active means account status, not online presence. Current delivery
              reflects an active assignment when one exists. Approving a rider
              application does not automatically create a registered partner.
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
