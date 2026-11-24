import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  activateAdminBusRoute,
  createAdminBusRoute,
  deactivateAdminBusRoute,
  deleteAdminBusRoute,
  getAdminBusRouteMetrics,
  listAdminBusRoutes,
  listAdminOrders,
  listAdminTrips,
  listLocationCatalogue,
  updateAdminBusRoute,
  type AdminBusRouteListItem,
  type AdminBusRouteListResponse,
  type AdminBusRouteMetrics,
  type AdminBusRouteStatus,
  type AdminOrderListItem,
  type AdminOrderListResponse,
  type AdminOrderStatus,
  type AdminTripListItem,
  type AdminTripListResponse,
  type LocationSearchResult,
} from "../lib/api";

type BusTab =
  | "all"
  | "active"
  | "completed"
  | "passenger-orders"
  | "cancelled";

type Filters = {
  name: string;
  busNumber: string;
  status: string;
};

type RouteFormState = {
  name: string;
  fromLocationId: string;
  toLocationId: string;
  busNumber: string;
  status: AdminBusRouteStatus;
};

const PAGE_SIZE = 20;

const TABS: Array<{ id: BusTab; label: string }> = [
  { id: "all", label: "All Routes" },
  { id: "active", label: "Active Routes" },
  { id: "completed", label: "Completed" },
  { id: "passenger-orders", label: "Passenger Orders" },
  { id: "cancelled", label: "Cancelled" },
];

const ORDER_STATUSES: AdminOrderStatus[] = [
  "placed",
  "confirmed",
  "preparing",
  "ready_for_pickup",
  "completed",
  "cancelled",
];

