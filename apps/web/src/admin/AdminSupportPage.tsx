import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  addAdminSupportMessage,
  createAdminSupportTicket,
  getAdminSupportMetrics,
  getAdminSupportTicket,
  listAdminSupportTickets,
  searchAdminSupportAdmins,
  searchAdminSupportLocations,
  searchAdminSupportUsers,
  updateAdminSupportTicket,
  type AdminSupportAdminSearchItem,
  type AdminSupportLocationSummary,
  type AdminSupportMetrics,
  type AdminSupportRequesterRole,
  type AdminSupportSortField,
  type AdminSupportSortOrder,
  type AdminSupportTicketCategory,
  type AdminSupportTicketDetail,
  type AdminSupportTicketListResponse,
  type AdminSupportTicketPriority,
  type AdminSupportTicketStatus,
  type AdminSupportUserSearchItem,
} from "../lib/api";
import { navigate, PATHS } from "../navigation";

export type SupportTab =
  | "all"
  | "new"
  | "waiting"
  | "resolved"
  | "closed";

type Filters = {
  q: string;
  userType: "" | AdminSupportRequesterRole;
  status: "" | AdminSupportTicketStatus;
  location: string;
};

const PAGE_SIZE = 20;

const TABS: Array<{ id: SupportTab; label: string }> = [
  { id: "all", label: "All Tickets" },
  { id: "new", label: "New Tickets" },
  { id: "waiting", label: "Waiting for Response" },
  { id: "resolved", label: "Resolved" },
  { id: "closed", label: "Closed" },
];

const EMPTY_FILTERS: Filters = {
  q: "",
  userType: "",
  status: "",
  location: "",
};

const CATEGORIES: AdminSupportTicketCategory[] = [
  "order",
  "payment",
  "pickup",
  "cook",
  "account",
  "app",
  "other",
];

const PRIORITIES: AdminSupportTicketPriority[] = [
  "low",
  "normal",
  "high",
  "urgent",
];

const STATUSES: AdminSupportTicketStatus[] = [
  "open",
  "in_progress",
  "waiting_on_user",
  "resolved",
  "closed",
];

const USER_TYPES: Array<{ id: AdminSupportRequesterRole; label: string }> = [
  { id: "customer", label: "Customer" },
  { id: "cook", label: "Home Chef" },
  { id: "delivery_partner", label: "Rider" },
];

function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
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

