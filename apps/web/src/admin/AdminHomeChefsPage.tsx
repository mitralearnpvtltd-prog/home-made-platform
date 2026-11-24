import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  ApiError,
  createAdminKitchen,
  getAdminDashboard,
  listAdminCookApplications,
  listAdminKitchens,
  uploadAdminKitchenPhoto,
  type AdminCookApplicationListItem,
  type AdminCookOfferType,
  type AdminDashboard,
  type AdminKitchenListItem,
  type AdminKitchenListResponse,
  type AdminKitchenSortField,
  type AdminKitchenSortOrder,
} from "../lib/api";
import { AdminApplicationsPanel } from "./AdminApplicationsPanel";
import {
  canSubmitHomeChefCreate,
  isAcceptedKitchenPhotoFile,
  KITCHEN_PHOTO_ACCEPT,
} from "./kitchenPhotoUpload";

type CreateChefForm = {
  kitchenName: string;
  chefName: string;
  tagline: string;
  blurb: string;
  offerLabel: string;
  offerType: "" | AdminCookOfferType;
  fromPrice: string;
  photoUrl: string;
  isVegetarian: "" | "true" | "false";
};

const EMPTY_CREATE: CreateChefForm = {
  kitchenName: "",
  chefName: "",
  tagline: "",
  blurb: "",
  offerLabel: "",
  offerType: "",
  fromPrice: "",
  photoUrl: "",
  isVegetarian: "",
};

type ChefsTab = "all" | "applications" | "verification";

type VerificationFilter = "" | "verified" | "unverified";

type Filters = {
  q: string;
  verification: VerificationFilter;
};

const PAGE_SIZE = 20;