const EMPTY_FORM: RouteFormState = {
  name: "",
  fromLocationId: "",
  toLocationId: "",
  busNumber: "",
  status: "active",
};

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

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00+05:30`);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
  }
  return formatDateTime(value);
}

function money(value: number, currency = "INR") {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value);
}

function sentenceCase(value: string) {
  const normalized = value.replace(/_/g, " ").toLowerCase();
  if (!normalized) return normalized;
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function locationLabel(loc: {
  name: string;
  city: string | null;
  state: string;
}) {
  const parts = [loc.name, loc.city, loc.state].filter(
    (part) => part && String(part).trim(),
  );
  return parts.join(", ");
}

function KpiIcon({
  kind,
}: {
  kind: "total" | "active" | "inactive" | "cancelled";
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
        <path d="M4 17h16" />
        <path d="M6 17V9l6-4 6 4v8" />
        <path d="M10 17v-4h4v4" />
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
  if (kind === "inactive") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="M8 12h8" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8" />
      <path d="m9 9 6 6M15 9l-6 6" />
    </svg>
  );
}

function isRouteTab(tab: BusTab) {
  return tab === "all" || tab === "active";
}

function isTripTab(tab: BusTab) {
  return tab === "completed" || tab === "cancelled";
}

export function AdminBusRoutesPage({
  initialTab = "all",
}: {
  initialTab?: BusTab;
}) {
  const [tab, setTab] = useState<BusTab>(initialTab);
  const [metrics, setMetrics] = useState<AdminBusRouteMetrics | null>(null);
  const [kpiError, setKpiError] = useState<string | null>(null);

  const [draft, setDraft] = useState<Filters>({
    name: "",
    busNumber: "",
    status: "",
  });
  const [applied, setApplied] = useState<Filters>({
    name: "",
    busNumber: "",
    status: "",
  });
  const [page, setPage] = useState(1);

  const [routes, setRoutes] = useState<AdminBusRouteListResponse | null>(null);
  const [trips, setTrips] = useState<AdminTripListResponse | null>(null);
  const [orders, setOrders] = useState<AdminOrderListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [fromLocations, setFromLocations] = useState<LocationSearchResult[]>(
    [],
  );
  const [toLocations, setToLocations] = useState<LocationSearchResult[]>([]);
  const [locationsError, setLocationsError] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<AdminBusRouteListItem | null>(null);
  const [form, setForm] = useState<RouteFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const data = await getAdminBusRouteMetrics(controller.signal);
        if (controller.signal.aborted) return;
        setMetrics(data);
        setKpiError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setKpiError(
          err instanceof ApiError
            ? err.message
            : "Unable to load bus route metrics.",
        );
      }
    })();
    return () => controller.abort();
  }, [refreshKey]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const [from, to] = await Promise.all([
          listLocationCatalogue("from_locality", controller.signal),
          listLocationCatalogue("to_destination", controller.signal),
        ]);
        if (controller.signal.aborted) return;
        setFromLocations(from);
        setToLocations(to);
        setLocationsError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setLocationsError(
          err instanceof ApiError
            ? err.message
            : "Unable to load location catalogues.",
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
        if (isRouteTab(tab)) {
          const status: AdminBusRouteStatus | undefined =
            tab === "active"
              ? "active"
              : applied.status === "active" || applied.status === "inactive"
                ? applied.status
                : undefined;
          const data = await listAdminBusRoutes(
            {
              name: applied.name,
              busNumber: applied.busNumber,
              status,
              page,
              pageSize: PAGE_SIZE,
              sort: "created_at",
              order: "desc",
            },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setRoutes(data);
          setTrips(null);
          setOrders(null);
        } else if (isTripTab(tab)) {
          const data = await listAdminTrips(
            {
              routeName: applied.name,
              busNumber: applied.busNumber,
              status: tab === "completed" ? "completed" : "cancelled",
              page,
              pageSize: PAGE_SIZE,
              sort: "service_date",
              order: "desc",
            },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setTrips(data);
          setRoutes(null);
          setOrders(null);
        } else {
          const orderStatus =
            applied.status &&
            ORDER_STATUSES.includes(applied.status as AdminOrderStatus)
              ? (applied.status as AdminOrderStatus)
              : undefined;
          const data = await listAdminOrders(
            {
              journey: applied.name,
              busNumber: applied.busNumber,
              status: orderStatus,
              page,
              pageSize: PAGE_SIZE,
              sort: "created_at",
              order: "desc",
            },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setOrders(data);
          setRoutes(null);
          setTrips(null);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setListError(
          err instanceof ApiError
            ? err.message
            : "Unable to load Bus / Route Management data.",
        );
        setRoutes(null);
        setTrips(null);
        setOrders(null);
      } finally {
        if (!controller.signal.aborted) setListLoading(false);
      }
    })();
    return () => controller.abort();
  }, [tab, applied, page, refreshKey]);

  const kpiCards = useMemo(
    () => [
      {
        id: "total",
        label: "Total Routes",
        value: formatCount(metrics?.totalRoutes),
        icon: "total" as const,
      },
      {
        id: "active",
        label: "Active Routes",
        value: formatCount(metrics?.activeRoutes),
        icon: "active" as const,
      },
      {
        id: "inactive",
        label: "Inactive Routes",
        value: formatCount(metrics?.inactiveRoutes),
        icon: "inactive" as const,
      },
      {
        id: "cancelled",
        label: "Cancelled",
        value: formatCount(metrics?.cancelledTrips),
        icon: "cancelled" as const,
      },
    ],
    [metrics],
  );

  function selectTab(next: BusTab) {
    setTab(next);
    setPage(1);
    setActionError(null);
  }

  function applyFilters() {
    setApplied({ ...draft });
    setPage(1);
  }

  function clearFilters() {
    const empty: Filters = { name: "", busNumber: "", status: "" };
    setDraft(empty);
    setApplied(empty);
    setPage(1);
  }

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setEditorOpen(true);
  }

  function openEdit(route: AdminBusRouteListItem) {
    setEditing(route);
    setForm({
      name: route.name,
      fromLocationId: route.fromLocation.id,
      toLocationId: route.toLocation.id,
      busNumber: route.busNumber,
      status: route.status,
    });
    setFormError(null);
    setEditorOpen(true);
  }

  function closeEditor() {
    if (formSaving) return;
    setEditorOpen(false);
    setEditing(null);
    setFormError(null);
  }

  async function saveRoute() {
    setFormSaving(true);
    setFormError(null);
    try {
      if (!form.name.trim() || !form.busNumber.trim()) {
        throw new Error("Route name and bus number are required.");
      }
      if (!form.fromLocationId || !form.toLocationId) {
        throw new Error("Select both From and To locations.");
      }
      if (form.fromLocationId === form.toLocationId) {
        throw new Error("Origin and destination must be different.");
      }
      const body = {
        name: form.name.trim(),
        fromLocationId: form.fromLocationId,
        toLocationId: form.toLocationId,
        busNumber: form.busNumber.trim(),
        status: form.status,
      };
      if (editing) {
        await updateAdminBusRoute(editing.id, body);
      } else {
        await createAdminBusRoute(body);
      }
      setEditorOpen(false);
      setEditing(null);
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Unable to save route.",
      );
    } finally {
      setFormSaving(false);
    }
  }

  async function runRouteAction(
    route: AdminBusRouteListItem,
    action: "activate" | "deactivate" | "delete",
  ) {
    setActionBusyId(route.id);
    setActionError(null);
    try {
      if (action === "delete") {
        const ok = window.confirm(
          `Delete route “${route.name}”? This is only allowed when the route has no trips.`,
        );
        if (!ok) return;
        await deleteAdminBusRoute(route.id);
      } else if (action === "activate") {
        await activateAdminBusRoute(route.id);
      } else {
        await deactivateAdminBusRoute(route.id);
      }
      setRefreshKey((key) => key + 1);
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Unable to update this bus route.",
      );
    } finally {
      setActionBusyId(null);
    }
  }

  const listTotal =
    routes?.total ?? trips?.total ?? orders?.total ?? null;
  const listPage = routes?.page ?? trips?.page ?? orders?.page ?? page;
  const listTotalPages =
    routes?.totalPages ?? trips?.totalPages ?? orders?.totalPages ?? 0;

  const statusOptions = isRouteTab(tab)
    ? [
        { value: "", label: "All statuses" },
        { value: "active", label: "Active" },
        { value: "inactive", label: "Inactive" },
      ]
    : tab === "passenger-orders"
      ? [
          { value: "", label: "All statuses" },
          ...ORDER_STATUSES.map((status) => ({
            value: status,
            label: sentenceCase(status),
          })),
        ]
      : [{ value: "", label: "Set by tab" }];

  const statusDisabled = isTripTab(tab) || tab === "active";

  return (
    <section className="ad-bus-routes" aria-labelledby="ad-bus-routes-title">
      <header className="ad-orders__head">
        <div>
          <h2 id="ad-bus-routes-title">Bus / Route Management</h2>
        </div>
        <div className="ad-actions">
          <button
            type="button"
            className="ad-btn ad-btn--primary"
            onClick={openCreate}
          >
            Add New Route
          </button>
        </div>
      </header>

      {kpiError ? (
        <div className="ad-error">
          <strong>Metrics unavailable</strong>
          <p>{kpiError}</p>
        </div>
      ) : null}

      <div className="ad-orders__kpi-row" aria-label="Bus route metrics">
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
        aria-label="Bus route category"
      >
        {TABS.map((chip) => {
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
            </button>
          );
        })}
      </div>

      <div className="ad-card ad-orders__toolbar">
        <div className="ad-orders__filters-row">
          <label className="ad-orders__filter-field ad-orders__filter-field--search">
            <span>
              {tab === "passenger-orders" ? "Journey / Route" : "Route Name"}
            </span>
            <input
              type="search"
              value={draft.name}
              placeholder={
                tab === "passenger-orders"
                  ? "Search journey from/to"
                  : "Search route name"
              }
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, name: event.target.value }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
          </label>

          <label className="ad-orders__filter-field">
            <span>Bus Number</span>
            <input
              type="search"
              value={draft.busNumber}
              placeholder="e.g. KA 01 AB 1234"
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  busNumber: event.target.value,
                }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
          </label>

          <label className="ad-orders__filter-field">
            <span>Status</span>
            <select
              value={statusDisabled ? "" : draft.status}
              disabled={statusDisabled}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, status: event.target.value }))
              }
            >
              {statusOptions.map((option) => (
                <option key={option.value || "all"} value={option.value}>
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

      {actionError ? (
        <div className="ad-error">
          <strong>Action failed</strong>
          <p>{actionError}</p>
        </div>
      ) : null}

      <div className="ad-card ad-orders__table-card">
        {listLoading ? (
          <div className="ad-empty">
            <p>Loading…</p>
          </div>
        ) : null}

        {!listLoading && listError ? (
          <div className="ad-error">
            <strong>Unable to load list</strong>
            <p>{listError}</p>
          </div>
        ) : null}

        {!listLoading &&
        !listError &&
        ((isRouteTab(tab) && routes && routes.items.length === 0) ||
          (isTripTab(tab) && trips && trips.items.length === 0) ||
          (tab === "passenger-orders" &&
            orders &&
            orders.items.length === 0)) ? (
          <div className="ad-empty">
            <strong>No records found</strong>
            <p>
              {isRouteTab(tab)
                ? "No bus routes match the current filters. Add a route to get started — nothing is seeded automatically."
                : isTripTab(tab)
                  ? `No ${tab} trips yet. Trips are separate from routes and appear here once created.`
                  : "No passenger orders match the current filters."}
            </p>
          </div>
        ) : null}

        {!listLoading && !listError && isRouteTab(tab) && routes && routes.items.length > 0 ? (
          <RoutesTable
            items={routes.items}
            busyId={actionBusyId}
            onEdit={openEdit}
            onActivate={(route) => void runRouteAction(route, "activate")}
            onDeactivate={(route) => void runRouteAction(route, "deactivate")}
            onDelete={(route) => void runRouteAction(route, "delete")}
          />
        ) : null}

        {!listLoading &&
        !listError &&
        isTripTab(tab) &&
        trips &&
        trips.items.length > 0 ? (
          <TripsTable items={trips.items} />
        ) : null}

        {!listLoading &&
        !listError &&
        tab === "passenger-orders" &&
        orders &&
        orders.items.length > 0 ? (
          <OrdersTable items={orders.items} />
        ) : null}

        {!listLoading && !listError && listTotal !== null && listTotal > 0 ? (
          <div className="ad-orders__pager">
            <span>
              Page {listPage} of {Math.max(listTotalPages, 1)} ·{" "}
              {listTotal.toLocaleString("en-IN")} record
              {listTotal === 1 ? "" : "s"}
            </span>
            <div className="ad-orders__pager-actions">
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={listPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={listPage >= listTotalPages}
                onClick={() => setPage((p) => p + 1)}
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
          aria-labelledby="ad-bus-route-editor-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close route editor"
            onClick={closeEditor}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-bus-route-editor-title">
                  {editing ? "Edit Route" : "Add New Route"}
                </h3>
                <p>One origin and one destination. No intermediate stops.</p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={closeEditor}
                disabled={formSaving}
              >
                Close
              </button>
            </header>

            {locationsError ? (
              <div className="ad-error">
                <strong>Locations unavailable</strong>
                <p>{locationsError}</p>
              </div>
            ) : null}

            {formError ? (
              <div className="ad-error">
                <strong>Could not save</strong>
                <p>{formError}</p>
              </div>
            ) : null}

            <form
              className="ad-bus-routes__form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveRoute();
              }}
            >
              <label>
                <span>Route Name</span>
                <input
                  value={form.name}
                  placeholder="e.g. Bangalore → Mysore"
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                  required
                />
              </label>

              <label>
                <span>From Location</span>
                <select
                  value={form.fromLocationId}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      fromLocationId: event.target.value,
                    }))
                  }
                  required
                >
                  <option value="">Select from locality</option>
                  {fromLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {locationLabel(loc)}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>To Location</span>
                <select
                  value={form.toLocationId}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      toLocationId: event.target.value,
                    }))
                  }
                  required
                >
                  <option value="">Select destination</option>
                  {toLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {locationLabel(loc)}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>Bus Number</span>
                <input
                  value={form.busNumber}
                  placeholder="KA 01 AB 1234"
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      busNumber: event.target.value,
                    }))
                  }
                  required
                />
              </label>

              <label>
                <span>Route Status</span>
                <select
                  value={form.status}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      status: event.target.value as AdminBusRouteStatus,
                    }))
                  }
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>

              <div className="ad-actions">
                <button
                  type="submit"
                  className="ad-btn ad-btn--primary"
                  disabled={formSaving}
                >
                  {formSaving
                    ? "Saving…"
                    : editing
                      ? "Save changes"
                      : "Create route"}
                </button>
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  onClick={closeEditor}
                  disabled={formSaving}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function RoutesTable({
  items,
  busyId,
  onEdit,
  onActivate,
  onDeactivate,
  onDelete,
}: {
  items: AdminBusRouteListItem[];
  busyId: string | null;
  onEdit: (route: AdminBusRouteListItem) => void;
  onActivate: (route: AdminBusRouteListItem) => void;
  onDeactivate: (route: AdminBusRouteListItem) => void;
  onDelete: (route: AdminBusRouteListItem) => void;
}) {
  return (
    <div className="ad-table-wrap ad-orders__table-wrap">
      <table className="ad-table">
        <thead>
          <tr>
            <th>Route name</th>
            <th>From</th>
            <th>To</th>
            <th>Bus number</th>
            <th>Status</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {items.map((route) => {
            const busy = busyId === route.id;
            return (
              <tr key={route.id}>
                <td>{display(route.name)}</td>
                <td>{display(route.fromLocation.name)}</td>
                <td>{display(route.toLocation.name)}</td>
                <td>{display(route.busNumber)}</td>
                <td>{sentenceCase(route.status)}</td>
                <td>{formatDateTime(route.createdAt)}</td>
                <td>
                  <div className="ad-bus-routes__row-actions">
                    <button
                      type="button"
                      className="ad-btn ad-btn--ghost ad-orders__view"
                      disabled={busy}
                      onClick={() => onEdit(route)}
                    >
                      Edit
                    </button>
                    {route.status === "inactive" ? (
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost ad-orders__view"
                        disabled={busy}
                        onClick={() => onActivate(route)}
                      >
                        Activate
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost ad-orders__view"
                        disabled={busy}
                        onClick={() => onDeactivate(route)}
                      >
                        Deactivate
                      </button>
                    )}
                    <button
                      type="button"
                      className="ad-btn ad-btn--ghost ad-orders__view"
                      disabled={busy}
                      onClick={() => onDelete(route)}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function TripsTable({ items }: { items: AdminTripListItem[] }) {
  return (
    <div className="ad-table-wrap ad-orders__table-wrap">
      <table className="ad-table">
        <thead>
          <tr>
            <th>Service date</th>
            <th>Route</th>
            <th>Bus number</th>
            <th>Status</th>
            <th>Notes</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {items.map((trip) => (
            <tr key={trip.id}>
              <td>{formatDate(trip.serviceDate)}</td>
              <td>{display(trip.route?.name)}</td>
              <td>{display(trip.route?.busNumber)}</td>
              <td>{sentenceCase(trip.status)}</td>
              <td>{display(trip.notes)}</td>
              <td>{formatDateTime(trip.updatedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OrdersTable({ items }: { items: AdminOrderListItem[] }) {
  return (
    <div className="ad-table-wrap ad-orders__table-wrap">
      <table className="ad-table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Passenger</th>
            <th>From → To</th>
            <th>Bus</th>
            <th>Pickup</th>
            <th>Status</th>
            <th>Total</th>
            <th>Placed</th>
          </tr>
        </thead>
        <tbody>
          {items.map((order) => {
            const journey =
              order.journeyFrom || order.journeyTo
                ? `${display(order.journeyFrom)} → ${display(order.journeyTo)}`
                : "—";
            return (
              <tr key={order.id}>
                <td>{display(order.orderNumber)}</td>
                <td>
                  {display(
                    order.customer?.fullName?.trim() || order.collectorName,
                  )}
                </td>
                <td>{journey}</td>
                <td>{display(order.busNumber)}</td>
                <td>{display(order.pickupStopName)}</td>
                <td>{sentenceCase(order.status)}</td>
                <td>{money(order.total, order.currency)}</td>
                <td>{formatDateTime(order.createdAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
