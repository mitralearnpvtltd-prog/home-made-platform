import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  getAdminCustomer,
  getAdminDashboard,
  listAdminCustomers,
  type AdminCustomerDetail,
  type AdminCustomerListItem,
  type AdminCustomerListResponse,
  type AdminCustomerSortField,
  type AdminCustomerSortOrder,
} from "../lib/api";
import { AdminDateRangePicker } from "./AdminDateRangePicker";

type CustomersTab = "all" | "recent" | "frequent";

type Filters = {
  name: string;
  phone: string;
  lastOrderFrom: string;
  lastOrderTo: string;
};

const PAGE_SIZE = 20;
const FREQUENT_MIN_COMPLETED = 3;
const NEW_CUSTOMER_DAYS = 7;

const TABS: Array<{ id: CustomersTab; label: string }> = [
  { id: "all", label: "All Customers" },
  { id: "recent", label: "Recently Registered" },
  { id: "frequent", label: "Frequent Customers" },
];

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

/** IST calendar date offset as YYYY-MM-DD (matches backend daysAgoIstIso). */
function istDateOffset(dayOffset: number): string {
  const now = new Date();
  const istNow = new Date(
    now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }),
  );
  istNow.setDate(istNow.getDate() + dayOffset);
  return `${istNow.getFullYear()}-${pad2(istNow.getMonth() + 1)}-${pad2(istNow.getDate())}`;
}

function newCustomersRegisteredFrom(): string {
  return istDateOffset(-(NEW_CUSTOMER_DAYS - 1));
}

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