const TABS: Array<{ id: ChefsTab; label: string }> = [
  { id: "all", label: "All Chefs" },
  { id: "applications", label: "Cook Applications" },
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

function money(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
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
        <path d="M4 20v-1a4 4 0 0 1 4-4h2" />
        <circle cx="9" cy="8" r="3" />
        <path d="M16 20v-1a3 3 0 0 1 3-3h0" />
        <circle cx="17" cy="9" r="2.5" />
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

function vegLabel(value: boolean | null) {
  if (value === true) return "Vegetarian";
  if (value === false) return "Non-vegetarian";
  return "—";
}

export function AdminHomeChefsPage({
  initialTab = "all",
}: {
  initialTab?: ChefsTab;
}) {
  const [tab, setTab] = useState<ChefsTab>(initialTab);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateChefForm>(EMPTY_CREATE);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createNotice, setCreateNotice] = useState<string | null>(null);
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const [photoUploadBusy, setPhotoUploadBusy] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const photoFileInputRef = useRef<HTMLInputElement | null>(null);
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  const [draft, setDraft] = useState<Filters>({ q: "", verification: "" });
  const [applied, setApplied] = useState<Filters>({ q: "", verification: "" });
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<AdminKitchenSortField>("created_at");
  const [order, setOrder] = useState<AdminKitchenSortOrder>("desc");

  const [list, setList] = useState<AdminKitchenListResponse | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [unverifiedTotal, setUnverifiedTotal] = useState<number | null>(null);
  const [applicationRows, setApplicationRows] = useState<
    AdminCookApplicationListItem[] | null
  >(null);

  const [detail, setDetail] = useState<AdminKitchenListItem | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const data = await getAdminDashboard(controller.signal);
        if (!controller.signal.aborted) {
          setDashboard(data);
          setDashboardError(null);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setDashboardError(
          err instanceof ApiError
            ? err.message
            : "Unable to load chef metrics.",
        );
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const [unverified, apps] = await Promise.all([
          listAdminKitchens(
            { verified: false, page: 1, pageSize: 1 },
            controller.signal,
          ),
          listAdminCookApplications(undefined, controller.signal),
        ]);
        if (!controller.signal.aborted) {
          setUnverifiedTotal(unverified.total);
          setApplicationRows(apps);
        }
      } catch {
        if (!controller.signal.aborted) {
          setUnverifiedTotal(null);
          setApplicationRows(null);
        }
      }
    })();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (tab === "applications") return;

    const controller = new AbortController();
    void (async () => {
      setListLoading(true);
      setListError(null);
      try {
        const verifiedParam =
          tab === "verification"
            ? false
            : applied.verification === "verified"
              ? true
              : applied.verification === "unverified"
                ? false
                : undefined;
        const data = await listAdminKitchens(
          {
            q: tab === "all" ? applied.q : undefined,
            verified: verifiedParam,
            page,
            pageSize: PAGE_SIZE,
            sort,
            order,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setList(data);
          if (tab === "verification") {
            setUnverifiedTotal(data.total);
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setList(null);
        setListError(
          err instanceof ApiError
            ? err.message
            : "Unable to load registered chefs.",
        );
      } finally {
        if (!controller.signal.aborted) setListLoading(false);
      }
    })();
    return () => controller.abort();
  }, [tab, applied, page, sort, order, listRefreshKey]);

  function clearCreatePhoto() {
    setCreateForm((prev) => ({ ...prev, photoUrl: "" }));
    setPhotoPreviewUrl(null);
    setPhotoUploadError(null);
    if (photoFileInputRef.current) {
      photoFileInputRef.current.value = "";
    }
  }

  async function handlePhotoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    const validationError = isAcceptedKitchenPhotoFile(file);
    if (validationError) {
      setPhotoUploadError(validationError);
      event.target.value = "";
      return;
    }

    setPhotoUploadBusy(true);
    setPhotoUploadError(null);
    setCreateError(null);
    try {
      const uploaded = await uploadAdminKitchenPhoto(file);
      setCreateForm((prev) => ({ ...prev, photoUrl: uploaded.photoUrl }));
      setPhotoPreviewUrl(uploaded.photoUrl);
    } catch (err) {
      setPhotoUploadError(
        err instanceof ApiError ? err.message : "Unable to upload photo.",
      );
    } finally {
      setPhotoUploadBusy(false);
      event.target.value = "";
    }
  }

  async function submitCreate() {
    if (
      !canSubmitHomeChefCreate({
        uploadInProgress: photoUploadBusy,
        createBusy,
      })
    ) {
      setCreateError("Wait for the photo upload to finish before creating.");
      return;
    }

    const kitchenName = createForm.kitchenName.trim();
    const chefName = createForm.chefName.trim();
    if (kitchenName.length < 2 || chefName.length < 2) {
      setCreateError("Kitchen name and chef name are required (min 2 characters).");
      return;
    }
    let fromPrice: number | undefined;
    if (createForm.fromPrice.trim()) {
      fromPrice = Number(createForm.fromPrice);
      if (!Number.isFinite(fromPrice) || fromPrice < 0) {
        setCreateError("From price must be a valid non-negative number.");
        return;
      }
    }

    const photoUrl = createForm.photoUrl.trim() || null;

    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await createAdminKitchen({
        kitchenName,
        chefName,
        tagline: createForm.tagline.trim() || undefined,
        blurb: createForm.blurb.trim() || undefined,
        offerLabel: createForm.offerLabel.trim() || undefined,
        offerType: createForm.offerType || undefined,
        fromPrice,
        photoUrl: photoUrl || undefined,
        isVegetarian:
          createForm.isVegetarian === ""
            ? null
            : createForm.isVegetarian === "true",
      });
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);
      setPhotoPreviewUrl(null);
      setPhotoUploadError(null);
      setCreateNotice(`${created.kitchenName} was added and will show on the website.`);
      setTab("all");
      setPage(1);
      setListRefreshKey((key) => key + 1);
      setDetail(created);
    } catch (err) {
      setCreateError(
        err instanceof ApiError ? err.message : "Unable to create home chef.",
      );
    } finally {
      setCreateBusy(false);
    }
  }

  const kpiCards = useMemo(
    () => [
      {
        id: "total",
        label: "Total Chefs",
        value: formatCount(dashboard?.metrics.listedKitchens) ?? "—",
        icon: "total" as const,
      },
      {
        id: "active",
        label: "Active",
        value: "—",
        icon: "active" as const,
      },
      {
        id: "pending",
        label: "Pending Approval",
        value: formatCount(dashboard?.metrics.pendingCookApplications) ?? "—",
        icon: "pending" as const,
      },
      {
        id: "suspended",
        label: "Suspended",
        value: "—",
        icon: "suspended" as const,
      },
    ],
    [dashboard],
  );

  function tabCount(id: ChefsTab): number | null {
    if (id === "all") return dashboard?.metrics.listedKitchens ?? null;
    if (id === "applications") return applicationRows?.length ?? null;
    return unverifiedTotal;
  }

  function selectTab(next: ChefsTab) {
    setTab(next);
    setPage(1);
    setDetail(null);
  }

  function applyFilters() {
    setApplied({ ...draft });
    setPage(1);
  }

  function clearFilters() {
    const empty: Filters = { q: "", verification: "" };
    setDraft(empty);
    setApplied(empty);
    setPage(1);
  }

  function toggleSort(field: AdminKitchenSortField) {
    if (sort === field) {
      setOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSort(field);
      setOrder(field === "name" ? "asc" : "desc");
    }
    setPage(1);
  }

  return (
    <section className="ad-chefs" aria-labelledby="ad-chefs-title">
      <header className="ad-orders__head">
        <div>
          <h2 id="ad-chefs-title">Home Chefs</h2>
          <p>Manage registered kitchens and cook applications.</p>
        </div>
        <div className="ad-chefs__head-actions">
          {dashboardError ? <small>{dashboardError}</small> : null}
          <button
            type="button"
            className="ad-btn ad-btn--primary"
            onClick={() => {
              setCreateOpen(true);
              setCreateError(null);
              setCreateNotice(null);
              setCreateForm(EMPTY_CREATE);
              setPhotoPreviewUrl(null);
              setPhotoUploadError(null);
              setPhotoUploadBusy(false);
            }}
          >
            Add Home Chef
          </button>
        </div>
      </header>

      {createNotice ? (
        <div className="ad-card ad-chefs__notice">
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

      <div className="ad-orders__kpi-row" aria-label="Home chef metrics">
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

      <div className="ad-orders__chips" role="tablist" aria-label="Chef category">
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
        <div className="ad-card ad-chefs__apps">
          <AdminApplicationsPanel initialTab="cook" cookOnly />
        </div>
      ) : (
        <>
          {tab === "all" ? (
            <div className="ad-card ad-orders__toolbar">
              <div className="ad-orders__filters-row">
                <label className="ad-orders__filter-field ad-orders__filter-field--search">
                  <span>Chef name</span>
                  <input
                    type="search"
                    value={draft.q}
                    placeholder="Search kitchen or chef name"
                    onChange={(event) =>
                      setDraft((prev) => ({ ...prev, q: event.target.value }))
                    }
                    onKeyDown={(event) => {
                      if (event.key === "Enter") applyFilters();
                    }}
                  />
                </label>

                <label className="ad-orders__filter-field">
                  <span>Cuisine</span>
                  <select disabled title="Cuisine is not stored on registered chefs yet">
                    <option>Not available yet</option>
                  </select>
                </label>

                <label className="ad-orders__filter-field">
                  <span>Location</span>
                  <select
                    disabled
                    title="Pickup-stop location is not reliably linked for admin filtering yet"
                  >
                    <option>Not available yet</option>
                  </select>
                </label>

                <label className="ad-orders__filter-field">
                  <span>Status</span>
                  <select
                    value={draft.verification}
                    onChange={(event) =>
                      setDraft((prev) => ({
                        ...prev,
                        verification: event.target.value as VerificationFilter,
                      }))
                    }
                  >
                    <option value="">All verification</option>
                    <option value="verified">Verified</option>
                    <option value="unverified">Unverified</option>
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
              <p className="ad-chefs__filter-note">
                Cuisine and location filters stay disabled until those fields
                exist on registered chefs. Status uses verification only — Active /
                Suspended are not supported yet.
              </p>
            </div>
          ) : (
            <p className="ad-chefs__tab-note">
              Showing registered chefs with verification pending (
              <code>is_verified = false</code>). This is not the same as cook
              applications awaiting approval.
            </p>
          )}

          <div className="ad-card ad-orders__table-card">
            {listLoading ? (
              <div className="ad-empty">
                <p>Loading chefs…</p>
              </div>
            ) : null}

            {!listLoading && listError ? (
              <div className="ad-error">
                <strong>Chefs unavailable</strong>
                <p>{listError}</p>
              </div>
            ) : null}

            {!listLoading && !listError && list && list.items.length === 0 ? (
              <div className="ad-empty">
                <strong>No chefs found</strong>
                <p>
                  {tab === "verification"
                    ? "No registered chefs are awaiting verification."
                    : "No registered kitchens match the current filters."}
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
                            onClick={() => toggleSort("name")}
                          >
                            Kitchen name
                          </button>
                        </th>
                        <th>Chef name</th>
                        <th>Verification</th>
                        <th>Menu available</th>
                        <th>Vegetarian</th>
                        <th>Rating / Reviews</th>
                        <th>From price</th>
                        <th>
                          <button
                            type="button"
                            className="ad-orders__sort"
                            onClick={() => toggleSort("created_at")}
                          >
                            Created
                          </button>
                        </th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.items.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <button
                              type="button"
                              className="ad-orders__id"
                              onClick={() => setDetail(row)}
                            >
                              {display(row.kitchenName)}
                            </button>
                          </td>
                          <td>{display(row.chefName)}</td>
                          <td>
                            <span
                              className={`ad-badge ${row.isVerified ? "is-priority-low" : "is-priority-medium"}`}
                            >
                              {row.isVerified ? "Verified" : "Unverified"}
                            </span>
                          </td>
                          <td>{row.hasMenu ? "Yes" : "No"}</td>
                          <td>{vegLabel(row.isVegetarian)}</td>
                          <td>
                            {row.rating === null
                              ? "—"
                              : `${row.rating.toFixed(1)} · ${row.reviewCount.toLocaleString("en-IN")}`}
                          </td>
                          <td>{money(row.fromPrice)}</td>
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
                    {list.total.toLocaleString("en-IN")} chef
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
      )}

      {createOpen ? (
        <div
          className="ad-orders-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-chef-create-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close create home chef"
            onClick={() => !createBusy && setCreateOpen(false)}
          />
          <div className="ad-orders-drawer__panel ad-support__drawer">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-chef-create-title">Add Home Chef</h3>
                <p>
                  Creates a kitchen that appears on the public cooks listing.
                  New chefs start unverified. No login account is created.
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
                <span>Kitchen name</span>
                <input
                  value={createForm.kitchenName}
                  placeholder="e.g. Asha's Kitchen"
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      kitchenName: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                <span>Chef name</span>
                <input
                  value={createForm.chefName}
                  placeholder="e.g. Asha"
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      chefName: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                <span>Tagline (optional)</span>
                <input
                  value={createForm.tagline}
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      tagline: event.target.value,
                    }))
                  }
                />
              </label>
              <label>
                <span>Blurb (optional)</span>
                <textarea
                  rows={3}
                  value={createForm.blurb}
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      blurb: event.target.value,
                    }))
                  }
                />
              </label>
              <div className="ad-support__create-row">
                <label>
                  <span>Offer label (optional)</span>
                  <input
                    value={createForm.offerLabel}
                    placeholder="e.g. Meals & snacks"
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        offerLabel: event.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Offer type (optional)</span>
                  <select
                    value={createForm.offerType}
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        offerType: event.target.value as CreateChefForm["offerType"],
                      }))
                    }
                  >
                    <option value="">Not set</option>
                    <option value="meals-snacks">Meals & snacks</option>
                    <option value="snacks">Snacks</option>
                  </select>
                </label>
              </div>
              <div className="ad-support__create-row">
                <label>
                  <span>From price (optional)</span>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={createForm.fromPrice}
                    placeholder="e.g. 80"
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        fromPrice: event.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Vegetarian</span>
                  <select
                    value={createForm.isVegetarian}
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        isVegetarian: event.target
                          .value as CreateChefForm["isVegetarian"],
                      }))
                    }
                  >
                    <option value="">Unknown</option>
                    <option value="true">Vegetarian</option>
                    <option value="false">Non-vegetarian</option>
                  </select>
                </label>
              </div>
              <div className="ad-chefs__photo-upload">
                <span className="ad-chefs__photo-upload-label">Photo (optional)</span>
                <input
                  ref={photoFileInputRef}
                  type="file"
                  accept={KITCHEN_PHOTO_ACCEPT}
                  className="ad-chefs__photo-input"
                  disabled={photoUploadBusy || createBusy}
                  onChange={(event) => void handlePhotoFileChange(event)}
                />
                {photoPreviewUrl || createForm.photoUrl ? (
                  <div className="ad-chefs__photo-preview-wrap">
                    <img
                      className="ad-chefs__photo-preview"
                      src={photoPreviewUrl || createForm.photoUrl}
                      alt="Selected chef photo preview"
                    />
                    <div className="ad-chefs__photo-actions">
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={photoUploadBusy || createBusy}
                        onClick={() => photoFileInputRef.current?.click()}
                      >
                        Change photo
                      </button>
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={photoUploadBusy || createBusy}
                        onClick={() => clearCreatePhoto()}
                      >
                        Remove photo
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="ad-btn ad-btn--ghost"
                    disabled={photoUploadBusy || createBusy}
                    onClick={() => photoFileInputRef.current?.click()}
                  >
                    {photoUploadBusy ? "Uploading…" : "Upload photo"}
                  </button>
                )}
                {photoUploadBusy ? (
                  <p className="ad-support__muted">Uploading photo…</p>
                ) : null}
                {photoUploadError ? (
                  <div className="ad-error">
                    <p>{photoUploadError}</p>
                  </div>
                ) : null}
                <p className="ad-support__muted">
                  JPEG, PNG or WebP up to 5 MB. Uploads go through the admin API
                  into kitchen-photos. Leave empty to use the site placeholder.
                </p>
              </div>

              {createError ? (
                <div className="ad-error">
                  <p>{createError}</p>
                </div>
              ) : null}

              <div className="ad-support__create-actions">
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  disabled={createBusy || photoUploadBusy}
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="ad-btn ad-btn--primary"
                  disabled={
                    createBusy ||
                    photoUploadBusy ||
                    !canSubmitHomeChefCreate({
                      uploadInProgress: photoUploadBusy,
                      createBusy,
                    })
                  }
                  onClick={() => void submitCreate()}
                >
                  {photoUploadBusy
                    ? "Uploading…"
                    : createBusy
                      ? "Creating…"
                      : "Create chef"}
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
          aria-labelledby="ad-chef-detail-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close chef details"
            onClick={() => setDetail(null)}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-chef-detail-title">{display(detail.kitchenName)}</h3>
                <p>{display(detail.chefName)}</p>
              </div>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                onClick={() => setDetail(null)}
              >
                Close
              </button>
            </header>
            <div className="ad-chefs__detail-media">
              {detail.photoUrl?.trim() ? (
                <img
                  src={detail.photoUrl}
                  alt={`${detail.chefName} — ${detail.kitchenName}`}
                />
              ) : (
                <div
                  className="ad-chefs__detail-media-placeholder"
                  aria-label="No chef photo"
                />
              )}
            </div>
            <dl className="ad-orders-dl">
              <div>
                <dt>Chef name</dt>
                <dd>{display(detail.chefName)}</dd>
              </div>
              <div>
                <dt>Kitchen name</dt>
                <dd>{display(detail.kitchenName)}</dd>
              </div>
              <div>
                <dt>Verification</dt>
                <dd>{detail.isVerified ? "Verified" : "Unverified"}</dd>
              </div>
              <div>
                <dt>Menu available</dt>
                <dd>{detail.hasMenu ? "Yes" : "No"}</dd>
              </div>
              <div>
                <dt>Vegetarian</dt>
                <dd>{vegLabel(detail.isVegetarian)}</dd>
              </div>
              <div>
                <dt>Rating</dt>
                <dd>
                  {detail.rating === null ? "—" : detail.rating.toFixed(1)}
                </dd>
              </div>
              <div>
                <dt>Reviews</dt>
                <dd>{detail.reviewCount.toLocaleString("en-IN")}</dd>
              </div>
              <div>
                <dt>From price</dt>
                <dd>{money(detail.fromPrice)}</dd>
              </div>
              <div>
                <dt>Created</dt>
                <dd>{formatDateTime(detail.createdAt)}</dd>
              </div>
              <div>
                <dt>Photo</dt>
                <dd>
                  {detail.photoUrl?.trim()
                    ? "Available"
                    : "No photo on file — site uses placeholder"}
                </dd>
              </div>
            </dl>
            <p className="ad-orders__hint">
              Suspend and activate actions are unavailable until a chef lifecycle
              API exists. Approving a cook application does not create a kitchen
              here.
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
