import { useEffect, useMemo, useState } from "react";
import {
  ApiError,
  deleteAdminFoodItem,
  getAdminFoodItem,
  getAdminFoodMenuMetrics,
  listAdminFoodCategories,
  listAdminFoodItems,
  listAdminKitchens,
  markAdminFoodOutOfStock,
  restoreAdminFoodAvailability,
  updateAdminFoodItem,
  type AdminFoodCategory,
  type AdminFoodCategoryCode,
  type AdminFoodItemDetail,
  type AdminFoodItemListItem,
  type AdminFoodItemListResponse,
  type AdminFoodMenuMetrics,
  type AdminFoodMenuSortField,
  type AdminFoodMenuSortOrder,
  type AdminFoodSpiceLevel,
  type AdminKitchenListItem,
} from "../lib/api";
import { getKitchenMeals } from "../kitchenMenus";
import { ADMIN_FOOD_SEARCH_EVENT } from "./AdminLayout";

type FoodTab = "all" | AdminFoodCategoryCode;

type AvailabilityFilter = "" | "available" | "out_of_stock";

type Filters = {
  q: string;
  kitchenId: string;
  availability: AvailabilityFilter;
};

type EditForm = {
  name: string;
  description: string;
  price: string;
  categoryId: string;
  spiceLevel: "" | AdminFoodSpiceLevel;
};

const PAGE_SIZE = 20;

const TABS: Array<{ id: FoodTab; label: string }> = [
  { id: "all", label: "All Items" },
  { id: "breakfast", label: "Breakfast" },
  { id: "meals", label: "Meals" },
  { id: "snacks", label: "Snacks" },
];

const EMPTY_FILTERS: Filters = {
  q: "",
  kitchenId: "",
  availability: "",
};

function formatCount(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return value.toLocaleString("en-IN");
}

function display(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
}

function money(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

function KpiIcon({
  kind,
}: {
  kind: "total" | "available" | "oos" | "pending";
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
        <path d="M4 4h16v4H4zM4 10h16v10H4z" />
        <path d="M8 14h8" />
      </svg>
    );
  }
  if (kind === "available") {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8" />
        <path d="m9 12 2 2 4-4" />
      </svg>
    );
  }
  if (kind === "oos") {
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
      <path d="M12 8v4l2.5 1.5" />
    </svg>
  );
}

function toEditForm(item: AdminFoodItemDetail | AdminFoodItemListItem): EditForm {
  return {
    name: item.name,
    description: item.description ?? "",
    price: String(item.price),
    categoryId: item.category?.id ?? "",
    spiceLevel:
      item.spiceLevel === "Mild" ||
      item.spiceLevel === "Medium" ||
      item.spiceLevel === "Hot"
        ? item.spiceLevel
        : "",
  };
}

/**
 * Admin list reads dish_images from the API (usually empty today).
 * Catalogue kitchens already have real photos on static meals / Storage URL maps —
 * fall back to those so the table is not all placeholders.
 */
function resolveFoodImage(
  item: Pick<AdminFoodItemListItem, "imageUrl" | "kitchenId" | "code">,
): string | null {
  if (item.imageUrl?.trim()) return item.imageUrl.trim();
  if (!item.code) return null;
  const meal = getKitchenMeals(item.kitchenId).find((row) => row.id === item.code);
  const photo = meal?.photo?.trim();
  return photo || null;
}

