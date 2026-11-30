import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  ApiError,
  cleanupAdminKitchenPhoto,
  createAdminKitchen,
  deleteAdminKitchen,
  getAdminDashboard,
  listAdminFoodCategories,
  listAdminCookApplications,
  listAdminKitchens,
  markAdminFoodOutOfStock,
  restoreAdminFoodAvailability,
  setAdminKitchenActive,
  updateAdminFoodItem,
  updateAdminKitchen,
  uploadAdminKitchenPhoto,
  type AdminCookApplicationListItem,
  type AdminDashboard,
  type AdminFoodCategory,
  type AdminFoodItemListItem,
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
import {
  countKitchenMenuItems,
  filterKitchenMenuItems,
  getKitchenMealCategoryOptions,
  KITCHEN_MENU_CATEGORIES,
  listAllAdminKitchenMenuItems,
  resolveAdminKitchenMealImage,
  type KitchenMenuCategory,
} from "./adminKitchenMenu";
import {
  buildAdminKitchenUpdateBody,
  isLegacyConsumedPhotoClaimError,
  parseAdminRatingInput,
  resolveKitchenEditRequest,
  shouldRetainKitchenPhotoTokenForRetry,
  type KitchenEditRetryRequest,
} from "./adminKitchenEdit";
import {
  AVAILABILITY_TIME_OPTIONS,
} from "./availabilityTime";

type CreateChefForm = {
  kitchenName: string;
  chefName: string;
  tagline: string;
  description: string;
  fromPrice: string;
  rating: string;
  reviewCount: string;
  isVegetarian: "" | "true" | "false";
  foodCategories: string[];
  availabilityStart: string;
  availabilityEnd: string;
};

type CreateMealForm = {
  id: string;
  name: string;
  description: string;
  price: string;
  categoryCode: "" | "meals" | "breakfast" | "snacks";
  isVegetarian: "" | "veg" | "non_veg";
  photoUploadBusy: boolean;
  photoUploadError: string | null;
  photoPreviewUrl: string | null;
  photoUploadToken: string | null;
};

type KitchenMenuEditForm = {
  name: string;
  description: string;
  price: string;
  categoryId: string;
};

const CATEGORY_OPTIONS = ["Meals", "Snacks", "Breakfast", "Lunch", "Dinner", "Beverages"] as const;

const EMPTY_CREATE: CreateChefForm = {
  kitchenName: "",
  chefName: "",
  tagline: "",
  description: "",
  fromPrice: "",
  rating: "",
  reviewCount: "",
  isVegetarian: "",
  foodCategories: [],
  availabilityStart: "",
  availabilityEnd: "",
};

let mealIdCounter = 0;
function createEmptyMeal(): CreateMealForm {
  mealIdCounter += 1;
  return {
    id: `meal-${Date.now()}-${mealIdCounter}`,
    name: "",
    description: "",
    price: "",
    categoryCode: "",
    isVegetarian: "",
    photoUploadBusy: false,
    photoUploadError: null,
    photoPreviewUrl: null,
    photoUploadToken: null,
  };
}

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

function formatAvailability(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return "—";
  return `${start.slice(0, 5)} - ${end.slice(0, 5)}`;
}

function AvailabilityTimeInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      <span>{label}</span>
      <select
        className="ad-chefs__availability-time"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select a time</option>
        {AVAILABILITY_TIME_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function formatCategories(categories: string[] | undefined) {
  if (!categories || categories.length === 0) return "—";
  return categories.join(", ");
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

export default function AdminHomeChefsPage({
  initialTab = "all",
}: {
  initialTab?: ChefsTab;
}) {
  const [tab, setTab] = useState<ChefsTab>(initialTab);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateChefForm>(EMPTY_CREATE);
  const [createMeals, setCreateMeals] = useState<CreateMealForm[]>([]);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createNotice, setCreateNotice] = useState<string | null>(null);
  const [listRefreshKey, setListRefreshKey] = useState(0);
  const [photoUploadBusy, setPhotoUploadBusy] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [photoUploadToken, setPhotoUploadToken] = useState<string | null>(null);
  const [cleanupInProgress, setCleanupInProgress] = useState(false);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);
  const [kitchenStatusBusyId, setKitchenStatusBusyId] = useState<string | null>(null);
  const [kitchenStatusError, setKitchenStatusError] = useState<string | null>(null);
  const [mealAvailabilityBusyId, setMealAvailabilityBusyId] = useState<string | null>(null);
  const [mealAvailabilityError, setMealAvailabilityError] = useState<string | null>(null);
  const photoFileInputRef = useRef<HTMLInputElement | null>(null);
  const activeUploadTokenRef = useRef<string | null>(null);
  const retainedTokenRef = useRef<string | null>(null);
  const uploadOperationRef = useRef(0);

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
  const [detailMenuItems, setDetailMenuItems] = useState<AdminFoodItemListItem[]>([]);
  const [detailMenuLoading, setDetailMenuLoading] = useState(false);
  const [detailMenuError, setDetailMenuError] = useState<string | null>(null);
  const [detailMenuCategory, setDetailMenuCategory] =
    useState<KitchenMenuCategory>("all");
  const [detailMenuRetryKey, setDetailMenuRetryKey] = useState(0);
  const [editingMenuItemId, setEditingMenuItemId] = useState<string | null>(null);
  const [menuEditForm, setMenuEditForm] = useState<KitchenMenuEditForm | null>(null);
  const [menuEditBusy, setMenuEditBusy] = useState(false);
  const [menuEditError, setMenuEditError] = useState<string | null>(null);
  const [menuCategories, setMenuCategories] = useState<AdminFoodCategory[] | null>(null);
  const [menuCategoriesLoading, setMenuCategoriesLoading] = useState(false);
  const [menuCategoriesError, setMenuCategoriesError] = useState<string | null>(null);
  const [kitchenEditOpen, setKitchenEditOpen] = useState(false);
  const [kitchenEditAdminRating, setKitchenEditAdminRating] = useState("");
  const [kitchenEditPhotoPreviewUrl, setKitchenEditPhotoPreviewUrl] = useState<string | null>(null);
  const [kitchenEditPhotoUploadToken, setKitchenEditPhotoUploadToken] = useState<string | null>(null);
  const [kitchenEditPhotoBusy, setKitchenEditPhotoBusy] = useState(false);
  const [kitchenEditPhotoError, setKitchenEditPhotoError] = useState<string | null>(null);
  const [kitchenEditBusy, setKitchenEditBusy] = useState(false);
  const [kitchenEditError, setKitchenEditError] = useState<string | null>(null);
  const kitchenEditPhotoTokenRef = useRef<string | null>(null);
  const [kitchenEditPendingRetry, setKitchenEditPendingRetry] =
    useState<KitchenEditRetryRequest | null>(null);
  const kitchenEditPendingRetryRef = useRef<KitchenEditRetryRequest | null>(null);
  const kitchenEditPhotoOperationRef = useRef(0);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(
    () => () => {
      kitchenEditPhotoOperationRef.current += 1;
      const token = kitchenEditPendingRetryRef.current
        ? null
        : kitchenEditPhotoTokenRef.current;
      kitchenEditPhotoTokenRef.current = null;
      if (token) {
        void cleanupAdminKitchenPhoto(token).catch((error) => {
          console.warn("Kitchen photo cleanup failed after editor unmount", error);
        });
      }
    },
    [],
  );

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
  }, [listRefreshKey]);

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

  useEffect(() => {
    setMealAvailabilityError(null);
    if (!detail) {
      setDetailMenuItems([]);
      setDetailMenuLoading(false);
      setDetailMenuError(null);
      setEditingMenuItemId(null);
      setMenuEditForm(null);
      setMenuEditError(null);
      return;
    }

    const controller = new AbortController();
    setDetailMenuItems([]);
    setDetailMenuLoading(true);
    setDetailMenuError(null);
    setEditingMenuItemId(null);
    setMenuEditForm(null);
    setMenuEditError(null);
    void listAllAdminKitchenMenuItems(detail.id, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setDetailMenuItems(items);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setDetailMenuError(
          err instanceof ApiError
            ? err.message
            : "Unable to load this kitchen's menu.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailMenuLoading(false);
      });

    return () => controller.abort();
  }, [detail?.id, detailMenuRetryKey]);

  useEffect(() => {
    setDetailMenuCategory("all");
  }, [detail?.id]);

  const detailMenuCounts = useMemo(
    () => countKitchenMenuItems(detailMenuItems),
    [detailMenuItems],
  );
  const visibleDetailMenuItems = useMemo(
    () => filterKitchenMenuItems(detailMenuItems, detailMenuCategory),
    [detailMenuItems, detailMenuCategory],
  );

  async function loadMenuEditCategories() {
    setMenuCategoriesLoading(true);
    setMenuCategoriesError(null);
    try {
      const categories = await listAdminFoodCategories();
      setMenuCategories(categories);
    } catch (err) {
      setMenuCategoriesError(
        err instanceof ApiError
          ? err.message
          : "Unable to load food categories.",
      );
    } finally {
      setMenuCategoriesLoading(false);
    }
  }

  function beginMenuItemEdit(item: AdminFoodItemListItem) {
    setEditingMenuItemId(item.id);
    setMenuEditForm({
      name: item.name,
      description: item.description ?? "",
      price: String(item.price),
      categoryId: item.category?.id ?? "",
    });
    setMenuEditError(null);
    if (menuCategories === null && !menuCategoriesLoading) {
      void loadMenuEditCategories();
    }
  }

  function cancelMenuItemEdit() {
    setEditingMenuItemId(null);
    setMenuEditForm(null);
    setMenuEditError(null);
  }

  async function saveMenuItemEdit(itemId: string) {
    if (editingMenuItemId !== itemId || !menuEditForm) return;
    const price = Number(menuEditForm.price);
    if (!menuEditForm.name.trim()) {
      setMenuEditError("Meal name is required.");
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setMenuEditError("Price must be a non-negative number.");
      return;
    }
    if (!menuEditForm.categoryId) {
      setMenuEditError("Category is required.");
      return;
    }

    setMenuEditBusy(true);
    setMenuEditError(null);
    try {
      const updated = await updateAdminFoodItem(itemId, {
        name: menuEditForm.name.trim(),
        description: menuEditForm.description.trim() || null,
        price,
        categoryId: menuEditForm.categoryId,
      });
      setDetailMenuItems((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      );
      cancelMenuItemEdit();
    } catch (err) {
      setMenuEditError(
        err instanceof ApiError ? err.message : "Unable to save this meal.",
      );
    } finally {
      setMenuEditBusy(false);
    }
  }

  const cleanupToken = useCallback(async (token: string | null, reason: string) => {
    if (!token) return;
    if (retainedTokenRef.current === token) return;
    setCleanupInProgress(true);
    try {
      const result = await cleanupAdminKitchenPhoto(token);
      if (!result.cleaned) {
        console.warn("Kitchen photo cleanup not confirmed", { reason, outcome: result.outcome });
      }
    } catch (error) {
      console.warn("Kitchen photo cleanup failed", { reason, error });
    } finally {
      if (activeUploadTokenRef.current === token) {
        activeUploadTokenRef.current = null;
      }
      setCleanupInProgress(false);
    }
  }, []);

  const clearCreatePhoto = useCallback(() => {
    const token = activeUploadTokenRef.current;
    setPhotoUploadToken(null);
    activeUploadTokenRef.current = null;
    setPhotoPreviewUrl(null);
    setPhotoUploadError(null);
    if (photoFileInputRef.current) {
      photoFileInputRef.current.value = "";
    }
    if (token) void cleanupToken(token, "remove-photo");
  }, [cleanupToken]);

  async function handlePhotoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    const validationError = isAcceptedKitchenPhotoFile(file);
    if (validationError) {
      setPhotoUploadError(validationError);
      event.target.value = "";
      return;
    }

    const operationId = ++uploadOperationRef.current;
    const previousToken = activeUploadTokenRef.current;

    setPhotoUploadBusy(true);
    setPhotoUploadError(null);
    setCreateError(null);
    try {
      const uploaded = await uploadAdminKitchenPhoto(file);
      if (operationId !== uploadOperationRef.current) {
        await cleanupToken(uploaded.uploadToken, "stale-upload");
        return;
      }
      retainedTokenRef.current = null;
      activeUploadTokenRef.current = uploaded.uploadToken;
      setPhotoUploadToken(uploaded.uploadToken);
      setPhotoPreviewUrl(uploaded.photoUrl);
      if (previousToken && previousToken !== uploaded.uploadToken) {
        await cleanupToken(previousToken, "replace-photo");
      }
    } catch (err) {
      if (operationId !== uploadOperationRef.current) return;
      setPhotoUploadError(
        err instanceof ApiError ? err.message : "Unable to upload photo.",
      );
    } finally {
      if (operationId === uploadOperationRef.current) setPhotoUploadBusy(false);
      event.target.value = "";
    }
  }

  async function cleanupKitchenEditPhoto(token: string, reason: string) {
    try {
      const result = await cleanupAdminKitchenPhoto(token);
      if (!result.cleaned) {
        console.warn("Kitchen photo cleanup not confirmed", {
          reason,
          outcome: result.outcome,
        });
      }
    } catch (error) {
      console.warn("Kitchen photo cleanup failed", { reason, error });
    }
  }

  function beginKitchenEdit() {
    if (!detail || kitchenEditPendingRetryRef.current) return;
    setKitchenEditAdminRating(
      detail.adminRating === null ? "" : detail.adminRating.toFixed(1),
    );
    setKitchenEditPhotoPreviewUrl(detail.photoUrl);
    setKitchenEditPhotoUploadToken(null);
    kitchenEditPhotoTokenRef.current = null;
    setKitchenEditPhotoBusy(false);
    setKitchenEditPhotoError(null);
    setKitchenEditError(null);
    setKitchenEditOpen(true);
  }

  async function handleKitchenEditPhotoChange(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    if (kitchenEditPendingRetryRef.current) return;
    const file = event.target.files?.[0];
    if (!file) return;

    const validationError = isAcceptedKitchenPhotoFile(file);
    if (validationError) {
      setKitchenEditPhotoError(validationError);
      event.target.value = "";
      return;
    }

    const operationId = ++kitchenEditPhotoOperationRef.current;
    const previousToken = kitchenEditPhotoTokenRef.current;
    setKitchenEditPhotoBusy(true);
    setKitchenEditPhotoError(null);
    setKitchenEditError(null);
    try {
      const uploaded = await uploadAdminKitchenPhoto(file);
      if (operationId !== kitchenEditPhotoOperationRef.current) {
        await cleanupKitchenEditPhoto(uploaded.uploadToken, "stale-edit-upload");
        return;
      }
      kitchenEditPhotoTokenRef.current = uploaded.uploadToken;
      setKitchenEditPhotoUploadToken(uploaded.uploadToken);
      setKitchenEditPhotoPreviewUrl(uploaded.photoUrl);
      if (previousToken && previousToken !== uploaded.uploadToken) {
        await cleanupKitchenEditPhoto(previousToken, "replace-edit-photo");
      }
    } catch (err) {
      if (operationId !== kitchenEditPhotoOperationRef.current) return;
      setKitchenEditPhotoError(
        err instanceof ApiError ? err.message : "Unable to upload photo.",
      );
    } finally {
      if (operationId === kitchenEditPhotoOperationRef.current) {
        setKitchenEditPhotoBusy(false);
      }
      event.target.value = "";
    }
  }

  async function toggleMealAvailability(item: AdminFoodItemListItem) {
    setMealAvailabilityBusyId(item.id);
    setMealAvailabilityError(null);
    try {
      const updated = item.isAvailable
        ? await markAdminFoodOutOfStock(item.id)
        : await restoreAdminFoodAvailability(item.id);
      setDetailMenuItems((items) =>
        items.map((current) =>
          current.id === item.id
            ? { ...current, isAvailable: updated.isAvailable }
            : current,
        ),
      );
    } catch (err) {
      setMealAvailabilityError(
        err instanceof ApiError ? err.message : "Unable to update meal availability.",
      );
    } finally {
      setMealAvailabilityBusyId(null);
    }
  }

  function closeKitchenDetails() {
    if (kitchenEditPendingRetryRef.current) return;
    kitchenEditPhotoOperationRef.current += 1;
    const token = kitchenEditPhotoTokenRef.current;
    kitchenEditPhotoTokenRef.current = null;
    setKitchenEditPhotoUploadToken(null);
    setKitchenEditOpen(false);
    setKitchenEditPhotoBusy(false);
    if (token) void cleanupKitchenEditPhoto(token, "close-kitchen-editor");
    setDetail(null);
  }

  async function cancelKitchenEdit() {
    if (kitchenEditPendingRetryRef.current) return;
    kitchenEditPhotoOperationRef.current += 1;
    const token = kitchenEditPhotoTokenRef.current;
    kitchenEditPhotoTokenRef.current = null;
    setKitchenEditPhotoUploadToken(null);
    setKitchenEditPhotoBusy(false);
    if (token) await cleanupKitchenEditPhoto(token, "cancel-kitchen-editor");
    setKitchenEditOpen(false);
    setKitchenEditPhotoPreviewUrl(detail?.photoUrl ?? null);
    setKitchenEditPhotoError(null);
    setKitchenEditError(null);
  }

  async function clearKitchenEditPhoto() {
    if (kitchenEditPhotoBusy || kitchenEditPendingRetryRef.current) return;
    const token = kitchenEditPhotoTokenRef.current;
    kitchenEditPhotoTokenRef.current = null;
    setKitchenEditPhotoUploadToken(null);
    setKitchenEditPhotoPreviewUrl(detail?.photoUrl ?? null);
    setKitchenEditPhotoError(null);
    if (token) await cleanupKitchenEditPhoto(token, "remove-edit-photo");
  }

  async function saveKitchenEdit() {
    if (!detail) return;
    const pendingRetry = kitchenEditPendingRetryRef.current;
    let adminRating = pendingRetry?.adminRating ?? null;
    if (!pendingRetry) {
      const parsedRating = parseAdminRatingInput(kitchenEditAdminRating);
      if (!parsedRating.ok) {
        setKitchenEditError(parsedRating.error);
        return;
      }
      adminRating = parsedRating.value;
    }
    if (kitchenEditPhotoBusy) return;

    const request = resolveKitchenEditRequest(
      adminRating,
      kitchenEditPhotoUploadToken,
      pendingRetry,
    );
    setKitchenEditBusy(true);
    setKitchenEditError(null);
    try {
      const updated = await updateAdminKitchen(
        detail.id,
        buildAdminKitchenUpdateBody(
          request.adminRating,
          request.photoUploadToken,
        ),
      );
      kitchenEditPendingRetryRef.current = null;
      setKitchenEditPendingRetry(null);
      kitchenEditPhotoTokenRef.current = null;
      setKitchenEditPhotoUploadToken(null);
      setDetail(updated);
      setKitchenEditPhotoPreviewUrl(updated.photoUrl);
      setKitchenEditOpen(false);
      setListRefreshKey((key) => key + 1);
      setCreateNotice(`${updated.kitchenName} was updated.`);
    } catch (err) {
      const legacyConsumedClaim =
        err instanceof ApiError &&
        isLegacyConsumedPhotoClaimError(err.status, err.message);
      if (legacyConsumedClaim) {
        kitchenEditPendingRetryRef.current = null;
        setKitchenEditPendingRetry(null);
        kitchenEditPhotoTokenRef.current = null;
        setKitchenEditPhotoUploadToken(null);
        setKitchenEditPhotoPreviewUrl(null);
        setKitchenEditOpen(false);
        setDetail(null);
        setListRefreshKey((key) => key + 1);
        setCreateNotice(
          "This photo update was already completed, but its original rating cannot be verified. Kitchen details were refreshed; reopen the kitchen to make a separate rating-only update if needed.",
        );
        return;
      }
      const retainTokenForRetry =
        request.photoUploadToken !== null &&
        err instanceof ApiError &&
        shouldRetainKitchenPhotoTokenForRetry(err.status, err.message);
      if (retainTokenForRetry && request.photoUploadToken) {
        const retryRequest: KitchenEditRetryRequest = {
          adminRating: request.adminRating,
          photoUploadToken: request.photoUploadToken,
        };
        kitchenEditPendingRetryRef.current = retryRequest;
        setKitchenEditPendingRetry(retryRequest);
        kitchenEditPhotoTokenRef.current = retryRequest.photoUploadToken;
        setKitchenEditPhotoUploadToken(retryRequest.photoUploadToken);
        setKitchenEditAdminRating(
          retryRequest.adminRating === null
            ? ""
            : String(retryRequest.adminRating),
        );
      } else {
        kitchenEditPendingRetryRef.current = null;
        setKitchenEditPendingRetry(null);
      }
      if (request.photoUploadToken && !retainTokenForRetry) {
        await cleanupKitchenEditPhoto(
          request.photoUploadToken,
          "failed-kitchen-update",
        );
        kitchenEditPhotoTokenRef.current = null;
        setKitchenEditPhotoUploadToken(null);
        setKitchenEditPhotoPreviewUrl(detail.photoUrl);
      }
      setKitchenEditError(
        retainTokenForRetry
          ? err instanceof ApiError &&
            err.message.toLowerCase().includes("retry the original save")
            ? err.message
            : "We couldn't confirm the photo update. Retry this original save without changing the rating or photo. After it succeeds, you can edit the rating separately."
          : err instanceof ApiError
            ? err.message
            : "Unable to update this kitchen.",
      );
    } finally {
      setKitchenEditBusy(false);
    }
  }

  function addMeal() {
    const firstCategory = getKitchenMealCategoryOptions(createForm.foodCategories)[0];
    if (!firstCategory) return;
    setCreateMeals((prev) => [
      ...prev,
      { ...createEmptyMeal(), categoryCode: firstCategory.value },
    ]);
  }

  function toggleKitchenFoodCategory(category: string) {
    const selected = createForm.foodCategories.includes(category);
    const nextCategories = selected
      ? createForm.foodCategories.filter((item) => item !== category)
      : [...createForm.foodCategories, category];
    const allowedMealCategories = new Set(
      getKitchenMealCategoryOptions(nextCategories).map((option) => option.value),
    );
    setCreateForm((prev) => ({ ...prev, foodCategories: nextCategories }));
    setCreateMeals((prev) =>
      prev.map((meal) =>
        meal.categoryCode && !allowedMealCategories.has(meal.categoryCode)
          ? { ...meal, categoryCode: "" }
          : meal,
      ),
    );
  }

  function removeMeal(mealId: string) {
    setCreateMeals((prev) => {
      const meal = prev.find((m) => m.id === mealId);
      if (meal?.photoUploadToken) {
        void cleanupToken(meal.photoUploadToken, "remove-meal-photo");
      }
      return prev.filter((m) => m.id !== mealId);
    });
  }

  function updateMeal(mealId: string, patch: Partial<CreateMealForm>) {
    setCreateMeals((prev) =>
      prev.map((m) => (m.id === mealId ? { ...m, ...patch } : m)),
    );
  }

  async function handleMealPhotoChange(mealId: string, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;

    const validationError = isAcceptedKitchenPhotoFile(file);
    if (validationError) {
      updateMeal(mealId, { photoUploadError: validationError });
      event.target.value = "";
      return;
    }

    const previousToken =
      createMeals.find((m) => m.id === mealId)?.photoUploadToken ?? null;
    updateMeal(mealId, { photoUploadBusy: true, photoUploadError: null });
    setCreateError(null);
    try {
      const uploaded = await uploadAdminKitchenPhoto(file);
      setCreateMeals((prev) =>
        prev.map((m) =>
          m.id === mealId
            ? {
                ...m,
                photoUploadBusy: false,
                photoUploadError: null,
                photoUploadToken: uploaded.uploadToken,
                photoPreviewUrl: uploaded.photoUrl,
              }
            : m,
        ),
      );
      if (previousToken && previousToken !== uploaded.uploadToken) {
        await cleanupToken(previousToken, "replace-meal-photo");
      }
    } catch (err) {
      updateMeal(mealId, {
        photoUploadBusy: false,
        photoUploadError:
          err instanceof ApiError ? err.message : "Unable to upload meal photo.",
      });
    } finally {
      event.target.value = "";
    }
  }

  function clearMealPhoto(mealId: string) {
    setCreateMeals((prev) => {
      const meal = prev.find((m) => m.id === mealId);
      if (meal?.photoUploadToken) {
        void cleanupToken(meal.photoUploadToken, "remove-meal-photo");
      }
      return prev.map((m) =>
        m.id === mealId
          ? {
              ...m,
              photoUploadToken: null,
              photoPreviewUrl: null,
              photoUploadError: null,
              photoUploadBusy: false,
            }
          : m,
      );
    });
  }

  async function closeCreateDrawer() {
    const token = activeUploadTokenRef.current;
    const mealTokens = createMeals
      .map((m) => m.photoUploadToken)
      .filter((t): t is string => Boolean(t));
    retainedTokenRef.current = null;
    setCreateOpen(false);
    setCreateForm(EMPTY_CREATE);
    setCreateMeals([]);
    setCreateError(null);
    setPhotoUploadBusy(false);
    setPhotoUploadError(null);
    setPhotoPreviewUrl(null);
    setPhotoUploadToken(null);
    activeUploadTokenRef.current = null;
    if (token) await cleanupToken(token, "close-create");
    for (const mealToken of mealTokens) {
      await cleanupToken(mealToken, "close-create-meal");
    }
  }

  async function submitCreate() {
    const anyMealPhotoBusy = createMeals.some((m) => m.photoUploadBusy);
    if (
      !canSubmitHomeChefCreate({
        uploadInProgress: photoUploadBusy || anyMealPhotoBusy,
        cleanupInProgress,
        createBusy,
      })
    ) {
      setCreateError("Wait for photo upload or cleanup to finish before creating.");
      return;
    }

    const kitchenName = createForm.kitchenName.trim();
    const chefName = createForm.chefName.trim();
    if (kitchenName.length < 2 || chefName.length < 2) {
      setCreateError("Kitchen name and chef name are required (min 2 characters).");
      return;
    }
    if (createForm.tagline.trim().length > 160) {
      setCreateError("Tagline must be 160 characters or fewer.");
      return;
    }
    if (createForm.description.trim().length > 500) {
      setCreateError("Description must be 500 characters or fewer.");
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

    let rating: number | undefined;
    if (createForm.rating.trim()) {
      rating = Number(createForm.rating);
      if (
        !Number.isFinite(rating) ||
        rating < 0 ||
        rating > 5 ||
        Math.round(rating * 10) !== rating * 10
      ) {
        setCreateError("Rating must be between 0 and 5 with at most one decimal place.");
        return;
      }
    }

    let reviewCount: number | undefined;
    if (createForm.reviewCount.trim()) {
      reviewCount = Number(createForm.reviewCount);
      if (!Number.isInteger(reviewCount) || reviewCount < 0) {
        setCreateError("Review count must be a non-negative whole number.");
        return;
      }
    }

    const hasStart = createForm.availabilityStart.trim().length > 0;
    const hasEnd = createForm.availabilityEnd.trim().length > 0;
    if (hasStart !== hasEnd) {
      setCreateError("Provide both availability start and end times.");
      return;
    }
    if (hasStart && hasEnd && createForm.availabilityEnd <= createForm.availabilityStart) {
      setCreateError("Availability end time must be after start time.");
      return;
    }

    const mealsPayload: Array<{
      name: string;
      description?: string;
      price: number;
      categoryCode: "meals" | "breakfast" | "snacks";
      isVegetarian: boolean;
      photoUploadToken?: string;
    }> = [];
    for (let i = 0; i < createMeals.length; i += 1) {
      const meal = createMeals[i];
      const mealName = meal.name.trim();
      const mealPrice = Number(meal.price);
      if (!mealName) {
        setCreateError(`Meal ${i + 1}: name is required.`);
        return;
      }
      if (!Number.isFinite(mealPrice) || mealPrice <= 0) {
        setCreateError(`Meal ${i + 1}: price must be greater than zero.`);
        return;
      }
      if (!meal.categoryCode) {
        setCreateError(`Meal ${i + 1}: food category is required.`);
        return;
      }
      if (meal.isVegetarian !== "veg" && meal.isVegetarian !== "non_veg") {
        setCreateError(`Meal ${i + 1}: vegetarian or non-vegetarian selection is required.`);
        return;
      }
      mealsPayload.push({
        name: mealName,
        description: meal.description.trim() || undefined,
        price: mealPrice,
        categoryCode: meal.categoryCode,
        isVegetarian: meal.isVegetarian === "veg",
        photoUploadToken: meal.photoUploadToken || undefined,
      });
    }

    const tokenAtSubmit = photoUploadToken;
    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await createAdminKitchen({
        kitchenName,
        chefName,
        tagline: createForm.tagline.trim() || undefined,
        description: createForm.description.trim() || undefined,
        fromPrice,
        rating,
        reviewCount,
        photoUploadToken: tokenAtSubmit || undefined,
        isVegetarian:
          createForm.isVegetarian === ""
            ? undefined
            : createForm.isVegetarian === "true",
        foodCategories: createForm.foodCategories,
        availabilityStart: createForm.availabilityStart || undefined,
        availabilityEnd: createForm.availabilityEnd || undefined,
        meals: mealsPayload.length > 0 ? mealsPayload : undefined,
      });
      if (tokenAtSubmit) {
        retainedTokenRef.current = tokenAtSubmit;
        activeUploadTokenRef.current = null;
      }
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);
      setCreateMeals([]);
      setPhotoPreviewUrl(null);
      setPhotoUploadToken(null);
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
      if (tokenAtSubmit) {
        await cleanupToken(tokenAtSubmit, "create-failed");
        if (activeUploadTokenRef.current === tokenAtSubmit) {
          setPhotoUploadToken(null);
          setPhotoPreviewUrl(null);
        }
      }
    } finally {
      setCreateBusy(false);
    }
  }

  const onDeleteKitchen = useCallback(async (kitchen: AdminKitchenListItem) => {
    const confirmed = window.confirm(
      `Delete ${kitchen.kitchenName}? If it has orders or historical references, it will be archived instead of hard-deleted.`,
    );
    if (!confirmed) return;
    setDeleteBusyId(kitchen.id);
    setCreateError(null);
    try {
      const result = await deleteAdminKitchen(kitchen.id);
      setCreateNotice(
        result.action === "archived"
          ? `${kitchen.kitchenName} was archived.`
          : `${kitchen.kitchenName} was deleted.`,
      );
      if (detail?.id === kitchen.id) closeKitchenDetails();
      setListRefreshKey((k) => k + 1);
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Unable to delete kitchen.");
    } finally {
      setDeleteBusyId(null);
    }
  }, [detail, closeKitchenDetails]);

  const onSetKitchenActive = useCallback(async (kitchen: AdminKitchenListItem) => {
    if (kitchen.archivedAt) return;
    setKitchenStatusBusyId(kitchen.id);
    setKitchenStatusError(null);
    try {
      const status = await setAdminKitchenActive(kitchen.id, !kitchen.isActive);
      setList((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) =>
                row.id === status.id ? { ...row, ...status } : row,
              ),
            }
          : current,
      );
      setDetail((current) =>
        current?.id === status.id ? { ...current, ...status } : current,
      );
      setListRefreshKey((key) => key + 1);
    } catch (err) {
      setKitchenStatusError(
        err instanceof ApiError ? err.message : "Unable to update kitchen availability.",
      );
    } finally {
      setKitchenStatusBusyId(null);
    }
  }, []);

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
    if (detail) closeKitchenDetails();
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
              setPhotoUploadToken(null);
              setPhotoUploadError(null);
              setPhotoUploadBusy(false);
              retainedTokenRef.current = null;
              activeUploadTokenRef.current = null;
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
                exist on registered chefs. Verification uses the current
                verification status; archived kitchens remain visible in the list.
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
            {kitchenStatusError ? (
              <div className="ad-error" role="alert">
                <p>{kitchenStatusError}</p>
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
                        <th>Availability</th>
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
                          <td>
                            <span
                              className={`ad-badge ${row.archivedAt || !row.isActive ? "is-status-cancelled" : "is-priority-low"}`}
                            >
                              {row.archivedAt ? "Archived" : row.isActive ? "Enabled" : "Disabled"}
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
                            <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                              <button
                                type="button"
                                className="ad-btn ad-btn--ghost ad-orders__view"
                                onClick={() => setDetail(row)}
                              >
                                View
                              </button>
                              {!row.archivedAt ? (
                                <button
                                  type="button"
                                  className="ad-btn ad-btn--ghost ad-orders__view"
                                  disabled={kitchenStatusBusyId === row.id}
                                  onClick={() => void onSetKitchenActive(row)}
                                >
                                  {kitchenStatusBusyId === row.id
                                    ? "Saving…"
                                    : row.isActive
                                      ? "Disable"
                                      : "Enable"}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="ad-btn ad-btn--ghost ad-orders__view"
                                style={{ color: "var(--ad-danger, #b91c1c)" }}
                                disabled={deleteBusyId === row.id}
                                onClick={() => void onDeleteKitchen(row)}
                              >
                                {deleteBusyId === row.id ? "Deleting…" : "Delete"}
                              </button>
                            </div>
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
            onClick={() => !createBusy && void closeCreateDrawer()}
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
                onClick={() => void closeCreateDrawer()}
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
                <span>Description (optional)</span>
                <textarea
                  rows={3}
                  value={createForm.description}
                  onChange={(event) =>
                    setCreateForm((prev) => ({
                      ...prev,
                      description: event.target.value,
                    }))
                  }
                />
              </label>

              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--ad-muted)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: "0.45rem" }}>Food categories</legend>
                <div className="ad-chefs__category-buttons">
                  {CATEGORY_OPTIONS.map((cat) => {
                    const checked = createForm.foodCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        className={`ad-chefs__category-button${checked ? " is-selected" : ""}`}
                        aria-pressed={checked}
                        onClick={() => toggleKitchenFoodCategory(cat)}
                        disabled={createBusy}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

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

              <div className="ad-support__create-row">
                <AvailabilityTimeInput
                  label="Availability start (optional)"
                  value={createForm.availabilityStart}
                  onChange={(availabilityStart) =>
                    setCreateForm((prev) => ({ ...prev, availabilityStart }))
                  }
                />
                <AvailabilityTimeInput
                  label="Availability end (optional)"
                  value={createForm.availabilityEnd}
                  onChange={(availabilityEnd) =>
                    setCreateForm((prev) => ({ ...prev, availabilityEnd }))
                  }
                />
              </div>

              <div className="ad-support__create-row">
                <label>
                  <span>Rating (optional)</span>
                  <input
                    type="number"
                    min="0"
                    max="5"
                    step="0.1"
                    value={createForm.rating}
                    placeholder="e.g. 4.8"
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        rating: event.target.value,
                      }))
                    }
                  />
                </label>
                <label>
                  <span>Review count (optional)</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={createForm.reviewCount}
                    placeholder="e.g. 126"
                    onChange={(event) =>
                      setCreateForm((prev) => ({
                        ...prev,
                        reviewCount: event.target.value,
                      }))
                    }
                  />
                </label>
              </div>

              <div className="ad-chefs__photo-upload">
                <span className="ad-chefs__photo-upload-label">Photo (optional)</span>
                <input
                  ref={photoFileInputRef}
                  type="file"
                  accept={KITCHEN_PHOTO_ACCEPT}
                  className="ad-chefs__photo-input"
                  disabled={photoUploadBusy || createBusy || cleanupInProgress}
                  onChange={(event) => void handlePhotoFileChange(event)}
                />
                {photoPreviewUrl ? (
                  <div className="ad-chefs__photo-preview-wrap">
                    <img
                      className="ad-chefs__photo-preview"
                      src={photoPreviewUrl}
                      alt="Selected chef photo preview"
                    />
                    <div className="ad-chefs__photo-actions">
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={photoUploadBusy || createBusy || cleanupInProgress}
                        onClick={() => photoFileInputRef.current?.click()}
                      >
                        Change photo
                      </button>
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={photoUploadBusy || createBusy || cleanupInProgress}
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
                    disabled={photoUploadBusy || createBusy || cleanupInProgress}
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

              <section className="ad-chefs__menu-items" aria-labelledby="ad-chef-menu-items-title">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", marginBottom: "0.75rem" }}>
                  <h4 id="ad-chef-menu-items-title" style={{ margin: 0, fontSize: "0.95rem" }}>
                    Menu Items ({createMeals.length})
                  </h4>
                  <button
                    type="button"
                    className="ad-btn ad-btn--ghost"
                    disabled={
                      createBusy ||
                      getKitchenMealCategoryOptions(createForm.foodCategories).length === 0
                    }
                    onClick={addMeal}
                  >
                    Add Meal
                  </button>
                </div>

                {createMeals.length === 0 ? (
                  <p className="ad-support__muted" style={{ marginTop: 0 }}>
                    {getKitchenMealCategoryOptions(createForm.foodCategories).length === 0
                      ? "Select Meals, Breakfast or Snacks above to add menu items."
                      : "No meals added. You can create the kitchen now and add meals later."}
                  </p>
                ) : (
                  <div style={{ display: "grid", gap: "0.9rem" }}>
                    {createMeals.map((meal, index) => (
                      <div
                        key={meal.id}
                        style={{
                          border: "1px solid var(--ad-border, #d9dde3)",
                          borderRadius: "10px",
                          padding: "0.9rem",
                          background: "var(--ad-surface, #fff)",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", marginBottom: "0.75rem" }}>
                          <strong style={{ fontSize: "0.9rem" }}>Meal {index + 1}</strong>
                          <button
                            type="button"
                            className="ad-btn ad-btn--ghost"
                            disabled={createBusy || meal.photoUploadBusy}
                            onClick={() => removeMeal(meal.id)}
                          >
                            Remove
                          </button>
                        </div>

                        <div className="ad-support__create-row">
                          <label>
                            <span>Meal name</span>
                            <input
                              value={meal.name}
                              placeholder="e.g. Masala Dosa"
                              onChange={(event) => updateMeal(meal.id, { name: event.target.value })}
                            />
                          </label>
                          <label>
                            <span>Price (INR)</span>
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={meal.price}
                              placeholder="e.g. 120"
                              onChange={(event) => updateMeal(meal.id, { price: event.target.value })}
                            />
                          </label>
                        </div>

                        <label>
                          <span>Description (optional)</span>
                          <textarea
                            rows={2}
                            value={meal.description}
                            placeholder="Short meal description"
                            onChange={(event) => updateMeal(meal.id, { description: event.target.value })}
                          />
                        </label>

                        <div className="ad-support__create-row">
                          <label>
                            <span>Food category</span>
                            <select
                              value={meal.categoryCode}
                              onChange={(event) =>
                                updateMeal(meal.id, {
                                  categoryCode: event.target.value as CreateMealForm["categoryCode"],
                                })
                              }
                            >
                              <option value="">Select category</option>
                              {getKitchenMealCategoryOptions(createForm.foodCategories).map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <span>Vegetarian / Non-vegetarian</span>
                            <select
                              value={meal.isVegetarian}
                              onChange={(event) =>
                                updateMeal(meal.id, {
                                  isVegetarian: event.target.value as CreateMealForm["isVegetarian"],
                                })
                              }
                            >
                              <option value="">Select option</option>
                              <option value="veg">Vegetarian</option>
                              <option value="non_veg">Non-vegetarian</option>
                            </select>
                          </label>
                        </div>

                        <div className="ad-chefs__photo-upload" style={{ marginTop: "0.5rem" }}>
                          <span className="ad-chefs__photo-upload-label">Meal photo (optional)</span>
                          <input
                            id={`meal-photo-${meal.id}`}
                            type="file"
                            accept={KITCHEN_PHOTO_ACCEPT}
                            className="ad-chefs__photo-input"
                            disabled={meal.photoUploadBusy || createBusy || cleanupInProgress}
                            onChange={(event) => void handleMealPhotoChange(meal.id, event)}
                          />
                          {meal.photoPreviewUrl ? (
                            <div className="ad-chefs__photo-preview-wrap">
                              <img
                                className="ad-chefs__photo-preview"
                                src={meal.photoPreviewUrl}
                                alt={`${meal.name || `Meal ${index + 1}`} photo preview`}
                              />
                              <div className="ad-chefs__photo-actions">
                                <label
                                  htmlFor={`meal-photo-${meal.id}`}
                                  className="ad-btn ad-btn--ghost"
                                  style={{ cursor: meal.photoUploadBusy || createBusy || cleanupInProgress ? "not-allowed" : "pointer" }}
                                >
                                  Change photo
                                </label>
                                <button
                                  type="button"
                                  className="ad-btn ad-btn--ghost"
                                  disabled={meal.photoUploadBusy || createBusy || cleanupInProgress}
                                  onClick={() => clearMealPhoto(meal.id)}
                                >
                                  Remove photo
                                </button>
                              </div>
                            </div>
                          ) : (
                            <label
                              htmlFor={`meal-photo-${meal.id}`}
                              className="ad-btn ad-btn--ghost"
                              style={{ cursor: meal.photoUploadBusy || createBusy || cleanupInProgress ? "not-allowed" : "pointer" }}
                            >
                              {meal.photoUploadBusy ? "Uploading..." : "Upload photo"}
                            </label>
                          )}
                          {meal.photoUploadBusy ? (
                            <p className="ad-support__muted">Uploading photo...</p>
                          ) : null}
                          {meal.photoUploadError ? (
                            <div className="ad-error">
                              <p>{meal.photoUploadError}</p>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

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
                  onClick={() => void closeCreateDrawer()}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="ad-btn ad-btn--primary"
                  disabled={
                    createBusy ||
                    photoUploadBusy ||
                    cleanupInProgress ||
                    createMeals.some((m) => m.photoUploadBusy) ||
                    !canSubmitHomeChefCreate({
                      uploadInProgress: photoUploadBusy || createMeals.some((m) => m.photoUploadBusy),
                      cleanupInProgress,
                      createBusy,
                    })
                  }
                  onClick={() => void submitCreate()}
                >
                  {photoUploadBusy || createMeals.some((m) => m.photoUploadBusy)
                    ? "Uploading..."
                    : createBusy
                      ? "Creating..."
                      : "Create chef"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {detail ? (
        <div
          className="ad-orders-drawer ad-chefs__detail-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ad-chef-detail-title"
        >
          <button
            type="button"
            className="ad-orders-drawer__backdrop"
            aria-label="Close chef details"
            disabled={kitchenEditBusy || !!kitchenEditPendingRetry}
            onClick={closeKitchenDetails}
          />
          <div className="ad-orders-drawer__panel">
            <header className="ad-orders-drawer__head">
              <div>
                <h3 id="ad-chef-detail-title">{display(detail.kitchenName)}</h3>
                <p>{display(detail.chefName)}</p>
              </div>
              <div className="ad-chefs__detail-head-actions">
                {detail.archivedAt ? (
                  <span className="ad-badge is-status-cancelled">Archived</span>
                ) : (
                  <button
                    type="button"
                    className="ad-btn ad-btn--ghost"
                    disabled={kitchenStatusBusyId === detail.id}
                    onClick={() => void onSetKitchenActive(detail)}
                  >
                    {kitchenStatusBusyId === detail.id
                      ? "Saving…"
                      : detail.isActive
                        ? "Disable kitchen"
                        : "Enable kitchen"}
                  </button>
                )}
                {!kitchenEditOpen ? (
                  <button
                    type="button"
                    className="ad-btn ad-btn--ghost"
                    onClick={beginKitchenEdit}
                  >
                    Edit kitchen
                  </button>
                ) : null}
                <button
                  type="button"
                  className="ad-btn ad-btn--ghost"
                  disabled={kitchenEditBusy || !!kitchenEditPendingRetry}
                  onClick={closeKitchenDetails}
                >
                  Close
                </button>
              </div>
            </header>
            {kitchenStatusError ? (
              <div className="ad-error" role="alert">
                <p>{kitchenStatusError}</p>
              </div>
            ) : null}
            <div className="ad-chefs__detail-summary">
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
                <div><dt>Chef name</dt><dd>{display(detail.chefName)}</dd></div>
                <div><dt>Kitchen name</dt><dd>{display(detail.kitchenName)}</dd></div>
                <div><dt>Verification</dt><dd>{detail.isVerified ? "Verified" : "Unverified"}</dd></div>
                <div><dt>Status</dt><dd>{detail.archivedAt ? "Archived" : detail.isActive ? "Enabled" : "Disabled"}</dd></div>
                <div><dt>Menu available</dt><dd>{detail.hasMenu ? "Yes" : "No"}</dd></div>
                <div><dt>Vegetarian</dt><dd>{vegLabel(detail.isVegetarian)}</dd></div>
                <div><dt>Rating</dt><dd>{detail.rating === null ? "—" : detail.rating.toFixed(1)}</dd></div>
                <div><dt>Reviews</dt><dd>{detail.reviewCount.toLocaleString("en-IN")}</dd></div>
                <div><dt>From price</dt><dd>{money(detail.fromPrice)}</dd></div>
                <div><dt>Categories</dt><dd>{formatCategories(detail.foodCategories)}</dd></div>
                <div><dt>Availability</dt><dd>{formatAvailability(detail.availabilityStart, detail.availabilityEnd)}</dd></div>
                <div><dt>Created</dt><dd>{formatDateTime(detail.createdAt)}</dd></div>
                <div><dt>Photo</dt><dd>{detail.photoUrl?.trim() ? "Available" : "No photo on file — site uses placeholder"}</dd></div>
                <div><dt>Description</dt><dd>{display(detail.description)}</dd></div>
              </dl>
            </div>

            {kitchenEditOpen ? (
              <section className="ad-chefs__kitchen-editor" aria-label="Edit kitchen">
                <h4>Edit kitchen details</h4>
                <label>
                  <span>Admin Rating (optional)</span>
                  <input
                    type="number"
                    min="0"
                    max="5"
                    step="0.1"
                    value={kitchenEditAdminRating}
                    onChange={(event) => setKitchenEditAdminRating(event.target.value)}
                    disabled={kitchenEditBusy || !!kitchenEditPendingRetry}
                    aria-describedby="kitchen-admin-rating-help"
                  />
                </label>
                <p id="kitchen-admin-rating-help" className="ad-orders__hint">
                  This is an Admin rating, separate from customer ratings and reviews.
                </p>
                {kitchenEditPendingRetry ? (
                  <p className="ad-orders__hint" role="alert">
                    The photo update outcome is uncertain. Retry the original save with the same rating and photo before making any changes. After it succeeds, you can separately update the rating.
                  </p>
                ) : null}
                <div className="ad-chefs__photo-upload">
                  <span className="ad-chefs__photo-upload-label">Kitchen photo replacement (optional)</span>
                  {kitchenEditPhotoPreviewUrl ? (
                    <div className="ad-chefs__photo-preview-wrap">
                      <img
                        className="ad-chefs__photo-preview"
                        src={kitchenEditPhotoPreviewUrl}
                        alt={`${detail.kitchenName} photo preview`}
                      />
                    </div>
                  ) : (
                    <p className="ad-orders__hint">No kitchen photo on file; the current placeholder will remain unless you upload one.</p>
                  )}
                  <input
                    id="kitchen-photo-replacement"
                    type="file"
                    accept={KITCHEN_PHOTO_ACCEPT}
                    className="ad-chefs__photo-input"
                    disabled={kitchenEditPhotoBusy || kitchenEditBusy || !!kitchenEditPendingRetry}
                    onChange={(event) => void handleKitchenEditPhotoChange(event)}
                  />
                  <div className="ad-chefs__photo-actions">
                    <label
                      htmlFor="kitchen-photo-replacement"
                      className="ad-btn ad-btn--ghost"
                      style={{
                        cursor: kitchenEditPhotoBusy || kitchenEditBusy || kitchenEditPendingRetry ? "not-allowed" : "pointer",
                      }}
                    >
                      {kitchenEditPhotoBusy
                        ? "Uploading..."
                        : kitchenEditPhotoUploadToken
                          ? "Change photo"
                          : "Upload replacement"}
                    </label>
                    {kitchenEditPhotoUploadToken ? (
                      <button
                        type="button"
                        className="ad-btn ad-btn--ghost"
                        disabled={kitchenEditPhotoBusy || kitchenEditBusy || !!kitchenEditPendingRetry}
                        onClick={() => void clearKitchenEditPhoto()}
                      >
                        Remove replacement
                      </button>
                    ) : null}
                  </div>
                  {kitchenEditPhotoError ? (
                    <p className="ad-chefs__menu-edit-error" role="alert">
                      {kitchenEditPhotoError}
                    </p>
                  ) : null}
                </div>
                {kitchenEditError ? (
                  <p className="ad-chefs__menu-edit-error" role="alert">
                    {kitchenEditError}
                  </p>
                ) : null}
                <div className="ad-chefs__menu-edit-actions">
                  <button
                    type="button"
                    className="ad-btn ad-btn--primary"
                    disabled={kitchenEditBusy || kitchenEditPhotoBusy}
                    onClick={() => void saveKitchenEdit()}
                  >
                    {kitchenEditBusy ? "Saving..." : "Save changes"}
                  </button>
                  <button
                    type="button"
                    className="ad-btn ad-btn--ghost"
                    disabled={kitchenEditBusy || kitchenEditPhotoBusy || !!kitchenEditPendingRetry}
                    onClick={() => void cancelKitchenEdit()}
                  >
                    Cancel
                  </button>
                </div>
              </section>
            ) : null}

            <section className="ad-chefs__detail-menu" aria-labelledby="ad-chefs-menu-title">
              <div className="ad-chefs__detail-menu-head">
                <h4 id="ad-chefs-menu-title">Menu</h4>
                <span>{detailMenuItems.length} items</span>
              </div>
              {mealAvailabilityError ? (
                <div className="ad-error" role="alert">
                  <p>{mealAvailabilityError}</p>
                </div>
              ) : null}
              <div className="ad-orders__chips" role="tablist" aria-label="Kitchen menu categories">
                {KITCHEN_MENU_CATEGORIES.map((category) => (
                  <button
                    key={category.code}
                    id={`ad-chefs-menu-tab-${category.code}`}
                    type="button"
                    role="tab"
                    aria-selected={detailMenuCategory === category.code}
                    aria-controls="ad-chefs-menu-panel"
                    className={`ad-orders__chip${detailMenuCategory === category.code ? " is-active" : ""}`}
                    onClick={() => setDetailMenuCategory(category.code)}
                  >
                    {category.label}
                    <span className="ad-orders__chip-count">
                      {detailMenuCounts[category.code]}
                    </span>
                  </button>
                ))}
              </div>
              <div
                id="ad-chefs-menu-panel"
                role="tabpanel"
                aria-labelledby={`ad-chefs-menu-tab-${detailMenuCategory}`}
                className="ad-chefs__detail-menu-panel"
              >
                {detailMenuLoading ? (
                  <p className="ad-orders__hint" role="status">Loading menu…</p>
                ) : detailMenuError ? (
                  <div className="ad-chefs__menu-error" role="alert">
                    <p>{detailMenuError}</p>
                    <button
                      type="button"
                      className="ad-btn ad-btn--ghost"
                      onClick={() => setDetailMenuRetryKey((value) => value + 1)}
                    >
                      Retry
                    </button>
                  </div>
                ) : detailMenuItems.length === 0 ? (
                  <p className="ad-orders__hint">No menu items have been added to this kitchen.</p>
                ) : visibleDetailMenuItems.length === 0 ? (
                  <p className="ad-orders__hint">No items in this category.</p>
                ) : (
                  <div className="ad-chefs__menu-items">
                    {visibleDetailMenuItems.map((item) => {
                      const imageUrl = resolveAdminKitchenMealImage(item);
                      const isEditing = editingMenuItemId === item.id && menuEditForm;
                      return (
                        <article className="ad-chefs__menu-item" key={item.id}>
                          {imageUrl ? (
                            <img src={imageUrl} alt={`${item.name} menu item`} />
                          ) : (
                            <div className="ad-chefs__menu-item-placeholder" aria-label="No meal photo" />
                          )}
                          {isEditing ? (
                            <div className="ad-chefs__menu-item-editor">
                              <label>
                                <span>Meal name</span>
                                <input
                                  value={menuEditForm.name}
                                  onChange={(event) =>
                                    setMenuEditForm({ ...menuEditForm, name: event.target.value })
                                  }
                                  maxLength={120}
                                  required
                                />
                              </label>
                              <label>
                                <span>Description</span>
                                <textarea
                                  value={menuEditForm.description}
                                  onChange={(event) =>
                                    setMenuEditForm({
                                      ...menuEditForm,
                                      description: event.target.value,
                                    })
                                  }
                                  rows={2}
                                  maxLength={2000}
                                />
                              </label>
                              <label>
                                <span>Price</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={menuEditForm.price}
                                  onChange={(event) =>
                                    setMenuEditForm({ ...menuEditForm, price: event.target.value })
                                  }
                                  required
                                />
                              </label>
                              <label>
                                <span>Category</span>
                                <select
                                  value={menuEditForm.categoryId}
                                  onChange={(event) =>
                                    setMenuEditForm({
                                      ...menuEditForm,
                                      categoryId: event.target.value,
                                    })
                                  }
                                  disabled={menuCategoriesLoading || menuCategories === null}
                                  required
                                >
                                  <option value="">
                                    {menuCategoriesLoading ? "Loading categories…" : "Select category"}
                                  </option>
                                  {(menuCategories ?? []).map((category) => (
                                    <option key={category.id} value={category.id}>
                                      {category.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              {menuCategoriesError ? (
                                <div className="ad-chefs__menu-edit-error" role="alert">
                                  <span>{menuCategoriesError}</span>
                                  <button
                                    type="button"
                                    className="ad-btn ad-btn--ghost"
                                    onClick={() => void loadMenuEditCategories()}
                                    disabled={menuCategoriesLoading}
                                  >
                                    Retry categories
                                  </button>
                                </div>
                              ) : null}
                              {menuEditError ? (
                                <p className="ad-chefs__menu-edit-error" role="alert">
                                  {menuEditError}
                                </p>
                              ) : null}
                              <div className="ad-chefs__menu-edit-actions">
                                <button
                                  type="button"
                                  className="ad-btn ad-btn--primary"
                                  onClick={() => void saveMenuItemEdit(item.id)}
                                  disabled={
                                    menuEditBusy ||
                                    menuCategoriesLoading ||
                                    menuCategories === null ||
                                    menuCategories.length === 0
                                  }
                                >
                                  {menuEditBusy ? "Saving…" : "Save"}
                                </button>
                                <button
                                  type="button"
                                  className="ad-btn ad-btn--ghost"
                                  onClick={cancelMenuItemEdit}
                                  disabled={menuEditBusy}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="ad-chefs__menu-item-copy">
                                <h5>{item.name}</h5>
                                {item.description ? <p>{item.description}</p> : null}
                                <span>{item.category?.name ?? "Uncategorized"}</span>
                              </div>
                              <div className="ad-chefs__menu-item-meta">
                                <strong>{money(item.price)}</strong>
                                <span className={item.isAvailable ? "is-available" : "is-unavailable"}>
                                  {item.isAvailable ? "Available" : "Unavailable"}
                                </span>
                                <button
                                  type="button"
                                  className="ad-btn ad-btn--ghost"
                                  onClick={() => beginMenuItemEdit(item)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="ad-btn ad-btn--ghost"
                                  disabled={mealAvailabilityBusyId !== null}
                                  onClick={() => void toggleMealAvailability(item)}
                                >
                                  {mealAvailabilityBusyId === item.id
                                    ? "Saving…"
                                    : item.isAvailable
                                      ? "Disable"
                                      : "Enable"}
                                </button>
                              </div>
                            </>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
            <div style={{ marginTop: "1rem", display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <button
                type="button"
                className="ad-btn ad-btn--ghost"
                style={{ color: "var(--ad-danger, #b91c1c)" }}
                disabled={deleteBusyId === detail.id || kitchenEditBusy}
                onClick={() => void onDeleteKitchen(detail)}
              >
                {deleteBusyId === detail.id ? "Deleting…" : "Delete / Archive"}
              </button>
            </div>
            <p className="ad-orders__hint">
              Approving a cook application does not create a kitchen here.
              Deleting a kitchen with historical orders or references archives it instead.
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