function statusLabel(status: AdminSupportTicketStatus) {
  if (status === "in_progress") return "In Progress";
  if (status === "waiting_on_user") return "Waiting for Response";
  return status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function roleLabel(role: AdminSupportRequesterRole) {
  if (role === "cook") return "Home Chef";
  if (role === "delivery_partner") return "Rider";
  return "Customer";
}

function tabPath(tab: SupportTab): string {
  if (tab === "new") return PATHS.adminSupportNew;
  if (tab === "waiting") return PATHS.adminSupportWaiting;
  if (tab === "resolved") return PATHS.adminSupportResolved;
  if (tab === "closed") return PATHS.adminSupportClosed;
  return PATHS.adminSupportTickets;
}

function KpiIcon({
  kind,
}: {
  kind: "total" | "open" | "progress" | "resolved";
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
  if (kind === "open") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 8v4l2.5 1.5" />
      </svg>
    );
  }
  if (kind === "progress") {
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
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

type CreateForm = {
  userType: AdminSupportRequesterRole;
  requesterProfileId: string;
  requesterLabel: string;
  subject: string;
  category: AdminSupportTicketCategory;
  description: string;
  priority: AdminSupportTicketPriority;
  orderId: string;
  locationId: string;
  locationLabel: string;
};

const EMPTY_CREATE: CreateForm = {
  userType: "customer",
  requesterProfileId: "",
  requesterLabel: "",
  subject: "",
  category: "order",
  description: "",
  priority: "normal",
  orderId: "",
  locationId: "",
  locationLabel: "",
};

export function AdminSupportPage({
  initialTab = "all",
}: {
  initialTab?: SupportTab;
}) {
  const [tab, setTab] = useState<SupportTab>(initialTab);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<AdminSupportSortField>("created_at");
  const [order, setOrder] = useState<AdminSupportSortOrder>("desc");

  const [metrics, setMetrics] = useState<AdminSupportMetrics | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [list, setList] = useState<AdminSupportTicketListResponse | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminSupportTicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [replyBody, setReplyBody] = useState("");
  const [replyInternal, setReplyInternal] = useState(false);
  const [editStatus, setEditStatus] = useState<AdminSupportTicketStatus>("open");
  const [editPriority, setEditPriority] =
    useState<AdminSupportTicketPriority>("normal");

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>(EMPTY_CREATE);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [userResults, setUserResults] = useState<AdminSupportUserSearchItem[]>(
    [],
  );
  const [userSearching, setUserSearching] = useState(false);
  const [locationQuery, setLocationQuery] = useState("");
  const [locationResults, setLocationResults] = useState<
    AdminSupportLocationSummary[]
  >([]);
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const [adminQuery, setAdminQuery] = useState("");
  const [adminResults, setAdminResults] = useState<AdminSupportAdminSearchItem[]>(
    [],
  );
  const [adminSearching, setAdminSearching] = useState(false);
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignNotice, setAssignNotice] = useState<string | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const controller = new AbortController();
    setMetricsError(null);
    getAdminSupportMetrics(controller.signal)
      .then(setMetrics)
      .catch((err) => {
        if (controller.signal.aborted) return;
        setMetrics(null);
        setMetricsError(
          err instanceof ApiError
            ? err.message
            : "Unable to load support metrics.",
        );
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setListLoading(true);
    setListError(null);

    const params: Parameters<typeof listAdminSupportTickets>[0] = {
      page,
      pageSize: PAGE_SIZE,
      sort,
      order,
      q: filters.q || undefined,
      userType: filters.userType || undefined,
      location: filters.location || undefined,
    };

    if (tab === "new") {
      params.newOnly = true;
    } else if (tab === "waiting") {
      params.status = "waiting_on_user";
    } else if (tab === "resolved") {
      params.status = "resolved";
    } else if (tab === "closed") {
      params.status = "closed";
    } else if (filters.status) {
      params.status = filters.status;
    }

    listAdminSupportTickets(params, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setList(response);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setList(null);
        setListError(
          err instanceof ApiError
            ? err.message
            : "Unable to load support tickets.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setListLoading(false);
      });

    return () => controller.abort();
  }, [tab, filters, page, sort, order, listRefreshKey]);

  useEffect(() => {
    if (!detailId) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    getAdminSupportTicket(detailId, controller.signal)
      .then((ticket) => {
        if (controller.signal.aborted) return;
        setDetail(ticket);
        setEditStatus(ticket.status);
        setEditPriority(ticket.priority);
        setReplyBody("");
        setReplyInternal(false);
        setActionError(null);
        setAssignError(null);
        setAssignNotice(null);
        setAdminQuery("");
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setDetail(null);
        setDetailError(
          err instanceof ApiError
            ? err.message
            : "Unable to load ticket details.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [detailId]);

  useEffect(() => {
    if (!createOpen) return;
    const q = userQuery.trim();
    if (!q) {
      setUserResults([]);
      setUserSearching(false);
      return;
    }
    const controller = new AbortController();
    setUserSearching(true);
    const timer = window.setTimeout(() => {
      searchAdminSupportUsers(
        {
          userType: createForm.userType,
          q,
          page: 1,
          pageSize: 8,
        },
        controller.signal,
      )
        .then((response) => {
          if (!controller.signal.aborted) setUserResults(response.items);
        })
        .catch(() => {
          if (!controller.signal.aborted) setUserResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setUserSearching(false);
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [createOpen, createForm.userType, userQuery]);

  useEffect(() => {
    if (!createOpen) return;
    const q = locationQuery.trim();
    if (!q) {
      setLocationResults([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      searchAdminSupportLocations(
        { q, page: 1, pageSize: 8 },
        controller.signal,
      )
        .then((response) => {
          if (!controller.signal.aborted) setLocationResults(response.items);
        })
        .catch(() => {
          if (!controller.signal.aborted) setLocationResults([]);
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [createOpen, locationQuery]);

  useEffect(() => {
    if (!detailId) return;
    const controller = new AbortController();
    setAdminSearching(true);
    const timer = window.setTimeout(() => {
      searchAdminSupportAdmins(
        { q: adminQuery, page: 1, pageSize: 20 },
        controller.signal,
      )
        .then((response) => {
          if (!controller.signal.aborted) setAdminResults(response.items);
        })
        .catch(() => {
          if (!controller.signal.aborted) setAdminResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setAdminSearching(false);
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [detailId, adminQuery]);

  const kpiCards = useMemo(
    () => [
      {
        id: "total",
        label: "Total Tickets",
        value: formatCount(metrics?.totalTickets),
        icon: "total" as const,
      },
      {
        id: "open",
        label: "Open Tickets",
        value: formatCount(metrics?.openTickets),
        icon: "open" as const,
      },
      {
        id: "progress",
        label: "In Progress",
        value: formatCount(metrics?.inProgressTickets),
        icon: "progress" as const,
      },
      {
        id: "resolved",
        label: "Resolved Tickets",
        value: formatCount(metrics?.resolvedTickets),
        icon: "resolved" as const,
      },
    ],
    [metrics],
  );

  function selectTab(next: SupportTab) {
    setTab(next);
    setPage(1);
    navigate(tabPath(next));
  }

  function applyFilters() {
    setFilters(draft);
    setPage(1);
  }

  function clearFilters() {
    setDraft(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    setPage(1);
  }

  function toggleSort(field: AdminSupportSortField) {
    if (sort === field) {
      setOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSort(field);
      setOrder("desc");
    }
    setPage(1);
  }

  async function refreshMetricsAndList() {
    try {
      const nextMetrics = await getAdminSupportMetrics();
      setMetrics(nextMetrics);
      setMetricsError(null);
    } catch (err) {
      setMetricsError(
        err instanceof ApiError
          ? err.message
          : "Unable to load support metrics.",
      );
    }
    setListRefreshKey((key) => key + 1);
  }

  async function submitCreate() {
    if (!createForm.requesterProfileId) {
      setCreateError("Select a user for this ticket.");
      return;
    }
    if (!createForm.subject.trim() || !createForm.description.trim()) {
      setCreateError("Subject and description are required.");
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await createAdminSupportTicket({
        userType: createForm.userType,
        requesterProfileId: createForm.requesterProfileId,
        subject: createForm.subject.trim(),
        category: createForm.category,
        description: createForm.description.trim(),
        priority: createForm.priority,
        orderId: createForm.orderId.trim() || undefined,
        locationId: createForm.locationId.trim() || undefined,
        locationLabel: createForm.locationLabel.trim() || undefined,
      });
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);
      setUserQuery("");
      setLocationQuery("");
      setDetailId(created.id);
      await refreshMetricsAndList();
    } catch (err) {
      setCreateError(
        err instanceof ApiError
          ? err.message
          : "Unable to create support ticket.",
      );
    } finally {
      setCreateBusy(false);
    }
  }

  async function submitReply() {
    if (!detail || !replyBody.trim()) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const updated = await addAdminSupportMessage(detail.id, {
        body: replyBody.trim(),
        isInternal: replyInternal,
      });
      setDetail(updated);
      setEditStatus(updated.status);
      setReplyBody("");
      setReplyInternal(false);
      await refreshMetricsAndList();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Unable to send reply.",
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function submitTicketPatch() {
    if (!detail) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const updated = await updateAdminSupportTicket(detail.id, {
        status: editStatus,
        priority: editPriority,
      });
      setDetail(updated);
      setEditStatus(updated.status);
      setEditPriority(updated.priority);
      await refreshMetricsAndList();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Unable to update ticket.",
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function assignTicket(adminProfileId: string) {
    if (!detail) return;
    setAssignBusy(true);
    setAssignError(null);
    setAssignNotice(null);
    try {
      const updated = await updateAdminSupportTicket(detail.id, {
        assignedAdminProfileId: adminProfileId,
      });
      setDetail(updated);
      setAssignNotice("Ticket assigned.");
      await refreshMetricsAndList();
    } catch (err) {
      setAssignError(
        err instanceof ApiError ? err.message : "Unable to assign ticket.",
      );
    } finally {
      setAssignBusy(false);
    }
  }

  async function unassignTicket() {
    if (!detail) return;
    setAssignBusy(true);
    setAssignError(null);
    setAssignNotice(null);
    try {
      const updated = await updateAdminSupportTicket(detail.id, {
        assignedAdminProfileId: null,
      });
      setDetail(updated);
      setAssignNotice("Ticket unassigned.");
      await refreshMetricsAndList();
    } catch (err) {
      setAssignError(
        err instanceof ApiError ? err.message : "Unable to unassign ticket.",
      );
    } finally {
      setAssignBusy(false);
    }
  }

  const totalPages = list?.totalPages ?? 0;

  return (
    <section className="ad-support" aria-labelledby="ad-support-title">
      <header className="ad-orders__head ad-support__head">
        <div>
          <h2 id="ad-support-title">Support & Complaints</h2>
          <p>Manage support tickets for customers, home chefs and riders</p>
        </div>
        <button
          type="button"
          className="ad-btn ad-btn--primary"
          onClick={() => {
            setCreateOpen(true);
            setCreateError(null);
            setCreateForm(EMPTY_CREATE);
            setUserQuery("");
            setUserResults([]);
            setLocationQuery("");
            setLocationResults([]);
          }}
        >
          Create Ticket
        </button>
      </header>

      {metricsError ? (
        <div className="ad-error">
          <strong>Metrics unavailable</strong>
          <p>{metricsError}</p>
        </div>
      ) : null}

      <div className="ad-orders__kpi-row" aria-label="Support ticket metrics">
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

      <div className="ad-orders__tabs" role="tablist" aria-label="Support tabs">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`ad-orders__chip${tab === item.id ? " is-active" : ""}`}
            onClick={() => selectTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "new" ? (
        <p className="ad-support__tab-note" role="note">
          New Tickets are open tickets that have not received an admin message
          yet. Tickets created by an admin start with an admin message, so they
          appear under All Tickets (status Open) instead of New.
        </p>
      ) : null}

      <div className="ad-card ad-orders__toolbar">
        <div className="ad-orders__filters-row">
          <label className="ad-orders__filter-field ad-orders__filter-field--search">
            <span>Ticket ID</span>
            <input
              type="search"
              value={draft.q}
              placeholder="Search ticket ID"
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, q: event.target.value }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
          </label>

          <label className="ad-orders__filter-field">
            <span>User Type</span>
            <select
              value={draft.userType}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  userType: event.target.value as Filters["userType"],
                }))
              }
            >
              <option value="">All</option>
              {USER_TYPES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          <label className="ad-orders__filter-field">
            <span>Ticket Status</span>
            <select
              value={draft.status}
              disabled={tab !== "all"}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  status: event.target.value as Filters["status"],
                }))
              }
            >
              <option value="">All</option>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </label>

          <label className="ad-orders__filter-field">
            <span>Location</span>
            <input
              type="search"
              value={draft.location}
              placeholder="Label or location id"
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  location: event.target.value,
                }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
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
      </div>

      <div className="ad-card ad-orders__table-card">
        {listLoading ? (
          <div className="ad-empty">
            <p>Loading tickets…</p>
          </div>
        ) : null}

        {!listLoading && listError ? (
          <div className="ad-error">
            <strong>Tickets unavailable</strong>
            <p>{listError}</p>
          </div>
        ) : null}

        {!listLoading && !listError && list && list.items.length === 0 ? (
          <div className="ad-empty">
            <strong>No tickets found</strong>
            <p>No support tickets match the current tab and filters.</p>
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
                        className="ad-table__sort"
                        onClick={() => toggleSort("public_id")}
                      >
                        Ticket ID
                        {sort === "public_id"
                          ? order === "asc"
                            ? " ↑"
                            : " ↓"
                          : ""}
                      </button>
                    </th>
                    <th>Subject</th>
                    <th>User</th>
                    <th>Type</th>
                    <th>
                      <button
                        type="button"
                        className="ad-table__sort"
                        onClick={() => toggleSort("status")}
                      >
                        Status
                        {sort === "status"
                          ? order === "asc"
                            ? " ↑"
                            : " ↓"
                          : ""}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        className="ad-table__sort"
                        onClick={() => toggleSort("priority")}
                      >
                        Priority
                        {sort === "priority"
                          ? order === "asc"
                            ? " ↑"
                            : " ↓"
                          : ""}
                      </button>
                    </th>
                    <th>Location</th>
                    <th>
                      <button
                        type="button"
                        className="ad-table__sort"
                        onClick={() => toggleSort("created_at")}
                      >
                        Created
                        {sort === "created_at"
                          ? order === "asc"
                            ? " ↑"
                            : " ↓"
                          : ""}
                      </button>
                    </th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {list.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <code>{row.publicId}</code>
                      </td>
                      <td>{row.subject}</td>
                      <td>
                        {display(row.requester?.fullName)}
                        <div className="ad-support__muted">
                          {display(row.requester?.email)}
                        </div>
                      </td>
                      <td>{roleLabel(row.requesterRole)}</td>
                      <td>
                        <span
                          className={`ad-support__status is-${row.status}`}
                        >
                          {statusLabel(row.status)}
                        </span>
                      </td>
                      <td>{row.priority}</td>
                      <td>{display(row.locationLabel)}</td>
                      <td>{formatDateTime(row.createdAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost ad-btn--small"
                          onClick={() => setDetailId(row.id)}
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
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={page <= 1}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              >
                Previous
              </button>
              <span>
                Page {page}
                {totalPages > 0 ? ` of ${totalPages}` : ""} ·{" "}
                {formatCount(list.total)} tickets
              </span>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={totalPages === 0 || page >= totalPages}
                onClick={() => setPage((prev) => prev + 1)}
              >
                Next
              </button>
            </div>
          </>
        ) : null}
      </div>

      {detailId ? (
        <div className="ad-orders-drawer" role="dialog" aria-modal="true">
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close ticket details"
            onClick={() => setDetailId(null)}
          />
          <div className="ad-orders-drawer__panel ad-support__drawer">
            <header className="ad-orders-drawer__head">
              <div>
                <h3>{detail?.publicId ?? "Ticket"}</h3>
                <p>{detail?.subject ?? "Loading…"}</p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => setDetailId(null)}
              >
                Close
              </button>
            </header>

            {detailLoading ? (
              <div className="ad-empty">
                <p>Loading ticket…</p>
              </div>
            ) : null}

            {detailError ? (
              <div className="ad-error">
                <strong>Ticket unavailable</strong>
                <p>{detailError}</p>
              </div>
            ) : null}

            {detail ? (
              <div className="ad-orders-drawer__body ad-support__detail">
                <dl className="ad-support__meta">
                  <div>
                    <dt>Requester</dt>
                    <dd>
                      {display(detail.requester?.fullName)} (
                      {roleLabel(detail.requesterRole)})
                      <div className="ad-support__muted">
                        {display(detail.requester?.email)} ·{" "}
                        {display(detail.requester?.phone)}
                      </div>
                    </dd>
                  </div>
                  <div>
                    <dt>Category / Priority</dt>
                    <dd>
                      {detail.category} · {detail.priority}
                    </dd>
                  </div>
                  <div>
                    <dt>Status</dt>
                    <dd>{statusLabel(detail.status)}</dd>
                  </div>
                  <div>
                    <dt>Location</dt>
                    <dd>
                      {display(
                        detail.locationLabel ??
                          (detail.location
                            ? [detail.location.name, detail.location.city]
                                .filter(Boolean)
                                .join(", ")
                            : null),
                      )}
                    </dd>
                  </div>
                  {detail.order ? (
                    <div>
                      <dt>Linked order</dt>
                      <dd>
                        {detail.order.orderNumber} · {detail.order.status} ·{" "}
                        {detail.order.paymentStatus}
                      </dd>
                    </div>
                  ) : null}
                </dl>

                <div className="ad-support__controls">
                  <label>
                    <span>Status</span>
                    <select
                      value={editStatus}
                      onChange={(event) =>
                        setEditStatus(
                          event.target.value as AdminSupportTicketStatus,
                        )
                      }
                    >
                      {STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {statusLabel(status)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Priority</span>
                    <select
                      value={editPriority}
                      onChange={(event) =>
                        setEditPriority(
                          event.target.value as AdminSupportTicketPriority,
                        )
                      }
                    >
                      {PRIORITIES.map((priority) => (
                        <option key={priority} value={priority}>
                          {priority}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="ad-btn ad-btn--primary"
                    disabled={actionBusy}
                    onClick={() => void submitTicketPatch()}
                  >
                    Save changes
                  </button>
                </div>

                <section aria-labelledby="ad-support-assign-title">
                  <h4 id="ad-support-assign-title">Assignment</h4>
                  <p className="ad-support__muted">
                    Currently assigned:{" "}
                    {detail.assignedAdmin
                      ? display(detail.assignedAdmin.fullName) ||
                        display(detail.assignedAdmin.email)
                      : "Unassigned"}
                  </p>
                  <label>
                    <span>Search admins</span>
                    <input
                      type="search"
                      value={adminQuery}
                      placeholder="Name, email or phone"
                      onChange={(event) => setAdminQuery(event.target.value)}
                    />
                  </label>
                  {adminSearching ? (
                    <p className="ad-support__muted">Loading admins…</p>
                  ) : null}
                  <ul className="ad-support__user-list">
                    {adminResults.map((admin) => (
                      <li key={admin.profileId}>
                        <button
                          type="button"
                          disabled={assignBusy}
                          className={
                            detail.assignedAdmin?.id === admin.profileId
                              ? "is-selected"
                              : undefined
                          }
                          onClick={() => void assignTicket(admin.profileId)}
                        >
                          <strong>{display(admin.displayName)}</strong>
                          <span>
                            {display(admin.email)} · {display(admin.phone)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="ad-support__create-actions">
                    <button
                      type="button"
                      className="ad-btn ad-btn--ghost"
                      disabled={assignBusy || !detail.assignedAdmin}
                      onClick={() => void unassignTicket()}
                    >
                      Unassign
                    </button>
                  </div>
                  {assignNotice ? (
                    <p className="ad-support__selected" role="status">
                      {assignNotice}
                    </p>
                  ) : null}
                  {assignError ? (
                    <div className="ad-error">
                      <p>{assignError}</p>
                    </div>
                  ) : null}
                </section>

                <section aria-labelledby="ad-support-thread-title">
                  <h4 id="ad-support-thread-title">Conversation</h4>
                  <div className="ad-support__thread">
                    {detail.messages.map((message) => (
                      <article
                        key={message.id}
                        className={`ad-support__bubble is-${message.authorKind}${
                          message.isInternal ? " is-internal" : ""
                        }`}
                      >
                        <header>
                          <strong>
                            {message.isInternal
                              ? "Internal note"
                              : message.authorKind === "admin"
                                ? "Admin"
                                : message.authorKind === "system"
                                  ? "System"
                                  : "Requester"}
                          </strong>
                          <span>{formatDateTime(message.createdAt)}</span>
                        </header>
                        <p>{message.body}</p>
                      </article>
                    ))}
                  </div>
                </section>

                <section aria-labelledby="ad-support-reply-title">
                  <h4 id="ad-support-reply-title">Reply</h4>
                  <p className="ad-support__muted">
                    Replies are saved to the ticket. No email or SMS is sent.
                  </p>
                  <textarea
                    value={replyBody}
                    rows={4}
                    placeholder="Write a reply or internal note…"
                    onChange={(event) => setReplyBody(event.target.value)}
                  />
                  <label className="ad-support__check">
                    <input
                      type="checkbox"
                      checked={replyInternal}
                      onChange={(event) =>
                        setReplyInternal(event.target.checked)
                      }
                    />
                    Internal staff note (not a public reply)
                  </label>
                  <button
                    type="button"
                    className="ad-btn ad-btn--primary"
                    disabled={actionBusy || !replyBody.trim()}
                    onClick={() => void submitReply()}
                  >
                    {replyInternal ? "Save note" : "Send reply"}
                  </button>
                </section>

                <section aria-labelledby="ad-support-history-title">
                  <h4 id="ad-support-history-title">Status history</h4>
                  <ul className="ad-support__history">
                    {detail.statusHistory.map((event) => (
                      <li key={event.id}>
                        <strong>
                          {event.fromStatus
                            ? `${statusLabel(event.fromStatus)} → `
                            : ""}
                          {statusLabel(event.toStatus)}
                        </strong>
                        <span>{formatDateTime(event.createdAt)}</span>
                        {event.note ? (
                          <div className="ad-support__muted">{event.note}</div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>

                {actionError ? (
                  <div className="ad-error">
                    <p>{actionError}</p>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {createOpen ? (
        <div className="ad-orders-drawer" role="dialog" aria-modal="true">
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close create ticket"
            onClick={() => setCreateOpen(false)}
          />
          <div className="ad-orders-drawer__panel ad-support__drawer">
            <header className="ad-orders-drawer__head">
              <div>
                <h3>Create Ticket</h3>
                <p>Open a ticket for an existing customer, chef or rider</p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => setCreateOpen(false)}
              >
                Close
              </button>
            </header>

            <div className="ad-orders-drawer__body ad-support__create">
              <div className="ad-support__create-row">
                <label>
                  <span>User type</span>
                  <select
                    value={createForm.userType}
                    onChange={(event) => {
                      const userType = event.target
                        .value as AdminSupportRequesterRole;
                      setCreateForm((prev) => ({
                        ...prev,
                        userType,
                        requesterProfileId: "",
                        requesterLabel: "",
                      }));
                      setUserQuery("");
                      setUserResults([]);
                    }}
                  >
                    {USER_TYPES.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span>Find user</span>
                  <input
                    type="search"
                    value={userQuery}
                    placeholder="Type name, email or phone"
                    onChange={(event) => {
                      setUserQuery(event.target.value);
                      if (createForm.requesterProfileId) {
                        setCreateForm((prev) => ({
                          ...prev,
                          requesterProfileId: "",
                          requesterLabel: "",
                        }));
                      }
                    }}
                  />
                </label>
              </div>

              {createForm.requesterProfileId ? (
                <div className="ad-support__selected-chip">
                  <span>
                    Selected: <strong>{createForm.requesterLabel}</strong>
                  </span>
                  <button
                    type="button"
                    className="ad-btn ad-btn--ghost"
                    onClick={() => {
                      setCreateForm((prev) => ({
                        ...prev,
                        requesterProfileId: "",
                        requesterLabel: "",
                      }));
                      setUserQuery("");
                      setUserResults([]);
                    }}
                  >
                    Change
                  </button>
                </div>
              ) : (
                <>
                  {userSearching ? (
                    <p className="ad-support__muted">Searching…</p>
                  ) : null}
                  {userResults.length > 0 ? (
                    <ul className="ad-support__user-list">
                      {userResults.map((user) => (
                        <li key={user.profileId}>
                          <button
                            type="button"
                            onClick={() => {
                              setCreateForm((prev) => ({
                                ...prev,
                                requesterProfileId: user.profileId,
                                requesterLabel:
                                  user.displayName ||
                                  user.email ||
                                  user.phone ||
                                  user.profileId,
                              }));
                              setUserQuery("");
                              setUserResults([]);
                            }}
                          >
                            <strong>{display(user.displayName)}</strong>
                            <span>
                              {display(user.email)} · {display(user.phone)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : userQuery.trim() && !userSearching ? (
                    <p className="ad-support__muted">No matching users.</p>
                  ) : (
                    <p className="ad-support__muted">
                      Search to pick who this ticket is for.
                    </p>
                  )}
                </>
              )}

              <label>
                <span>Subject</span>
                <input
                  value={createForm.subject}
                  placeholder="Short summary"
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      subject: event.target.value,
                    }))
                  }
                />
              </label>

              <div className="ad-support__create-row">
                <label>
                  <span>Category</span>
                  <select
                    value={createForm.category}
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        category: event.target
                          .value as AdminSupportTicketCategory,
                      }))
                    }
                  >
                    {CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span>Priority</span>
                  <select
                    value={createForm.priority}
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        priority: event.target
                          .value as AdminSupportTicketPriority,
                      }))
                    }
                  >
                    {PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {priority}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label>
                <span>Description</span>
                <textarea
                  rows={3}
                  value={createForm.description}
                  placeholder="What happened?"
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      description: event.target.value,
                    }))
                  }
                />
              </label>

              <details className="ad-support__optional">
                <summary>Optional links</summary>
                <div className="ad-support__optional-body">
                  <label>
                    <span>Linked order ID</span>
                    <input
                      value={createForm.orderId}
                      placeholder="Order UUID"
                      onChange={(event) =>
                        setCreateForm((prev) => ({
                          ...prev,
                          orderId: event.target.value,
                        }))
                      }
                    />
                  </label>

                  <label>
                    <span>Location</span>
                    <input
                      type="search"
                      value={locationQuery}
                      placeholder="Search catalogue locations"
                      onChange={(event) => {
                        setLocationQuery(event.target.value);
                        if (createForm.locationId) {
                          setCreateForm((prev) => ({
                            ...prev,
                            locationId: "",
                            locationLabel: "",
                          }));
                        }
                      }}
                    />
                  </label>
                  {createForm.locationId ? (
                    <div className="ad-support__selected-chip">
                      <span>
                        Location: <strong>{createForm.locationLabel}</strong>
                      </span>
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        onClick={() => {
                          setCreateForm((prev) => ({
                            ...prev,
                            locationId: "",
                            locationLabel: "",
                          }));
                          setLocationQuery("");
                          setLocationResults([]);
                        }}
                      >
                        Clear
                      </button>
                    </div>
                  ) : null}
                  {locationResults.length > 0 ? (
                    <ul className="ad-support__user-list">
                      {locationResults.map((location) => (
                        <li key={location.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setCreateForm((prev) => ({
                                ...prev,
                                locationId: location.id,
                                locationLabel: [
                                  location.name,
                                  location.city,
                                  location.state,
                                ]
                                  .filter(Boolean)
                                  .join(", "),
                              }));
                              setLocationQuery("");
                              setLocationResults([]);
                            }}
                          >
                            <strong>{location.name}</strong>
                            <span>
                              {[location.city, location.state]
                                .filter(Boolean)
                                .join(", ")}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </details>

              {createError ? (
                <div className="ad-error">
                  <p>{createError}</p>
                </div>
              ) : null}

              <div className="ad-support__create-actions">
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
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
                  {createBusy ? "Creating…" : "Create ticket"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