function money(value: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function initials(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]!.slice(0, 1)}${parts[1]!.slice(0, 1)}`.toUpperCase();
}

function KpiIcon({
  kind,
}: {
  kind: "total" | "active" | "new" | "blocked";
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
  if (kind === "new") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v8M8 12h8" />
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

function CustomerAvatar({
  name,
  avatarUrl,
}: {
  name: string | null;
  avatarUrl: string | null;
}) {
  if (avatarUrl) {
    return (
      <img
        className="ad-avatar ad-customers__avatar"
        src={avatarUrl}
        alt=""
        width={32}
        height={32}
      />
    );
  }
  return (
    <span className="ad-avatar ad-customers__avatar" aria-hidden>
      {initials(name)}
    </span>
  );
}

export function AdminCustomersPage({
  initialTab = "all",
}: {
  initialTab?: CustomersTab;
}) {
  const [tab, setTab] = useState<CustomersTab>(initialTab);

  const [totalCustomers, setTotalCustomers] = useState<number | null>(null);
  const [newCustomers, setNewCustomers] = useState<number | null>(null);
  const [frequentCustomers, setFrequentCustomers] = useState<number | null>(
    null,
  );
  const [kpiError, setKpiError] = useState<string | null>(null);

  const [draft, setDraft] = useState<Filters>({
    name: "",
    phone: "",
    lastOrderFrom: "",
    lastOrderTo: "",
  });
  const [applied, setApplied] = useState<Filters>({
    name: "",
    phone: "",
    lastOrderFrom: "",
    lastOrderTo: "",
  });
  const [dateError, setDateError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<AdminCustomerSortField>("created_at");
  const [order, setOrder] = useState<AdminCustomerSortOrder>("desc");

  const [list, setList] = useState<AdminCustomerListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [detail, setDetail] = useState<AdminCustomerDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const registeredFrom = newCustomersRegisteredFrom();
        // Total Customers must match Dashboard registeredCustomers (same
        // user_roles + roles.code = 'customer' source), not a divergent list path.
        const [dash, neu, frequent] = await Promise.all([
          getAdminDashboard(controller.signal),
          listAdminCustomers(
            { registeredFrom, page: 1, pageSize: 1 },
            controller.signal,
          ),
          listAdminCustomers(
            {
              minCompletedOrders: FREQUENT_MIN_COMPLETED,
              page: 1,
              pageSize: 1,
            },
            controller.signal,
          ),
        ]);
        if (controller.signal.aborted) return;
        setTotalCustomers(dash.metrics.registeredCustomers);
        setNewCustomers(neu.total);
        setFrequentCustomers(frequent.total);
        setKpiError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setKpiError(
          err instanceof ApiError
            ? err.message
            : "Unable to load customer metrics.",
        );
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setListLoading(true);
      setListError(null);
      try {
        const data = await listAdminCustomers(
          {
            name: applied.name,
            phone: applied.phone,
            lastOrderFrom: applied.lastOrderFrom || undefined,
            lastOrderTo: applied.lastOrderTo || undefined,
            registeredFrom:
              tab === "recent" ? newCustomersRegisteredFrom() : undefined,
            minCompletedOrders:
              tab === "frequent" ? FREQUENT_MIN_COMPLETED : undefined,
            page,
            pageSize: PAGE_SIZE,
            sort,
            order,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setList(data);
          // Keep Total KPI tied to dashboard registeredCustomers — do not
          // overwrite it from the list response (avoids divergent totals).
          if (tab === "recent") setNewCustomers(data.total);
          if (tab === "frequent") setFrequentCustomers(data.total);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setList(null);
        setListError(
          err instanceof ApiError
            ? err.message
            : "Unable to load customers.",
        );
      } finally {
        if (!controller.signal.aborted) setListLoading(false);
      }
    })();
    return () => controller.abort();
  }, [tab, applied, page, sort, order]);

  const kpiCards = useMemo(
    () => [
      {
        id: "total",
        label: "Total Customers",
        value: formatCount(totalCustomers) ?? "—",
        icon: "total" as const,
      },
      {
        id: "active",
        label: "Active Customers",
        value: "—",
        icon: "active" as const,
      },
      {
        id: "new",
        label: "New Customers",
        value: formatCount(newCustomers) ?? "—",
        icon: "new" as const,
      },
      {
        id: "blocked",
        label: "Blocked Customers",
        value: "—",
        icon: "blocked" as const,
      },
    ],
    [totalCustomers, newCustomers],
  );

  function tabCount(id: CustomersTab): number | null {
    if (id === "all") return totalCustomers;
    if (id === "recent") return newCustomers;
    if (id === "frequent") return frequentCustomers;
    return null;
  }

  function selectTab(next: CustomersTab) {
    setTab(next);
    setPage(1);
    setDetail(null);
    setDetailError(null);
  }

  function applyFilters() {
    if (
      draft.lastOrderFrom &&
      draft.lastOrderTo &&
      draft.lastOrderFrom > draft.lastOrderTo
    ) {
      setDateError("Last order From must be on or before To.");
      return;
    }
    setDateError(null);
    setApplied({ ...draft });
    setPage(1);
  }

  function clearFilters() {
    const empty: Filters = {
      name: "",
      phone: "",
      lastOrderFrom: "",
      lastOrderTo: "",
    };
    setDraft(empty);
    setApplied(empty);
    setDateError(null);
    setPage(1);
  }

  function toggleSort(field: AdminCustomerSortField) {
    if (sort === field) {
      setOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSort(field);
      setOrder(field === "full_name" ? "asc" : "desc");
    }
    setPage(1);
  }

  async function openDetails(row: AdminCustomerListItem) {
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const data = await getAdminCustomer(row.id);
      setDetail(data);
    } catch (err) {
      setDetailError(
        err instanceof ApiError
          ? err.message
          : "Unable to load customer details.",
      );
      setDetail({
        id: row.id,
        fullName: row.fullName,
        phone: row.phone,
        email: row.email,
        avatarUrl: row.avatarUrl,
        createdAt: row.createdAt,
        orderSummary: {
          totalOrders: row.totalOrders,
          completedOrders: row.completedOrders,
          lastOrderAt: row.lastOrderAt,
        },
        recentOrders: [],
      });
    } finally {
      setDetailLoading(false);
    }
  }

  return (
    <section className="ad-customers" aria-labelledby="ad-customers-title">
      <header className="ad-orders__head">
        <div>
          <h2 id="ad-customers-title">Customers</h2>
          <p>Registered customer accounts and order activity.</p>
        </div>
        {kpiError ? <small>{kpiError}</small> : null}
      </header>

      <div className="ad-orders__kpi-row" aria-label="Customer metrics">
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

      <div
        className="ad-orders__chips"
        role="tablist"
        aria-label="Customer category"
      >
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

      <div className="ad-card ad-orders__toolbar">
        <div className="ad-orders__filters-row">
          <label className="ad-orders__filter-field ad-orders__filter-field--search">
            <span>Customer Name</span>
            <input
              type="search"
              value={draft.name}
              placeholder="Search name"
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, name: event.target.value }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
          </label>

          <label className="ad-orders__filter-field">
            <span>Phone Number</span>
            <input
              type="search"
              value={draft.phone}
              placeholder="Search phone"
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  phone: event.target.value,
                }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
          </label>

          <div className="ad-orders__filter-field ad-orders__filter-field--dates">
            <span>Last Order Date</span>
            <AdminDateRangePicker
              from={draft.lastOrderFrom}
              to={draft.lastOrderTo}
              error={dateError}
              compact
              onChange={(next) =>
                setDraft((prev) => ({
                  ...prev,
                  lastOrderFrom: next.from,
                  lastOrderTo: next.to,
                }))
              }
            />
          </div>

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
      </div>

      <div className="ad-card ad-orders__table-card">
        {listLoading ? (
          <div className="ad-empty">
            <p>Loading customers…</p>
          </div>
        ) : null}

        {!listLoading && listError ? (
          <div className="ad-error">
            <strong>Customers unavailable</strong>
            <p>{listError}</p>
          </div>
        ) : null}

        {!listLoading && !listError && list && list.items.length === 0 ? (
          <div className="ad-empty">
            <strong>No customers found</strong>
            <p>
              {tab === "recent"
                ? "No customers registered in the last 7 days (IST)."
                : tab === "frequent"
                  ? "No customers have at least 3 completed orders."
                  : totalCustomers === 0
                    ? "No profiles currently have the customer role in user_roles (same source as Dashboard Total Customers). Profiles without that role assignment are excluded."
                    : "No registered customers match the current filters."}
            </p>
          </div>
        ) : null}

        {!listLoading && !listError && list && list.items.length > 0 ? (
          <>
            <div className="ad-table-wrap ad-orders__table-wrap">
              <table className="ad-table">
                <thead>
                  <tr>
                    <th>Photo</th>
                    <th>
                      <button
                        type="button"
                        className="ad-orders__sort"
                        onClick={() => toggleSort("full_name")}
                      >
                        Customer name
                      </button>
                    </th>
                    <th>Phone</th>
                    <th>Email</th>
                    <th>Total orders</th>
                    <th>Completed</th>
                    <th>Last order</th>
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
                      <td>
                        <CustomerAvatar
                          name={row.fullName}
                          avatarUrl={row.avatarUrl}
                        />
                      </td>
                      <td>{display(row.fullName)}</td>
                      <td>{display(row.phone)}</td>
                      <td>{display(row.email)}</td>
                      <td>{row.totalOrders.toLocaleString("en-IN")}</td>
                      <td>
                        {row.completedOrders.toLocaleString("en-IN")}
                      </td>
                      <td>{formatDateTime(row.lastOrderAt)}</td>
                      <td>{formatDateTime(row.createdAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost ad-orders__view"
                          onClick={() => void openDetails(row)}
                        >
                          View Details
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
                {list.total.toLocaleString("en-IN")} customer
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

      {detail || detailLoading ? (
        <div
          className="ad-orders-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-customer-detail-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close customer details"
            onClick={() => {
              setDetail(null);
              setDetailError(null);
            }}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div className="ad-customers__detail-head">
                {detail ? (
                  <CustomerAvatar
                    name={detail.fullName}
                    avatarUrl={detail.avatarUrl}
                  />
                ) : null}
                <div>
                  <h3 id="ad-customer-detail-title">
                    {detailLoading && !detail
                      ? "Loading…"
                      : display(detail?.fullName)}
                  </h3>
                  <p>Customer profile</p>
                </div>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => {
                  setDetail(null);
                  setDetailError(null);
                }}
              >
                Close
              </button>
            </header>

            {detailLoading && !detail ? (
              <div className="ad-empty">
                <p>Loading customer details…</p>
              </div>
            ) : null}

            {detailError ? (
              <div className="ad-error">
                <strong>Details incomplete</strong>
                <p>{detailError}</p>
              </div>
            ) : null}

            {detail ? (
              <>
                <dl className="ad-orders-dl">
                  <div>
                    <dt>Phone</dt>
                    <dd>{display(detail.phone)}</dd>
                  </div>
                  <div>
                    <dt>Email</dt>
                    <dd>{display(detail.email)}</dd>
                  </div>
                  <div>
                    <dt>Registered</dt>
                    <dd>{formatDateTime(detail.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>Total orders</dt>
                    <dd>
                      {detail.orderSummary.totalOrders.toLocaleString("en-IN")}
                    </dd>
                  </div>
                  <div>
                    <dt>Completed orders</dt>
                    <dd>
                      {detail.orderSummary.completedOrders.toLocaleString(
                        "en-IN",
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Last order</dt>
                    <dd>{formatDateTime(detail.orderSummary.lastOrderAt)}</dd>
                  </div>
                </dl>

                <h4 className="ad-customers__orders-title">Recent orders</h4>
                {detail.recentOrders.length === 0 ? (
                  <div className="ad-empty">
                    <p>No orders for this customer yet.</p>
                  </div>
                ) : (
                  <div className="ad-table-wrap">
                    <table className="ad-table">
                      <thead>
                        <tr>
                          <th>Order</th>
                          <th>Status</th>
                          <th>Kitchen</th>
                          <th>Pickup</th>
                          <th>Total</th>
                          <th>Placed</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.recentOrders.map((order) => (
                          <tr key={order.id}>
                            <td>{display(order.orderNumber)}</td>
                            <td>{display(order.status)}</td>
                            <td>{display(order.kitchenName)}</td>
                            <td>{display(order.pickupStopName)}</td>
                            <td>{money(order.total, order.currency)}</td>
                            <td>{formatDateTime(order.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