export function AdminFoodMenuPage({
  initialTab = "all",
}: {
  initialTab?: FoodTab;
}) {
  const [tab, setTab] = useState<FoodTab>(initialTab);
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<AdminFoodMenuSortField>("created_at");
  const [order, setOrder] = useState<AdminFoodMenuSortOrder>("desc");

  const [metrics, setMetrics] = useState<AdminFoodMenuMetrics | null>(null);
  const [metricsError, setMetricsError] = useState<string | null>(null);

  const [categories, setCategories] = useState<AdminFoodCategory[]>([]);
  const [kitchens, setKitchens] = useState<AdminKitchenListItem[]>([]);

  const [list, setList] = useState<AdminFoodItemListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [detail, setDetail] = useState<AdminFoodItemDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const [m, cats, kitchenPage] = await Promise.all([
          getAdminFoodMenuMetrics(controller.signal),
          listAdminFoodCategories(controller.signal),
          listAdminKitchens(
            { page: 1, pageSize: 100, sort: "name", order: "asc" },
            controller.signal,
          ),
        ]);
        if (controller.signal.aborted) return;
        setMetrics(m);
        setMetricsError(null);
        setCategories(cats);
        setKitchens(kitchenPage.items);
      } catch (err) {
        if (controller.signal.aborted) return;
        setMetrics(null);
        setMetricsError(
          err instanceof ApiError
            ? err.message
            : "Unable to load food menu metrics.",
        );
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    function onHeaderSearch(event: Event) {
      const q =
        typeof (event as CustomEvent<{ q?: string }>).detail?.q === "string"
          ? (event as CustomEvent<{ q: string }>).detail.q
          : "";
      setDraft((prev) => ({ ...prev, q }));
      setApplied((prev) => ({ ...prev, q }));
      setPage(1);
    }
    window.addEventListener(ADMIN_FOOD_SEARCH_EVENT, onHeaderSearch);
    return () =>
      window.removeEventListener(ADMIN_FOOD_SEARCH_EVENT, onHeaderSearch);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      setListLoading(true);
      setListError(null);
      try {
        const available =
          applied.availability === "available"
            ? true
            : applied.availability === "out_of_stock"
              ? false
              : undefined;
        const data = await listAdminFoodItems(
          {
            q: applied.q.trim() || undefined,
            kitchenId: applied.kitchenId || undefined,
            categoryCode: tab === "all" ? undefined : tab,
            available,
            page,
            pageSize: PAGE_SIZE,
            sort,
            order,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) setList(data);
      } catch (err) {
        if (controller.signal.aborted) return;
        setList(null);
        setListError(
          err instanceof ApiError
            ? err.message
            : "Unable to load food items.",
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
        label: "Total Food Items",
        value: formatCount(metrics?.totalFoodItems),
        icon: "total" as const,
      },
      {
        id: "available",
        label: "Available Items",
        value: formatCount(metrics?.availableItems),
        icon: "available" as const,
      },
      {
        id: "oos",
        label: "Out of Stock",
        value: formatCount(metrics?.outOfStock),
        icon: "oos" as const,
      },
      {
        id: "pending",
        label: "Pending Approval",
        value: "—",
        icon: "pending" as const,
      },
    ],
    [metrics],
  );

  function selectTab(next: FoodTab) {
    setTab(next);
    setPage(1);
  }

  function applyFilters() {
    setApplied({ ...draft });
    setPage(1);
  }

  function clearFilters() {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPage(1);
  }

  function toggleSort(field: AdminFoodMenuSortField) {
    if (sort === field) {
      setOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSort(field);
      setOrder(field === "name" ? "asc" : "desc");
    }
    setPage(1);
  }

  async function openDetails(row: AdminFoodItemListItem) {
    setDetailLoading(true);
    setDetailError(null);
    setActionError(null);
    setEditing(false);
    setEditForm(null);
    setDetail(null);
    try {
      const data = await getAdminFoodItem(row.id);
      setDetail(data);
      setEditForm(toEditForm(data));
    } catch (err) {
      setDetailError(
        err instanceof ApiError
          ? err.message
          : "Unable to load food item details.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  function closeDrawer() {
    setDetail(null);
    setDetailError(null);
    setActionError(null);
    setEditing(false);
    setEditForm(null);
  }

  async function refreshMetricsAndList() {
    const [m, data] = await Promise.all([
      getAdminFoodMenuMetrics(),
      listAdminFoodItems({
        q: applied.q.trim() || undefined,
        kitchenId: applied.kitchenId || undefined,
        categoryCode: tab === "all" ? undefined : tab,
        available:
          applied.availability === "available"
            ? true
            : applied.availability === "out_of_stock"
              ? false
              : undefined,
        page,
        pageSize: PAGE_SIZE,
        sort,
        order,
      }),
    ]);
    setMetrics(m);
    setList(data);
  }

  async function saveEdit() {
    if (!detail || !editForm) return;
    const price = Number(editForm.price);
    if (!editForm.name.trim()) {
      setActionError("Name is required.");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setActionError("Price must be a non-negative number.");
      return;
    }
    if (!editForm.categoryId) {
      setActionError("Category is required.");
      return;
    }
    setActionBusy(true);
    setActionError(null);
    try {
      const updated = await updateAdminFoodItem(detail.id, {
        name: editForm.name.trim(),
        description: editForm.description.trim() || null,
        price,
        categoryId: editForm.categoryId,
        spiceLevel: editForm.spiceLevel || null,
      });
      setDetail(updated);
      setEditForm(toEditForm(updated));
      setEditing(false);
      await refreshMetricsAndList();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Unable to save food item.",
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function runAvailability(nextAvailable: boolean) {
    if (!detail) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const updated = nextAvailable
        ? await restoreAdminFoodAvailability(detail.id)
        : await markAdminFoodOutOfStock(detail.id);
      setDetail(updated);
      setEditForm(toEditForm(updated));
      await refreshMetricsAndList();
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : "Unable to update availability.",
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function runDelete() {
    if (!detail) return;
    const ok = window.confirm(
      `Delete “${detail.name}”? This permanently removes the food item. Order history keeps a name snapshot where applicable.`,
    );
    if (!ok) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await deleteAdminFoodItem(detail.id);
      closeDrawer();
      await refreshMetricsAndList();
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : "Unable to delete food item.",
      );
    } finally {
      setActionBusy(false);
    }
  }

  const totalPages = list?.totalPages ?? 0;
  const detailImage = detail ? resolveFoodImage(detail) : null;

  return (
    <section className="ad-food-menu" aria-labelledby="ad-food-menu-title">
      <header className="ad-orders__head">
        <div>
          <h2 id="ad-food-menu-title">Food / Menu</h2>
          <p>Manage catalogue dishes across home kitchens</p>
        </div>
      </header>

      {metricsError ? (
        <div className="ad-error">
          <strong>Metrics unavailable</strong>
          <p>{metricsError}</p>
        </div>
      ) : null}

      <div className="ad-orders__kpi-row" aria-label="Food menu metrics">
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

      <div className="ad-orders__tabs" role="tablist" aria-label="Food categories">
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
            {item.id !== "all" && list && tab === item.id ? (
              <span className="ad-orders__chip-count">
                · {formatCount(list.total)}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      <div className="ad-card ad-orders__toolbar">
        <div className="ad-orders__filters-row">
          <label className="ad-orders__filter-field ad-orders__filter-field--search">
            <span>Food Name / Chef Name</span>
            <input
              type="search"
              value={draft.q}
              placeholder="Search food or chef"
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, q: event.target.value }))
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") applyFilters();
              }}
            />
          </label>

          <label className="ad-orders__filter-field">
            <span>Home Chef</span>
            <select
              value={draft.kitchenId}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  kitchenId: event.target.value,
                }))
              }
            >
              <option value="">All kitchens</option>
              {kitchens.map((kitchen) => (
                <option key={kitchen.id} value={kitchen.id}>
                  {kitchen.chefName} · {kitchen.kitchenName}
                </option>
              ))}
            </select>
          </label>

          <label className="ad-orders__filter-field">
            <span>Availability</span>
            <select
              value={draft.availability}
              onChange={(event) =>
                setDraft((prev) => ({
                  ...prev,
                  availability: event.target.value as AvailabilityFilter,
                }))
              }
            >
              <option value="">All</option>
              <option value="available">Available</option>
              <option value="out_of_stock">Out of Stock</option>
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

      <div className="ad-card ad-orders__table-card">
        {listLoading ? (
          <div className="ad-empty">
            <p>Loading food items…</p>
          </div>
        ) : null}

        {!listLoading && listError ? (
          <div className="ad-error">
            <strong>Food items unavailable</strong>
            <p>{listError}</p>
          </div>
        ) : null}

        {!listLoading && !listError && list && list.items.length === 0 ? (
          <div className="ad-empty">
            <strong>No food items found</strong>
            <p>No dishes match the current tab and filters.</p>
          </div>
        ) : null}

        {!listLoading && !listError && list && list.items.length > 0 ? (
          <>
            <div className="ad-table-wrap ad-orders__table-wrap">
              <table className="ad-table">
                <thead>
                  <tr>
                    <th>Food</th>
                    <th>Home Chef</th>
                    <th>Category</th>
                    <th>
                      <button
                        type="button"
                        className="ad-table__sort"
                        onClick={() => toggleSort("price")}
                      >
                        Price
                        {sort === "price" ? (order === "asc" ? " ↑" : " ↓") : ""}
                      </button>
                    </th>
                    <th>Availability</th>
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
                  {list.items.map((row) => {
                    const imageSrc = resolveFoodImage(row);
                    return (
                    <tr key={row.id}>
                      <td>
                        <div className="ad-food-menu__food-cell">
                          {imageSrc ? (
                            <img
                              src={imageSrc}
                              alt=""
                              className="ad-food-menu__thumb"
                            />
                          ) : (
                            <span
                              className="ad-food-menu__thumb is-placeholder"
                              aria-hidden="true"
                            />
                          )}
                          <div>
                            <strong>{row.name}</strong>
                            {row.code ? (
                              <span className="ad-food-menu__code">
                                {row.code}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div>
                          <strong>{row.chefName}</strong>
                          <span className="ad-food-menu__sub">
                            {row.kitchenName}
                          </span>
                        </div>
                      </td>
                      <td>{display(row.category?.name)}</td>
                      <td>{money(row.price)}</td>
                      <td>
                        <span
                          className={`ad-badge${row.isAvailable ? " is-success" : " is-warning"}`}
                        >
                          {row.isAvailable ? "Available" : "Out of Stock"}
                        </span>
                      </td>
                      <td>{formatDate(row.createdAt)}</td>
                      <td>
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost ad-btn--small"
                          onClick={() => void openDetails(row)}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="ad-orders__pager">
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <span>
                Page {page}
                {totalPages ? ` of ${totalPages}` : ""} ·{" "}
                {formatCount(list.total)} items
              </span>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                disabled={totalPages === 0 || page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          </>
        ) : null}
      </div>

      {detailLoading || detail || detailError ? (
        <div className="ad-orders-drawer" role="dialog" aria-modal="true">
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close food item details"
            onClick={closeDrawer}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3>Food item</h3>
                <p>
                  {detail
                    ? detail.name
                    : detailLoading
                      ? "Loading…"
                      : "Details"}
                </p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={closeDrawer}
              >
                Close
              </button>
            </header>

            {detailLoading ? (
              <div className="ad-empty">
                <p>Loading details…</p>
              </div>
            ) : null}

            {detailError ? (
              <div className="ad-error">
                <strong>Unable to load</strong>
                <p>{detailError}</p>
              </div>
            ) : null}

            {detail && editForm ? (
              <div className="ad-orders-drawer__body">
                {actionError ? (
                  <div className="ad-error">
                    <p>{actionError}</p>
                  </div>
                ) : null}

                <div className="ad-food-menu__detail-media">
                  {detailImage ? (
                    <img src={detailImage} alt="" />
                  ) : (
                    <span className="ad-food-menu__thumb is-placeholder is-large" />
                  )}
                </div>

                {editing ? (
                  <div className="ad-food-menu__edit-form">
                    <label>
                      <span>Name</span>
                      <input
                        value={editForm.name}
                        onChange={(e) =>
                          setEditForm((prev) =>
                            prev ? { ...prev, name: e.target.value } : prev,
                          )
                        }
                      />
                    </label>
                    <label>
                      <span>Description</span>
                      <textarea
                        rows={3}
                        value={editForm.description}
                        onChange={(e) =>
                          setEditForm((prev) =>
                            prev
                              ? { ...prev, description: e.target.value }
                              : prev,
                          )
                        }
                      />
                    </label>
                    <label>
                      <span>Price (₹)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={editForm.price}
                        onChange={(e) =>
                          setEditForm((prev) =>
                            prev ? { ...prev, price: e.target.value } : prev,
                          )
                        }
                      />
                    </label>
                    <label>
                      <span>Category</span>
                      <select
                        value={editForm.categoryId}
                        onChange={(e) =>
                          setEditForm((prev) =>
                            prev
                              ? { ...prev, categoryId: e.target.value }
                              : prev,
                          )
                        }
                      >
                        <option value="">Select category</option>
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>Spice level</span>
                      <select
                        value={editForm.spiceLevel}
                        onChange={(e) =>
                          setEditForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  spiceLevel: e.target
                                    .value as EditForm["spiceLevel"],
                                }
                              : prev,
                          )
                        }
                      >
                        <option value="">Not set</option>
                        <option value="Mild">Mild</option>
                        <option value="Medium">Medium</option>
                        <option value="Hot">Hot</option>
                      </select>
                    </label>
                  </div>
                ) : (
                  <dl className="ad-orders-dl">
                    <div>
                      <dt>Name</dt>
                      <dd>{detail.name}</dd>
                    </div>
                    <div>
                      <dt>Code</dt>
                      <dd>{display(detail.code)}</dd>
                    </div>
                    <div>
                      <dt>Description</dt>
                      <dd>{display(detail.description)}</dd>
                    </div>
                    <div>
                      <dt>Home chef</dt>
                      <dd>
                        {detail.chefName} · {detail.kitchenName}
                      </dd>
                    </div>
                    <div>
                      <dt>Category</dt>
                      <dd>{display(detail.category?.name)}</dd>
                    </div>
                    <div>
                      <dt>Price</dt>
                      <dd>{money(detail.price)}</dd>
                    </div>
                    <div>
                      <dt>Spice level</dt>
                      <dd>{display(detail.spiceLevel)}</dd>
                    </div>
                    <div>
                      <dt>Availability</dt>
                      <dd>
                        {detail.isAvailable ? "Available" : "Out of Stock"}
                      </dd>
                    </div>
                    <div>
                      <dt>Allergens</dt>
                      <dd>
                        {detail.allergens.length
                          ? detail.allergens.join(", ")
                          : "—"}
                      </dd>
                    </div>
                    <div>
                      <dt>Ingredients</dt>
                      <dd>
                        {detail.ingredients.length
                          ? detail.ingredients.join(", ")
                          : "—"}
                      </dd>
                    </div>
                    <div>
                      <dt>Tags</dt>
                      <dd>
                        {detail.tags.length ? detail.tags.join(", ") : "—"}
                      </dd>
                    </div>
                    <div>
                      <dt>Created</dt>
                      <dd>{formatDate(detail.createdAt)}</dd>
                    </div>
                    <div>
                      <dt>Updated</dt>
                      <dd>{formatDate(detail.updatedAt)}</dd>
                    </div>
                  </dl>
                )}

                <div className="ad-food-menu__actions">
                  {editing ? (
                    <>
                      <button
                        type="button"
                        className="ad-btn ad-btn--primary"
                        disabled={actionBusy}
                        onClick={() => void saveEdit()}
                      >
                        Save changes
                      </button>
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={actionBusy}
                        onClick={() => {
                          setEditing(false);
                          setEditForm(toEditForm(detail));
                          setActionError(null);
                        }}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ad-btn ad-btn--primary"
                        disabled={actionBusy}
                        onClick={() => setEditing(true)}
                      >
                        Edit Food Details
                      </button>
                      {detail.isAvailable ? (
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost"
                          disabled={actionBusy}
                          onClick={() => void runAvailability(false)}
                        >
                          Mark as Out of Stock
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="ad-btn ad-btn--ghost"
                          disabled={actionBusy}
                          onClick={() => void runAvailability(true)}
                        >
                          Restore Availability
                        </button>
                      )}
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={actionBusy}
                        onClick={() => void runDelete()}
                      >
                        Delete Item
                      </button>
                    </>
                  )}
                </div>

              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
