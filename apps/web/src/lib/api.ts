import {
  clearAuthSession,
  getAccessToken,
  getRefreshToken,
  getRefreshTokenState,
  logMobileAuthDiagnostic,
  notifyAuthSessionExpired,
  setAuthSession,
  type AuthSession,
} from "./authSession";
import {
  normalizeLogoutResponse,
  parseSuccessfulApiBody,
  type LogoutResponse,
} from "./apiSuccessBody";

export type { LogoutResponse } from "./apiSuccessBody";

export type HealthResponse = {
  status: string;
  service: string;
  timestamp: string;
  supabaseConfigured: boolean;
};

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type ApiRequestOptions = {
  method?: HttpMethod;
  body?: unknown;
  headers?: HeadersInit;
  signal?: AbortSignal;
  /** When true, attach the stored bearer token. */
  auth?: boolean;
  onResponse?: (response: Response) => void;
};

export class ApiError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

let refreshInFlight: Promise<string | null> | null = null;

function getApiBaseUrl(): string {
  const baseUrl = import.meta.env.VITE_API_BASE_URL?.trim();

  if (!baseUrl) {
    throw new Error(
      "VITE_API_BASE_URL is not set. Add it to apps/web/.env.local (for example http://localhost:3000/api/v1).",
    );
  }

  return baseUrl.replace(/\/+$/, "");
}

function buildUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

async function parseErrorMessage(response: Response): Promise<{ message: string; details: unknown }> {
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    try {
      const data: unknown = await response.json();
      if (typeof data === "object" && data !== null && "message" in data) {
        const rawMessage = (data as { message?: string | string[] }).message;
        if (Array.isArray(rawMessage)) {
          return { message: rawMessage.join(", "), details: data };
        }
        if (typeof rawMessage === "string" && rawMessage.trim()) {
          return { message: rawMessage, details: data };
        }
      }
      return {
        message: `Request failed with status ${response.status}`,
        details: data,
      };
    } catch {
      return {
        message: `Request failed with status ${response.status}`,
        details: undefined,
      };
    }
  }

  try {
    const text = await response.text();
    return {
      message: text.trim() || `Request failed with status ${response.status}`,
      details: text || undefined,
    };
  } catch {
    return {
      message: `Request failed with status ${response.status}`,
      details: undefined,
    };
  }
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const {
    method = "GET",
    body,
    headers,
    signal,
    auth = false,
    onResponse,
  } = options;
  const requestHeaders = new Headers(headers);
  const hasExplicitAuthorization = requestHeaders.has("Authorization");

  if (body !== undefined && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
  }

  const sendRequest = async (): Promise<Response> => {
    try {
      const requestHeadersWithToken = new Headers(requestHeaders);
      if (auth && !hasExplicitAuthorization) {
        const token = getAccessToken();
        if (token) {
          requestHeadersWithToken.set("Authorization", `Bearer ${token}`);
        }
      }
      return await fetch(buildUrl(path), {
        method,
        headers: requestHeadersWithToken,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Network request failed";
      throw new ApiError(`Unable to reach the API: ${message}`, 0, error);
    }
  };

  let response = await sendRequest();

  if (response.status === 401 && auth && !hasExplicitAuthorization) {
    const refreshedToken = await refreshAuthSession();
    if (refreshedToken) {
      response = await sendRequest();
      if (response.status === 401) {
        clearAuthSession();
        notifyAuthSessionExpired();
      }
    }
  }

  onResponse?.(response);

  if (!response.ok) {
    const { message, details } = await parseErrorMessage(response);
    throw new ApiError(message, response.status, details);
  }

  const contentType = response.headers.get("content-type");
  const rawBody = await response.text();
  try {
    return parseSuccessfulApiBody<T>(response.status, contentType, rawBody) as T;
  } catch (error) {
    throw new ApiError(
      error instanceof Error
        ? error.message
        : "Expected JSON response but received invalid JSON",
      response.status,
      rawBody,
    );
  }
}

function refreshAuthSession(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  const { refreshToken, tokenLengthCategory } = getRefreshTokenState();
  logMobileAuthDiagnostic(
    "web_refresh_request_token_length",
    undefined,
    tokenLengthCategory,
  );
  if (!refreshToken || tokenLengthCategory !== "20+") {
    logMobileAuthDiagnostic(
      tokenLengthCategory === "1-19"
        ? "web_refresh_skipped_invalid_token"
        : "web_refresh_skipped_missing_token",
    );
    clearAuthSession();
    notifyAuthSessionExpired();
    return Promise.resolve(null);
  }

  logMobileAuthDiagnostic("web_refresh_started");
  let storageWriteFailed = false;
  refreshInFlight = apiRequest<AuthSession>("/auth/refresh", {
    method: "POST",
    body: { refreshToken },
    onResponse: (response) => {
      logMobileAuthDiagnostic("web_refresh_http_response", response.status);
    },
  })
    .then(async (session) => {
      if (getRefreshToken() !== refreshToken) {
        logMobileAuthDiagnostic("web_refresh_failed");
        return null;
      }
      try {
        await setAuthSession(session);
      } catch (error) {
        storageWriteFailed = true;
        logMobileAuthDiagnostic("web_refresh_storage_failed");
        throw error;
      }
      logMobileAuthDiagnostic("web_refresh_succeeded");
      return session.accessToken;
    })
    .catch((error: unknown) => {
      if (error instanceof ApiError && (error.status === 400 || error.status === 401)) {
        logMobileAuthDiagnostic("web_refresh_rejected", error.status);
        clearAuthSession();
        notifyAuthSessionExpired();
        return null;
      }
      if (!storageWriteFailed) {
        logMobileAuthDiagnostic(
          "web_refresh_failed",
          error instanceof ApiError ? error.status : undefined,
        );
      }
      throw error;
    })
    .finally(() => {
      refreshInFlight = null;
    });

  return refreshInFlight;
}

export function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiRequest<HealthResponse>("/health", { method: "GET", signal });
}

export type LocationSearchType = "from_locality" | "to_destination";

export type LocationSearchResult = {
  id: string;
  name: string;
  city: string | null;
  district: string | null;
  state: string;
  location_type: LocationSearchType;
};

export type SearchLocationsParams = {
  type: LocationSearchType;
  q?: string;
  limit?: number;
  signal?: AbortSignal;
};

export function searchLocations(
  params: SearchLocationsParams,
): Promise<LocationSearchResult[]> {
  const search = new URLSearchParams();
  search.set("type", params.type);
  if (params.q !== undefined) {
    search.set("q", params.q);
  }
  if (params.limit !== undefined) {
    search.set("limit", String(params.limit));
  }

  return apiRequest<LocationSearchResult[]>(`/locations?${search.toString()}`, {
    method: "GET",
    signal: params.signal,
  });
}

/** Full active catalogue for a location type (From localities or To destinations). */
export function listLocationCatalogue(
  type: LocationSearchType,
  signal?: AbortSignal,
): Promise<LocationSearchResult[]> {
  return searchLocations({ type, limit: 200, signal });
}

export type KitchenListItem = {
  id: string;
  cookId: string;
  name: string;
  tagline: string | null;
  blurb: string | null;
  offerLabel: string | null;
  offerType: "meals-snacks" | "snacks" | null;
  fromPrice: number | null;
  photoUrl: string | null;
  hasMenu: boolean;
  isVerified: boolean;
  /** null = unknown; do not treat as non-vegetarian */
  isVegetarian: boolean | null;
  rating: number | null;
  adminRating: number | null;
  reviewCount: number;
  foodCategories: string[];
  availabilityStart: string | null;
  availabilityEnd: string | null;
};

export function listKitchens(signal?: AbortSignal): Promise<KitchenListItem[]> {
  return apiRequest<KitchenListItem[]>("/kitchens", {
    method: "GET",
    signal,
  });
}

export type DishSpiceLevel = "Mild" | "Medium" | "Hot";

export type KitchenDish = {
  id: string;
  kitchenId: string;
  code: string;
  name: string;
  price: number;
  description: string | null;
  /** null when the kitchen has not supplied a spice level */
  spiceLevel: DishSpiceLevel | null;
  allergens: string[];
  categoryCode: string | null;
  sortOrder: number;
  isAvailable: boolean;
  /** Primary gallery image URL; null when not uploaded. */
  photoUrl?: string | null;
  /** Derived from Veg/Non-Veg tag; null when unspecified. */
  isVegetarian?: boolean | null;
};

export function listKitchenDishes(
  kitchenId: string,
  signal?: AbortSignal,
): Promise<KitchenDish[]> {
  return apiRequest<KitchenDish[]>(`/kitchens/${kitchenId}/dishes`, {
    method: "GET",
    signal,
  });
}

export function getKitchenDish(
  kitchenId: string,
  code: string,
  signal?: AbortSignal,
): Promise<KitchenDish> {
  return apiRequest<KitchenDish>(
    `/kitchens/${kitchenId}/dishes/${encodeURIComponent(code)}`,
    {
      method: "GET",
      signal,
    },
  );
}

export type AuthProfile = {
  id: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
};

export type AuthSessionPayload = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  expiresAt: number | null;
  tokenType: string;
};

export type AuthResponse = {
  profile: AuthProfile;
  session: AuthSessionPayload;
};

export type CustomerAuthResponse = AuthResponse;

export type AdminAuthResponse = AuthResponse;

export type SendOtpResponse = {
  ok: true;
  cooldownSeconds: number;
  expiresInSeconds: number;
  maskedPhone?: string;
};

export function sendAuthOtp(body: {
  phone: string;
  purpose: "login" | "register";
  fullName?: string;
  email?: string;
}): Promise<SendOtpResponse> {
  return apiRequest<SendOtpResponse>("/auth/otp/send", {
    method: "POST",
    body,
  });
}

export function sendAdminAuthOtp(body: {
  phone: string;
}): Promise<SendOtpResponse & { maskedPhone: string }> {
  return apiRequest<SendOtpResponse & { maskedPhone: string }>("/auth/admin/otp/send", {
    method: "POST",
    body,
  });
}

export function registerAccount(body: {
  fullName: string;
  phone: string;
  email: string;
  otp: string;
  termsAccepted: true;
  termsVersion: string;
}): Promise<CustomerAuthResponse> {
  return apiRequest<CustomerAuthResponse>("/auth/register", {
    method: "POST",
    body,
  });
}

export function getCustomerTermsVersion(): Promise<{ termsVersion: string }> {
  return apiRequest<{ termsVersion: string }>("/auth/customer-terms-version");
}

export function loginAccount(body: {
  phone: string;
  otp: string;
}): Promise<CustomerAuthResponse> {
  return apiRequest<CustomerAuthResponse>("/auth/login", {
    method: "POST",
    body,
  });
}

export function loginAdminAccount(body: {
  phone: string;
  otp: string;
}): Promise<AdminAuthResponse> {
  return apiRequest<AdminAuthResponse>("/auth/admin/login", {
    method: "POST",
    body,
  });
}

export async function logoutAccount(): Promise<LogoutResponse> {
  const result = await apiRequest<LogoutResponse | void>("/auth/logout", {
    method: "POST",
    auth: true,
  });
  // Accept explicit JSON { ok: true } or an empty 2xx body from older deployments.
  return normalizeLogoutResponse(result);
}

export function getMyProfile(signal?: AbortSignal): Promise<AuthProfile> {
  return apiRequest<AuthProfile>("/auth/me", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function updateMyProfile(body: {
  fullName?: string;
  phone?: string;
  email?: string;
}): Promise<AuthProfile> {
  return apiRequest<AuthProfile>("/auth/me", {
    method: "PATCH",
    auth: true,
    body,
  });
}

export type NotificationPreferenceCategory =
  | "order_updates"
  | "offers_promotions"
  | "nearby_home_cooks"
  | "general_updates";

export type NotificationPreferences = Record<
  NotificationPreferenceCategory,
  boolean
> & {
  updatedAt: string;
};

export type UpdateNotificationPreferences = Partial<
  Record<NotificationPreferenceCategory, boolean>
>;

export function getNotificationPreferences(
  signal?: AbortSignal,
): Promise<NotificationPreferences> {
  return apiRequest<NotificationPreferences>("/notifications/preferences", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function updateNotificationPreferences(
  body: UpdateNotificationPreferences,
): Promise<NotificationPreferences> {
  return apiRequest<NotificationPreferences>("/notifications/preferences", {
    method: "PATCH",
    auth: true,
    body,
  });
}

export type CustomerNotification = {
  id: string;
  category: NotificationPreferenceCategory;
  title: string;
  body: string;
  iconType: string | null;
  actionUrl: string | null;
  metadata: Record<string, unknown>;
  isRead: boolean;
  readAt: string | null;
  dismissedAt: string | null;
  createdAt: string;
};

export function listNotifications(
  signal?: AbortSignal,
): Promise<CustomerNotification[]> {
  return apiRequest<CustomerNotification[]>("/notifications", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function getUnreadNotificationCount(
  signal?: AbortSignal,
): Promise<{ unreadCount: number }> {
  return apiRequest<{ unreadCount: number }>("/notifications/unread-count", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function markNotificationRead(
  notificationId: string,
): Promise<CustomerNotification> {
  return apiRequest<CustomerNotification>(
    `/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: "PATCH", auth: true },
  );
}

export function markAllNotificationsRead(): Promise<{ updatedCount: number }> {
  return apiRequest<{ updatedCount: number }>("/notifications/read-all", {
    method: "PATCH",
    auth: true,
  });
}

export function dismissNotification(
  notificationId: string,
): Promise<{ dismissed: true; notificationId: string }> {
  return apiRequest<{ dismissed: true; notificationId: string }>(
    `/notifications/${encodeURIComponent(notificationId)}/dismiss`,
    { method: "PATCH", auth: true },
  );
}

export type CartItem = {
  id: string;
  dishId: string;
  dishCode: string;
  kitchenId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  categoryCode: string | null;
  isAvailable: boolean;
  imageUrl?: string | null;
};

export type Cart = {
  id: string;
  kitchenId: string | null;
  status: "active";
  items: CartItem[];
  itemCount: number;
  subtotal: number;
};

export function getCart(signal?: AbortSignal): Promise<Cart> {
  return apiRequest<Cart>("/cart", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function addCartItem(body: {
  kitchenId: string;
  dishCode: string;
  quantity?: number;
}): Promise<Cart> {
  return apiRequest<Cart>("/cart/items", {
    method: "POST",
    auth: true,
    body,
  });
}

export function updateCartItem(
  itemId: string,
  body: { quantity: number },
): Promise<Cart> {
  return apiRequest<Cart>(`/cart/items/${itemId}`, {
    method: "PATCH",
    auth: true,
    body,
  });
}

export function removeCartItem(itemId: string): Promise<Cart> {
  return apiRequest<Cart>(`/cart/items/${itemId}`, {
    method: "DELETE",
    auth: true,
  });
}

export function clearCart(): Promise<Cart> {
  return apiRequest<Cart>("/cart", {
    method: "DELETE",
    auth: true,
  });
}

export type OrderStatus =
  | "placed"
  | "confirmed"
  | "preparing"
  | "ready_for_pickup"
  | "completed"
  | "cancelled";

export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";

export type OrderItem = {
  id: string;
  dishId: string | null;
  dishCode: string;
  dishName: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
};

export type OrderPaymentMethod =
  | "cash_on_delivery"
  | "phonepe"
  | "google_pay"
  | "paytm"
  | "upi"
  | "net_banking"
  | "card";

export type Order = {
  id: string;
  orderNumber: string;
  kitchenId: string;
  kitchenName: string | null;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: OrderPaymentMethod | null;
  collectorName: string;
  collectorPhone: string;
  collectionPoint: string | null;
  kitchenNote: string | null;
  pickupNote: string | null;
  pickupStopName: string;
  pickupTime: string | null;
  journeyFrom: string | null;
  journeyTo: string | null;
  journeyDate: string | null;
  busNumber: string | null;
  seatNumber: string | null;
  subtotal: number;
  pickupServiceFee: number;
  taxAmount: number;
  total: number;
  currency: string;
  items: OrderItem[];
  itemCount: number;
  createdAt: string;
  updatedAt: string;
};

export type OrderListItem = {
  id: string;
  orderNumber: string;
  kitchenId: string;
  kitchenName: string | null;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: OrderPaymentMethod | null;
  total: number;
  currency: string;
  itemCount: number;
  primaryItemName: string | null;
  items: OrderItem[];
  journeyDate: string | null;
  pickupTime: string | null;
  createdAt: string;
};

export type CheckoutPaymentMethod = "cash_on_delivery" | "cashfree";

export function createOrder(body: {
  idempotencyKey: string;
  collectorName: string;
  collectorPhone: string;
  collectionPoint?: string;
  kitchenNote?: string;
  pickupNote?: string;
  pickupStopName: string;
  pickupTime?: string;
  journeyFrom: string;
  journeyTo: string;
  journeyDate?: string;
  busNumber?: string;
  seatNumber?: string;
  kitchenId?: string;
  paymentMethod?: CheckoutPaymentMethod;
}): Promise<Order> {
  return apiRequest<Order>("/orders", {
    method: "POST",
    auth: true,
    body,
  });
}

export function listOrders(signal?: AbortSignal): Promise<OrderListItem[]> {
  return apiRequest<OrderListItem[]>("/orders", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function getOrder(orderId: string, signal?: AbortSignal): Promise<Order> {
  return apiRequest<Order>(`/orders/${encodeURIComponent(orderId)}`, {
    method: "GET",
    auth: true,
    signal,
  });
}

/** Assigned partner snippet on customer tracking responses. */
export type OrderDeliveryPartnerSnippet = {
  displayName: string;
  phone: string | null;
};

/** Live partner GPS for an owned order (Nest read API). */
export type OrderDeliveryLocationActive = {
  active: true;
  latitude: number;
  longitude: number;
  recordedAt: string;
  headingDegrees: number | null;
  partner: OrderDeliveryPartnerSnippet | null;
};

export type OrderDeliveryLocationInactive = {
  active: false;
  partner: OrderDeliveryPartnerSnippet | null;
};

export type OrderDeliveryLocation =
  | OrderDeliveryLocationActive
  | OrderDeliveryLocationInactive;

export function getOrderDeliveryLocation(
  orderId: string,
  signal?: AbortSignal,
): Promise<OrderDeliveryLocation> {
  return apiRequest<OrderDeliveryLocation>(
    `/orders/${encodeURIComponent(orderId)}/delivery-location`,
    {
      method: "GET",
      auth: true,
      signal,
    },
  );
}

export type CashfreePaymentSession = {
  orderId: string;
  orderNumber: string;
  amount: number;
  currency: string;
  paymentSessionId: string;
  cashfreeOrderId: string;
  environment: "sandbox" | "production";
  paymentStatus: PaymentStatus;
};

export type CashfreePaymentVerifyResult = {
  orderId: string;
  paymentStatus: PaymentStatus;
  cashfreeOrderId: string | null;
  cashfreeOrderStatus: string | null;
  alreadyPaid: boolean;
  verified: boolean;
};

export type CashfreePaymentStatusResult = {
  orderId: string;
  paymentStatus: PaymentStatus;
  total: number;
  currency: string;
  cashfreeOrderId: string | null;
  verifiedAt: string | null;
};

export function createCashfreePaymentSession(orderId: string): Promise<CashfreePaymentSession> {
  return apiRequest<CashfreePaymentSession>("/payments/cashfree/session", {
    method: "POST",
    auth: true,
    body: { orderId },
  });
}

export function verifyCashfreePayment(orderId: string): Promise<CashfreePaymentVerifyResult> {
  return apiRequest<CashfreePaymentVerifyResult>("/payments/cashfree/verify", {
    method: "POST",
    auth: true,
    body: { orderId },
  });
}

export function getCashfreePaymentStatus(
  orderId: string,
  signal?: AbortSignal,
): Promise<CashfreePaymentStatusResult> {
  return apiRequest<CashfreePaymentStatusResult>(
    `/payments/cashfree/status/${encodeURIComponent(orderId)}`,
    {
      method: "GET",
      auth: true,
      signal,
    },
  );
}

export function deleteOrder(
  orderId: string,
  signal?: AbortSignal,
): Promise<{ deleted: true; orderId: string }> {
  return apiRequest<{ deleted: true; orderId: string }>(
    `/orders/${encodeURIComponent(orderId)}`,
    {
      method: "DELETE",
      auth: true,
      signal,
    },
  );
}

export type ApplicationSubmitResult = {
  applicationId: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  message: string;
};

export type ApplicationStatusFilter = "pending" | "approved" | "rejected";

export type SubmitCookApplicationPayload = {
  fullName: string;
  mobileNumber: string;
  email: string;
  city: string;
  pincode: string;
  foodPreference: "vegetarian" | "non_vegetarian" | "both";
  foodReferences: string[];
  availableDays: string[];
  availabilityMode: "shared";
  availabilityByDay: Record<string, { from: string; until: string }>;
};

export function submitCookApplication(
  payload: SubmitCookApplicationPayload,
  signal?: AbortSignal,
): Promise<ApplicationSubmitResult> {
  return apiRequest<ApplicationSubmitResult>("/applications/cook", {
    method: "POST",
    body: payload,
    signal,
  });
}

export type SubmitDeliveryPartnerApplicationPayload = {
  fullName: string;
  mobileNumber: string;
  email: string;
  city: string;
  pincode: string;
  ownsVehicle: boolean;
  vehicleType?: "bike" | "car" | "auto" | "other";
  vehicleRegistrationNumber?: string;
  otherVehicleDescription?: string;
  availableDaysMode: "all_days" | "weekdays" | "weekends" | "choose_days";
  availableDays: string[];
  workingHoursMode: "full_app" | "custom";
  availableFrom: string;
  availableUntil: string;
};

export function submitDeliveryPartnerApplication(
  payload: SubmitDeliveryPartnerApplicationPayload,
  signal?: AbortSignal,
): Promise<ApplicationSubmitResult> {
  return apiRequest<ApplicationSubmitResult>("/applications/delivery-partner", {
    method: "POST",
    body: payload,
    signal,
  });
}

export type AdminCookApplicationListItem = {
  id: string;
  application_id: string;
  status: ApplicationStatusFilter;
  full_name: string;
  mobile_number: string;
  email: string;
  city: string;
  food_preference: string;
  created_at: string;
  reviewed_at: string | null;
};

export type AdminDeliveryPartnerApplicationListItem = {
  id: string;
  applicationId: string;
  status: ApplicationStatusFilter;
  fullName: string;
  mobileNumber: string;
  email: string;
  city: string;
  workPreference: string | null;
  createdAt: string;
  reviewedAt: string | null;
};

export function listAdminCookApplications(
  status?: ApplicationStatusFilter,
  signal?: AbortSignal,
): Promise<AdminCookApplicationListItem[]> {
  const search = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<AdminCookApplicationListItem[]>(
    `/applications/admin/cook${search}`,
    { method: "GET", auth: true, signal },
  );
}

export function listAdminDeliveryPartnerApplications(
  status?: ApplicationStatusFilter,
  signal?: AbortSignal,
): Promise<AdminDeliveryPartnerApplicationListItem[]> {
  const search = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<AdminDeliveryPartnerApplicationListItem[]>(
    `/applications/admin/delivery-partner${search}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminCookApplication(id: string, signal?: AbortSignal) {
  return apiRequest<Record<string, unknown>>(
    `/applications/admin/cook/${encodeURIComponent(id)}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminDeliveryPartnerApplication(id: string, signal?: AbortSignal) {
  return apiRequest<Record<string, unknown>>(
    `/applications/admin/delivery-partner/${encodeURIComponent(id)}`,
    { method: "GET", auth: true, signal },
  );
}

export function reviewAdminCookApplication(
  id: string,
  body: { status: "approved" | "rejected"; reviewNotes?: string },
): Promise<{ id: string; applicationId: string; status: string; reviewedAt: string }> {
  return apiRequest(`/applications/admin/cook/${encodeURIComponent(id)}`, {
    method: "PATCH",
    auth: true,
    body,
  });
}

export function reviewAdminDeliveryPartnerApplication(
  id: string,
  body: { status: "approved" | "rejected"; reviewNotes?: string },
): Promise<{ id: string; applicationId: string; status: string; reviewedAt: string }> {
  return apiRequest(`/applications/admin/delivery-partner/${encodeURIComponent(id)}`, {
    method: "PATCH",
    auth: true,
    body,
  });
}

export type AdminSession = {
  roleCodes: string[];
  permissions: string[];
  profile: AuthProfile;
};

export type AdminAuditCategory =
  | "all"
  | "login_security"
  | "user_management"
  | "order_activities";

export type AdminAuditStatus = "success" | "failed";

export type AdminAuditLogItem = {
  id: string;
  actorProfileId: string | null;
  adminName: string | null;
  action: string;
  module: string;
  description: string;
  occurredAt: string;
  status: AdminAuditStatus;
};

export type AdminAuditLogsResponse = {
  items: AdminAuditLogItem[];
  page: number;
  pageSize: number;
  total: number;
  kpis: {
    totalActivities: number;
    loginActivities: number;
    updateActivities: number;
    failedActions: number;
  };
};

export type AdminAuditLogsQuery = {
  category: AdminAuditCategory;
  adminName?: string;
  activity?: string;
  module?: string;
  status?: AdminAuditStatus;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
};

export type AdminNotificationCategory =
  | "orders"
  | "home_chefs"
  | "delivery_partners"
  | "customers"
  | "payment"
  | "system_updates";

export type AdminNotificationPriority = "normal" | "important";
export type AdminNotificationReadStatus = "read" | "unread";

export type AdminNotificationRecipient = {
  id: string;
  name: string | null;
  roleCodes: string[];
};

export type AdminNotification = {
  id: string;
  title: string;
  description: string;
  category: AdminNotificationCategory | null;
  sourceCategory:
    | "order_updates"
    | "offers_promotions"
    | "nearby_home_cooks"
    | "general_updates";
  priority: AdminNotificationPriority;
  iconType: string | null;
  actionUrl: string | null;
  metadata: Record<string, unknown>;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  archivedAt: string | null;
  recipient: AdminNotificationRecipient;
};

export type AdminNotificationsKpis = {
  total: number;
  unread: number;
  read: number;
  important: number;
};

export type AdminNotificationsResponse = {
  items: AdminNotification[];
  page: number;
  pageSize: number;
  total: number;
  kpis: AdminNotificationsKpis;
};

export type AdminNotificationsQuery = {
  category?: "all" | AdminNotificationCategory;
  readStatus?: AdminNotificationReadStatus;
  priority?: AdminNotificationPriority;
  search?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
};

export type AdminNotificationArchiveResult = {
  id: string;
  archived: true;
  archivedAt: string;
};

export type AdminOrderStatusCounts = {
  placed: number;
  confirmed: number;
  preparing: number;
  ready_for_pickup: number;
  completed: number;
  cancelled: number;
};

export type AdminDashboard = {
  generatedAt: string;
  metrics: {
    totalOrders: number;
    todayOrders: number;
    pendingOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    failedPayments: number;
    activeDeliveryPartners: number;
    totalRevenue: number;
    listedKitchens: number;
    registeredCustomers: number;
    pendingCookApplications: number;
    pendingDeliveryApplications: number;
    unassignedOrders: number;
    orderStatusCounts: AdminOrderStatusCounts;
  };
  notes: {
    kitchens: string;
    customers: string;
    revenue: string;
    confirmedStatus: string;
    activeDeliveryPartners: string;
    unassignedOrders: string;
  };
  salesOverview: Array<{
    date: string;
    orderCount: number;
    revenue: number;
  }>;
  recentOrders: Array<{
    id: string;
    orderNumber: string;
    status: string;
    paymentStatus: string;
    total: number;
    collectorName: string;
    kitchenName: string | null;
    pickupStopName: string | null;
    createdAt: string;
  }>;
  recentApplications: Array<{
    id: string;
    applicationId: string;
    type: "cook" | "delivery_partner";
    fullName: string;
    status: string;
    createdAt: string;
  }>;
};

export function getAdminSession(signal?: AbortSignal): Promise<AdminSession> {
  return apiRequest<AdminSession>("/admin/session", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function listAdminAuditLogs(
  query: AdminAuditLogsQuery,
  signal?: AbortSignal,
): Promise<AdminAuditLogsResponse> {
  const params = new URLSearchParams();
  params.set("category", query.category);
  params.set("page", String(query.page));
  params.set("pageSize", String(query.pageSize));
  for (const key of ["adminName", "activity", "module", "status", "from", "to"] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  return apiRequest<AdminAuditLogsResponse>(
    `/admin/audit-logs?${params.toString()}`,
    { method: "GET", auth: true, signal },
  );
}

export function listAdminNotifications(
  query: AdminNotificationsQuery,
  signal?: AbortSignal,
): Promise<AdminNotificationsResponse> {
  const params = new URLSearchParams();
  params.set("page", String(query.page));
  params.set("pageSize", String(query.pageSize));
  for (const key of [
    "category",
    "readStatus",
    "priority",
    "search",
    "from",
    "to",
  ] as const) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  return apiRequest<AdminNotificationsResponse>(
    `/admin/notifications?${params.toString()}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminNotification(
  notificationId: string,
  signal?: AbortSignal,
): Promise<AdminNotification> {
  return apiRequest<AdminNotification>(
    `/admin/notifications/${encodeURIComponent(notificationId)}`,
    { method: "GET", auth: true, signal },
  );
}

export function markAdminNotificationRead(
  notificationId: string,
): Promise<AdminNotification> {
  return apiRequest<AdminNotification>(
    `/admin/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: "PATCH", auth: true },
  );
}

export function archiveAdminNotification(
  notificationId: string,
): Promise<AdminNotificationArchiveResult> {
  return apiRequest<AdminNotificationArchiveResult>(
    `/admin/notifications/${encodeURIComponent(notificationId)}`,
    { method: "DELETE", auth: true },
  );
}

export type AdminGeneralSettings = {
  websiteName: string | null;
  businessEmail: string | null;
  contactNumber: string | null;
  businessAddress: string | null;
  updatedAt: string | null;
};

export type AdminAccountSettings = {
  id: string;
  fullName: string | null;
  email: string | null;
  mobileNumber: string | null;
};

export type AdminNotificationPreferences = {
  newOrderNotifications: boolean;
  homeChefUpdates: boolean;
  deliveryPartnerUpdates: boolean;
  paymentUpdates: boolean;
  customerUpdates: boolean;
  complaintsSupport: boolean;
  promotions: boolean;
  systemUpdates: boolean;
  updatedAt: string | null;
};

export type AdminDeliveryPreferences = {
  inAppNotifications: boolean;
  desktopBrowserNotifications: boolean;
  mobilePushNotifications: boolean;
  emailNotifications: boolean;
  updatedAt: string | null;
};

export type AdminSettingsAuditOutcome =
  | "persisted"
  | "not-persisted"
  | "unknown";

export type AdminSettingsUpdate<T> = {
  settings: T;
  auditOutcome: AdminSettingsAuditOutcome;
};

function updateAdminSettings<T>(
  path: string,
  body: object,
): Promise<AdminSettingsUpdate<T>> {
  let auditOutcome: AdminSettingsAuditOutcome = "unknown";
  return apiRequest<T>(path, {
    method: "PATCH",
    auth: true,
    body,
    onResponse: (response) => {
      const outcome = response.headers.get("X-Admin-Audit-Outcome");
      if (outcome === "persisted" || outcome === "not-persisted") {
        auditOutcome = outcome;
      }
    },
  }).then((settings) => ({ settings, auditOutcome }));
}

export function getAdminGeneralSettings(
  signal?: AbortSignal,
): Promise<AdminGeneralSettings> {
  return apiRequest<AdminGeneralSettings>("/admin/settings/general", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function updateAdminGeneralSettings(
  body: Partial<Omit<AdminGeneralSettings, "updatedAt">>,
): Promise<AdminSettingsUpdate<AdminGeneralSettings>> {
  return updateAdminSettings<AdminGeneralSettings>(
    "/admin/settings/general",
    body,
  );
}

export function getAdminAccountSettings(
  signal?: AbortSignal,
): Promise<AdminAccountSettings> {
  return apiRequest<AdminAccountSettings>("/admin/settings/account", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function updateAdminAccountName(
  fullName: string,
): Promise<AdminSettingsUpdate<AdminAccountSettings>> {
  return updateAdminSettings<AdminAccountSettings>(
    "/admin/settings/account",
    { fullName },
  );
}

export function getAdminNotificationPreferences(
  signal?: AbortSignal,
): Promise<AdminNotificationPreferences> {
  return apiRequest<AdminNotificationPreferences>(
    "/admin/settings/notification-preferences",
    { method: "GET", auth: true, signal },
  );
}

export function updateAdminNotificationPreferences(
  body: Partial<Omit<AdminNotificationPreferences, "updatedAt">>,
): Promise<AdminSettingsUpdate<AdminNotificationPreferences>> {
  return updateAdminSettings<AdminNotificationPreferences>(
    "/admin/settings/notification-preferences",
    body,
  );
}

export function getAdminDeliveryPreferences(
  signal?: AbortSignal,
): Promise<AdminDeliveryPreferences> {
  return apiRequest<AdminDeliveryPreferences>(
    "/admin/settings/delivery-preferences",
    { method: "GET", auth: true, signal },
  );
}

export function updateAdminDeliveryPreferences(
  body: Partial<Omit<AdminDeliveryPreferences, "updatedAt">>,
): Promise<AdminSettingsUpdate<AdminDeliveryPreferences>> {
  return updateAdminSettings<AdminDeliveryPreferences>(
    "/admin/settings/delivery-preferences",
    body,
  );
}

export function getAdminDashboard(signal?: AbortSignal): Promise<AdminDashboard> {
  return apiRequest<AdminDashboard>("/admin/dashboard", {
    method: "GET",
    auth: true,
    signal,
  });
}

export type AdminKitchenSortField = "created_at" | "name";
export type AdminKitchenSortOrder = "asc" | "desc";

export type AdminKitchenListItem = {
  id: string;
  kitchenName: string;
  cookId: string;
  chefName: string;
  isVerified: boolean;
  hasMenu: boolean;
  isVegetarian: boolean | null;
  rating: number | null;
  adminRating: number | null;
  reviewCount: number;
  fromPrice: number | null;
  photoUrl: string | null;
  createdAt: string;
  tagline: string | null;
  description: string | null;
  foodCategories: string[];
  availabilityStart: string | null;
  availabilityEnd: string | null;
  isActive: boolean;
  archivedAt: string | null;
  alreadyCreated?: boolean;
};

export type AdminKitchenStatus = {
  id: string;
  isActive: boolean;
  archivedAt: string | null;
};

export type AdminKitchenListResponse = {
  items: AdminKitchenListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminKitchenSortField;
  order: AdminKitchenSortOrder;
};

export type AdminKitchenListParams = {
  q?: string;
  verified?: boolean;
  page?: number;
  pageSize?: number;
  sort?: AdminKitchenSortField;
  order?: AdminKitchenSortOrder;
};

export function listAdminKitchens(
  params: AdminKitchenListParams = {},
  signal?: AbortSignal,
): Promise<AdminKitchenListResponse> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.verified === true) search.set("verified", "true");
  if (params.verified === false) search.set("verified", "false");
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  const qs = search.toString();
  return apiRequest<AdminKitchenListResponse>(
    `/admin/kitchens${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function setAdminKitchenActive(
  kitchenId: string,
  isActive: boolean,
  signal?: AbortSignal,
): Promise<AdminKitchenStatus> {
  return apiRequest<AdminKitchenStatus>(
    `/admin/kitchens/${encodeURIComponent(kitchenId)}/status`,
    {
      method: "PATCH",
      auth: true,
      body: { isActive },
      signal,
    },
  );
}

export type AdminCookOfferType = "meals-snacks" | "snacks";

export type CreateAdminKitchenMealBody = {
  name: string;
  description?: string;
  price: number;
  categoryCode: "meals" | "breakfast" | "snacks";
  isVegetarian: boolean;
  /** Server-issued upload token for a photo uploaded via /admin/kitchens/upload-photo. */
  photoUploadToken?: string;
};

export type CreateAdminKitchenBody = {
  kitchenName: string;
  chefName: string;
  tagline?: string;
  description?: string;
  blurb?: string;
  offerLabel?: string;
  offerType?: AdminCookOfferType;
  fromPrice?: number;
  rating?: number;
  reviewCount?: number;
  /** Server-issued upload token for a photo uploaded via /admin/kitchens/upload-photo. */
  photoUploadToken?: string;
  isVegetarian?: boolean | null;
  foodCategories?: string[];
  availabilityStart?: string;
  availabilityEnd?: string;
  meals?: CreateAdminKitchenMealBody[];
};

export function createAdminKitchen(
  body: CreateAdminKitchenBody,
  signal?: AbortSignal,
): Promise<AdminKitchenListItem> {
  return apiRequest<AdminKitchenListItem>("/admin/kitchens", {
    method: "POST",
    auth: true,
    body,
    signal,
  });
}

export type UpdateAdminKitchenBody = {
  adminRating: number | null;
  /** Server-issued token from /admin/kitchens/upload-photo. */
  photoUploadToken?: string;
};

export function updateAdminKitchen(
  kitchenId: string,
  body: UpdateAdminKitchenBody,
  signal?: AbortSignal,
): Promise<AdminKitchenListItem> {
  return apiRequest<AdminKitchenListItem>(
    `/admin/kitchens/${encodeURIComponent(kitchenId)}`,
    {
      method: "PATCH",
      auth: true,
      body,
      signal,
    },
  );
}

export type DeleteAdminKitchenResponse = {
  action: "archived" | "deleted";
  kitchenId: string;
  kitchenName: string;
};

export function deleteAdminKitchen(
  kitchenId: string,
  signal?: AbortSignal,
): Promise<DeleteAdminKitchenResponse> {
  return apiRequest<DeleteAdminKitchenResponse>(
    `/admin/kitchens/${encodeURIComponent(kitchenId)}`,
    { method: "DELETE", auth: true, signal },
  );
}

export type AdminKitchenPhotoUploadResult = {
  photoUrl: string;
  storagePath: string;
  bucket: string;
  uploadToken: string;
  expiresAt: string;
};

/**
 * Multipart upload to POST /admin/kitchens/upload-photo.
 * Does not set Content-Type so the browser supplies the multipart boundary.
 * Never sends or receives service-role credentials.
 */
export async function uploadAdminKitchenPhoto(
  file: File,
  signal?: AbortSignal,
): Promise<AdminKitchenPhotoUploadResult> {
  const form = new FormData();
  form.append("file", file);

  const headers = new Headers();
  const token = getAccessToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let response: Response;
  try {
    response = await fetch(buildUrl("/admin/kitchens/upload-photo"), {
      method: "POST",
      headers,
      body: form,
      signal,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Network request failed";
    throw new ApiError(`Unable to reach the API: ${message}`, 0, error);
  }

  if (!response.ok) {
    const { message, details } = await parseErrorMessage(response);
    throw new ApiError(message, response.status, details);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new ApiError(
      `Expected JSON response but received "${contentType || "unknown"}"`,
      response.status,
    );
  }

  return (await response.json()) as AdminKitchenPhotoUploadResult;
}

export type AdminKitchenPhotoCleanupOutcome =
  | "cleaned"
  | "retryable"
  | "unknown";

export type AdminKitchenPhotoCleanupResult = {
  cleaned: boolean;
  retryable?: boolean;
  /**
   * cleaned: backend confirmed deletion/absence.
   * retryable: backend confirmed cleanup intent is durably recorded but storage deletion is not confirmed.
   * unknown: request failed before a server response was received; do not assume cleanup intent was recorded.
   */
  outcome: AdminKitchenPhotoCleanupOutcome;
};

export type AdminKitchenPhotoCleanupRetryResult = {
  recovered: number;
  processed: number;
  cleaned: number;
  retryableFailures: number;
  items: Array<{ storagePath: string; status: "cleaned" | "retryable" }>;
};

export async function cleanupAdminKitchenPhoto(
  uploadToken: string,
  signal?: AbortSignal,
): Promise<AdminKitchenPhotoCleanupResult> {
  try {
    const result = await apiRequest<{ cleaned: boolean; retryable?: boolean }>(
      "/admin/kitchens/upload-photo/cleanup",
      {
        method: "POST",
        auth: true,
        body: { uploadToken },
        signal,
      },
    );
    if (result.cleaned) {
      return { cleaned: true, outcome: "cleaned" };
    }
    return {
      cleaned: false,
      retryable: result.retryable !== false,
      outcome: "retryable",
    };
  } catch (error) {
    // Distinguish network/pre-response failures (unknown) from server-confirmed
    // retryable cleanup. Any HTTP error response means the server was reached, but
    // this helper cannot prove intent was durably recorded from that error alone.
    if (error instanceof ApiError && error.status === 0) {
      return { cleaned: false, retryable: true, outcome: "unknown" };
    }
    return { cleaned: false, retryable: true, outcome: "unknown" };
  }
}

/** Protected/manual retry for durable pending cleanup records (admin-only). */
export function retryPendingAdminKitchenPhotoCleanup(
  signal?: AbortSignal,
): Promise<AdminKitchenPhotoCleanupRetryResult> {
  return apiRequest<AdminKitchenPhotoCleanupRetryResult>(
    "/admin/kitchens/upload-photo/retry-pending-cleanup",
    { method: "POST", auth: true, signal },
  );
}

/** Food / Menu Phase 1 */
export type AdminFoodCategoryCode = "meals" | "breakfast" | "snacks";
export type AdminFoodSpiceLevel = "Mild" | "Medium" | "Hot";
export type AdminFoodMenuSortField = "created_at" | "name" | "price";
export type AdminFoodMenuSortOrder = "asc" | "desc";

export type AdminFoodMenuMetrics = {
  totalFoodItems: number;
  availableItems: number;
  outOfStock: number;
  pendingApproval: null;
  pendingApprovalNote: string;
};

export type AdminFoodCategory = {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
};

export type AdminFoodItemListItem = {
  id: string;
  code: string | null;
  name: string;
  description: string | null;
  price: number;
  spiceLevel: string | null;
  isAvailable: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  category: AdminFoodCategory | null;
  kitchenId: string;
  kitchenName: string;
  cookId: string;
  chefName: string;
  imageUrl: string | null;
};

export type AdminFoodItemListResponse = {
  items: AdminFoodItemListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type AdminFoodItemDetail = AdminFoodItemListItem & {
  allergens: string[];
  tags: string[];
  ingredients: string[];
  images: Array<{
    id: string;
    url: string;
    imageKind: string;
    label: string | null;
    sortOrder: number;
  }>;
};

export type AdminFoodItemListParams = {
  q?: string;
  kitchenId?: string;
  categoryCode?: AdminFoodCategoryCode;
  available?: boolean;
  page?: number;
  pageSize?: number;
  sort?: AdminFoodMenuSortField;
  order?: AdminFoodMenuSortOrder;
};

export type UpdateAdminFoodItemBody = {
  name?: string;
  description?: string | null;
  price?: number;
  categoryId?: string;
  spiceLevel?: AdminFoodSpiceLevel | null;
};

function foodMenuSearchParams(params: AdminFoodItemListParams): string {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.kitchenId) search.set("kitchenId", params.kitchenId);
  if (params.categoryCode) search.set("categoryCode", params.categoryCode);
  if (params.available === true) search.set("available", "true");
  if (params.available === false) search.set("available", "false");
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  return search.toString();
}

export function getAdminFoodMenuMetrics(
  signal?: AbortSignal,
): Promise<AdminFoodMenuMetrics> {
  return apiRequest<AdminFoodMenuMetrics>("/admin/food-menu/metrics", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function listAdminFoodCategories(
  signal?: AbortSignal,
): Promise<AdminFoodCategory[]> {
  return apiRequest<AdminFoodCategory[]>("/admin/food-menu/categories", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function listAdminFoodItems(
  params: AdminFoodItemListParams = {},
  signal?: AbortSignal,
): Promise<AdminFoodItemListResponse> {
  const qs = foodMenuSearchParams(params);
  return apiRequest<AdminFoodItemListResponse>(
    `/admin/food-menu/items${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminFoodItem(
  id: string,
  signal?: AbortSignal,
): Promise<AdminFoodItemDetail> {
  return apiRequest<AdminFoodItemDetail>(
    `/admin/food-menu/items/${encodeURIComponent(id)}`,
    { method: "GET", auth: true, signal },
  );
}

export function updateAdminFoodItem(
  id: string,
  body: UpdateAdminFoodItemBody,
  signal?: AbortSignal,
): Promise<AdminFoodItemDetail> {
  return apiRequest<AdminFoodItemDetail>(
    `/admin/food-menu/items/${encodeURIComponent(id)}`,
    { method: "PATCH", auth: true, body, signal },
  );
}

export function markAdminFoodOutOfStock(
  id: string,
  signal?: AbortSignal,
): Promise<AdminFoodItemDetail> {
  return apiRequest<AdminFoodItemDetail>(
    `/admin/food-menu/items/${encodeURIComponent(id)}/out-of-stock`,
    { method: "POST", auth: true, signal },
  );
}

export function restoreAdminFoodAvailability(
  id: string,
  signal?: AbortSignal,
): Promise<AdminFoodItemDetail> {
  return apiRequest<AdminFoodItemDetail>(
    `/admin/food-menu/items/${encodeURIComponent(id)}/restore`,
    { method: "POST", auth: true, signal },
  );
}

export function deleteAdminFoodItem(
  id: string,
  signal?: AbortSignal,
): Promise<{ id: string; deleted: true }> {
  return apiRequest<{ id: string; deleted: true }>(
    `/admin/food-menu/items/${encodeURIComponent(id)}`,
    { method: "DELETE", auth: true, signal },
  );
}

/** Admin Analytics */
export type AdminAnalyticsMetrics = {
  totalOrders: number;
  grossPaidRevenue: number;
  totalCustomers: number;
  totalHomeChefs: number;
  totalRiders: number;
  currency: string;
  timezone: string;
};

export type AdminAnalyticsDayPoint = { date: string; value: number };
export type AdminAnalyticsNamedCount = {
  id: string;
  label: string;
  count: number;
};

export type AdminAnalyticsRangeParams = { from: string; to: string };

export type AdminAnalyticsOverview = {
  from: string;
  to: string;
  timezone: string;
  ordersOverTime: AdminAnalyticsDayPoint[];
  revenueOverTime: AdminAnalyticsDayPoint[];
  orderStatusDistribution: AdminAnalyticsNamedCount[];
};

export type AdminAnalyticsRevenue = {
  from: string;
  to: string;
  timezone: string;
  grossPaidRevenueOverTime: AdminAnalyticsDayPoint[];
  paymentStatusDistribution: AdminAnalyticsNamedCount[];
  grossPaidRevenueTotal: number;
  currency: string;
};

export type AdminAnalyticsChefs = {
  from: string;
  to: string;
  timezone: string;
  ordersByChef: AdminAnalyticsNamedCount[];
  topChefsByOrderVolume: AdminAnalyticsNamedCount[];
  verificationDistribution: AdminAnalyticsNamedCount[];
};

export type AdminAnalyticsRiders = {
  timezone: string;
  activeAssignmentsByRider: AdminAnalyticsNamedCount[];
  accountStatusDistribution: AdminAnalyticsNamedCount[];
};

export type AdminAnalyticsCustomers = {
  from: string;
  to: string;
  timezone: string;
  registrationsOverTime: AdminAnalyticsDayPoint[];
  orderFrequencyDistribution: AdminAnalyticsNamedCount[];
  topCustomersByCompletedOrders: Array<{
    id: string;
    label: string;
    completedOrders: number;
  }>;
};

function analyticsRangeQs(params: AdminAnalyticsRangeParams): string {
  const search = new URLSearchParams();
  search.set("from", params.from);
  search.set("to", params.to);
  return search.toString();
}

export function getAdminAnalyticsMetrics(
  signal?: AbortSignal,
): Promise<AdminAnalyticsMetrics> {
  return apiRequest<AdminAnalyticsMetrics>("/admin/analytics/metrics", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function getAdminAnalyticsOverview(
  params: AdminAnalyticsRangeParams,
  signal?: AbortSignal,
): Promise<AdminAnalyticsOverview> {
  const qs = analyticsRangeQs(params);
  return apiRequest<AdminAnalyticsOverview>(
    `/admin/analytics/overview?${qs}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminAnalyticsRevenue(
  params: AdminAnalyticsRangeParams,
  signal?: AbortSignal,
): Promise<AdminAnalyticsRevenue> {
  const qs = analyticsRangeQs(params);
  return apiRequest<AdminAnalyticsRevenue>(
    `/admin/analytics/revenue?${qs}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminAnalyticsChefs(
  params: AdminAnalyticsRangeParams,
  signal?: AbortSignal,
): Promise<AdminAnalyticsChefs> {
  const qs = analyticsRangeQs(params);
  return apiRequest<AdminAnalyticsChefs>(`/admin/analytics/chefs?${qs}`, {
    method: "GET",
    auth: true,
    signal,
  });
}

export function getAdminAnalyticsRiders(
  signal?: AbortSignal,
): Promise<AdminAnalyticsRiders> {
  return apiRequest<AdminAnalyticsRiders>("/admin/analytics/riders", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function getAdminAnalyticsCustomers(
  params: AdminAnalyticsRangeParams,
  signal?: AbortSignal,
): Promise<AdminAnalyticsCustomers> {
  const qs = analyticsRangeQs(params);
  return apiRequest<AdminAnalyticsCustomers>(
    `/admin/analytics/customers?${qs}`,
    { method: "GET", auth: true, signal },
  );
}

export type AdminCustomerSortField = "created_at" | "full_name";

export type AdminCustomerSortOrder = "asc" | "desc";

export type AdminCustomerListItem = {
  id: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
  createdAt: string;
  totalOrders: number;
  completedOrders: number;
  lastOrderAt: string | null;
};

export type AdminCustomerListResponse = {
  items: AdminCustomerListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminCustomerSortField;
  order: AdminCustomerSortOrder;
};

export type AdminCustomerListParams = {
  name?: string;
  phone?: string;
  registeredFrom?: string;
  registeredTo?: string;
  lastOrderFrom?: string;
  lastOrderTo?: string;
  minCompletedOrders?: number;
  page?: number;
  pageSize?: number;
  sort?: AdminCustomerSortField;
  order?: AdminCustomerSortOrder;
};

export type AdminCustomerRecentOrder = {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  total: number;
  currency: string;
  pickupStopName: string | null;
  kitchenName: string | null;
  createdAt: string;
};

export type AdminCustomerDetail = {
  id: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
  createdAt: string;
  orderSummary: {
    totalOrders: number;
    completedOrders: number;
    lastOrderAt: string | null;
  };
  recentOrders: AdminCustomerRecentOrder[];
};

export function listAdminCustomers(
  params: AdminCustomerListParams = {},
  signal?: AbortSignal,
): Promise<AdminCustomerListResponse> {
  const search = new URLSearchParams();
  if (params.name?.trim()) search.set("name", params.name.trim());
  if (params.phone?.trim()) search.set("phone", params.phone.trim());
  if (params.registeredFrom) search.set("registeredFrom", params.registeredFrom);
  if (params.registeredTo) search.set("registeredTo", params.registeredTo);
  if (params.lastOrderFrom) search.set("lastOrderFrom", params.lastOrderFrom);
  if (params.lastOrderTo) search.set("lastOrderTo", params.lastOrderTo);
  if (params.minCompletedOrders != null) {
    search.set("minCompletedOrders", String(params.minCompletedOrders));
  }
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  const qs = search.toString();
  return apiRequest<AdminCustomerListResponse>(
    `/admin/customers${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminCustomer(
  id: string,
  signal?: AbortSignal,
): Promise<AdminCustomerDetail> {
  return apiRequest<AdminCustomerDetail>(
    `/admin/customers/${encodeURIComponent(id)}`,
    { method: "GET", auth: true, signal },
  );
}

export type AdminDeliveryPartnerAccountStatus =
  | "active"
  | "inactive"
  | "suspended";

export type AdminDeliveryPartnerSortField =
  | "created_at"
  | "display_name"
  | "status";

export type AdminDeliveryPartnerSortOrder = "asc" | "desc";

export type AdminDeliveryPartnerCurrentDelivery = {
  assignmentId: string;
  orderId: string;
  orderNumber: string | null;
};

export type AdminDeliveryPartnerListItem = {
  id: string;
  displayName: string;
  status: AdminDeliveryPartnerAccountStatus;
  phone: string | null;
  createdAt: string;
  currentDelivery: AdminDeliveryPartnerCurrentDelivery | null;
};

export type AdminDeliveryPartnerListResponse = {
  items: AdminDeliveryPartnerListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminDeliveryPartnerSortField;
  order: AdminDeliveryPartnerSortOrder;
};

export type AdminDeliveryPartnerListParams = {
  q?: string;
  status?: AdminDeliveryPartnerAccountStatus;
  currentlyDelivering?: boolean;
  page?: number;
  pageSize?: number;
  sort?: AdminDeliveryPartnerSortField;
  order?: AdminDeliveryPartnerSortOrder;
};

export function listAdminDeliveryPartners(
  params: AdminDeliveryPartnerListParams = {},
  signal?: AbortSignal,
): Promise<AdminDeliveryPartnerListResponse> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.status) search.set("status", params.status);
  if (params.currentlyDelivering === true) {
    search.set("currentlyDelivering", "true");
  }
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  const qs = search.toString();
  return apiRequest<AdminDeliveryPartnerListResponse>(
    `/admin/delivery-partners${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export type CreateAdminDeliveryPartnerBody = {
  displayName: string;
  phone: string;
  status?: AdminDeliveryPartnerAccountStatus;
};

export function createAdminDeliveryPartner(
  body: CreateAdminDeliveryPartnerBody,
  signal?: AbortSignal,
): Promise<AdminDeliveryPartnerListItem> {
  return apiRequest<AdminDeliveryPartnerListItem>("/admin/delivery-partners", {
    method: "POST",
    auth: true,
    body,
    signal,
  });
}

export type AdminOrderStatus =
  | "placed"
  | "confirmed"
  | "preparing"
  | "ready_for_pickup"
  | "completed"
  | "cancelled";

export type AdminPaymentStatus = "pending" | "paid" | "failed" | "refunded";

export type AdminPaymentMethodFilter =
  | "cash_on_delivery"
  | "phonepe"
  | "google_pay"
  | "paytm"
  | "upi"
  | "net_banking"
  | "card"
  | "unknown";

export type AdminOrderSortField =
  | "created_at"
  | "updated_at"
  | "total"
  | "order_number"
  | "status"
  | "payment_status"
  | "priority"
  | "priority_medium";

export type AdminOrderSortOrder = "asc" | "desc";

export type AdminOrderPriority = "high" | "medium" | "low";

export type AdminOrderCustomer = {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminOrderItem = {
  id: string;
  dishId: string | null;
  dishCode: string;
  dishName: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
};

export type AdminOrderListItem = {
  id: string;
  orderNumber: string;
  status: AdminOrderStatus;
  paymentStatus: AdminPaymentStatus;
  /** Waiting-time priority; null for completed/cancelled. */
  priority: AdminOrderPriority | null;
  paymentProvider: "cashfree" | null;
  paymentMethod: string | null;
  total: number;
  currency: string;
  collectorName: string;
  kitchenId: string;
  kitchenName: string | null;
  pickupStopName: string;
  journeyFrom?: string | null;
  journeyTo?: string | null;
  busNumber?: string | null;
  customer: AdminOrderCustomer | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminOrderDetail = {
  id: string;
  orderNumber: string;
  status: AdminOrderStatus;
  paymentStatus: AdminPaymentStatus;
  priority: AdminOrderPriority | null;
  paymentProvider: "cashfree" | null;
  paymentMethod: string | null;
  paymentCollectedAt: string | null;
  paymentCollectedBy: string | null;
  paymentCollectionSource: "rider" | "admin" | null;
  collectorName: string;
  collectorPhone: string;
  collectionPoint: string | null;
  kitchenNote: string | null;
  pickupNote: string | null;
  kitchenId: string;
  kitchenName: string | null;
  pickupStopName: string;
  pickupTime: string | null;
  journeyFrom: string | null;
  journeyTo: string | null;
  journeyDate: string | null;
  busNumber: string | null;
  seatNumber: string | null;
  subtotal: number;
  pickupServiceFee: number;
  taxAmount: number;
  total: number;
  currency: string;
  items: AdminOrderItem[];
  itemCount: number;
  customer: AdminOrderCustomer | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminOrderListResponse = {
  items: AdminOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminOrderSortField;
  order: AdminOrderSortOrder;
};

export type AdminOrderListParams = {
  q?: string;
  /** Partial match on journey_from / journey_to snapshots. */
  journey?: string;
  /** Partial match on orders.bus_number snapshot. */
  busNumber?: string;
  status?: AdminOrderStatus;
  paymentStatus?: AdminPaymentStatus;
  paymentMethod?: AdminPaymentMethodFilter;
  from?: string;
  to?: string;
  /** Orders with no active delivery partner assignment. */
  unassigned?: boolean;
  page?: number;
  pageSize?: number;
  sort?: AdminOrderSortField;
  order?: AdminOrderSortOrder;
};

export function listAdminOrders(
  params: AdminOrderListParams = {},
  signal?: AbortSignal,
): Promise<AdminOrderListResponse> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.journey?.trim()) search.set("journey", params.journey.trim());
  if (params.busNumber?.trim()) search.set("busNumber", params.busNumber.trim());
  if (params.status) search.set("status", params.status);
  if (params.paymentStatus) search.set("paymentStatus", params.paymentStatus);
  if (params.paymentMethod) search.set("paymentMethod", params.paymentMethod);
  if (params.from) search.set("from", params.from);
  if (params.to) search.set("to", params.to);
  if (params.unassigned === true) search.set("unassigned", "true");
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  const qs = search.toString();
  return apiRequest<AdminOrderListResponse>(
    `/admin/orders${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminOrder(
  orderId: string,
  signal?: AbortSignal,
): Promise<AdminOrderDetail> {
  return apiRequest<AdminOrderDetail>(
    `/admin/orders/${encodeURIComponent(orderId)}`,
    { method: "GET", auth: true, signal },
  );
}

export function confirmAdminCodCollection(
  orderId: string,
): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(
    `/admin/orders/${encodeURIComponent(orderId)}/collect-cod`,
    { method: "POST", auth: true },
  );
}

export type AdminOrderCompletion = {
  orderId: string;
  status: "completed";
  completedAt: string | null;
  completedBy: string | null;
  alreadyCompleted: boolean;
};

export function completeAdminOrder(
  orderId: string,
): Promise<AdminOrderCompletion> {
  return apiRequest<AdminOrderCompletion>(
    `/admin/orders/${encodeURIComponent(orderId)}/complete`,
    { method: "POST", auth: true },
  );
}

export type AdminPromotionStatus =
  | "active"
  | "scheduled"
  | "expired"
  | "draft"
  | "archived";

export type AdminPromotion = {
  id: string;
  name: string;
  description: string | null;
  promotionType: "coupon" | "automatic";
  couponCode: string | null;
  couponCodeHistory: Array<{
    code: string;
    createdAt: string;
    retiredAt: string | null;
  }>;
  discountType: "percentage" | "fixed_amount";
  discountValue: number;
  maximumDiscountCap: number | null;
  targetAudience: "all" | "new" | "existing";
  startsAt: string;
  endsAt: string;
  isEnabled: boolean;
  overallUsageLimit: number | null;
  perCustomerUsageLimit: number | null;
  archivedAt: string | null;
  status: AdminPromotionStatus;
  createdAt: string;
  updatedAt: string;
};

export type AdminPromotionInput = Pick<
  AdminPromotion,
  | "name"
  | "description"
  | "promotionType"
  | "couponCode"
  | "discountType"
  | "discountValue"
  | "maximumDiscountCap"
  | "targetAudience"
  | "startsAt"
  | "endsAt"
  | "isEnabled"
  | "overallUsageLimit"
  | "perCustomerUsageLimit"
>;

export type AdminPromotionListParams = {
  search?: string;
  status?: "all" | AdminPromotionStatus;
  promotionType?: AdminPromotion["promotionType"];
  discountType?: AdminPromotion["discountType"];
  targetAudience?: AdminPromotion["targetAudience"];
  includeArchived?: boolean;
  page?: number;
  pageSize?: number;
};

export type AdminPromotionListResponse = {
  items: AdminPromotion[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type AdminPromotionMetrics = {
  total: number;
  active: number;
  scheduled: number;
  expired: number;
};

function adminPromotionSearchParams(
  params: AdminPromotionListParams,
): string {
  const search = new URLSearchParams();
  if (params.search?.trim()) search.set("search", params.search.trim());
  if (params.status) search.set("status", params.status);
  if (params.promotionType) search.set("promotionType", params.promotionType);
  if (params.discountType) search.set("discountType", params.discountType);
  if (params.targetAudience) search.set("targetAudience", params.targetAudience);
  if (params.includeArchived) search.set("includeArchived", "true");
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  return search.toString();
}

export function getAdminPromotionMetrics(
  signal?: AbortSignal,
): Promise<AdminPromotionMetrics> {
  return apiRequest<AdminPromotionMetrics>("/admin/promotions/metrics", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function listAdminPromotions(
  params: AdminPromotionListParams = {},
  signal?: AbortSignal,
): Promise<AdminPromotionListResponse> {
  const query = adminPromotionSearchParams(params);
  return apiRequest<AdminPromotionListResponse>(
    `/admin/promotions${query ? `?${query}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function createAdminPromotion(
  input: AdminPromotionInput,
): Promise<AdminPromotion> {
  return apiRequest<AdminPromotion>("/admin/promotions", {
    method: "POST",
    body: input,
    auth: true,
  });
}

export function updateAdminPromotion(
  promotionId: string,
  input: Partial<AdminPromotionInput>,
): Promise<AdminPromotion> {
  return apiRequest<AdminPromotion>(
    `/admin/promotions/${encodeURIComponent(promotionId)}`,
    { method: "PATCH", body: input, auth: true },
  );
}

export function enableAdminPromotion(
  promotionId: string,
): Promise<AdminPromotion> {
  return apiRequest<AdminPromotion>(
    `/admin/promotions/${encodeURIComponent(promotionId)}/enable`,
    { method: "POST", auth: true },
  );
}

export function disableAdminPromotion(
  promotionId: string,
): Promise<AdminPromotion> {
  return apiRequest<AdminPromotion>(
    `/admin/promotions/${encodeURIComponent(promotionId)}/disable`,
    { method: "POST", auth: true },
  );
}

export function archiveAdminPromotion(
  promotionId: string,
): Promise<AdminPromotion> {
  return apiRequest<AdminPromotion>(
    `/admin/promotions/${encodeURIComponent(promotionId)}/archive`,
    { method: "POST", auth: true },
  );
}

export type AdminFinancePaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export type AdminFinanceMetrics = {
  month: string | null;
  from: string | null;
  to: string | null;
  timezone: "Asia/Kolkata";
  paidGmv: number;
  paidTransactions: number;
  pendingPayments: number;
  failedPayments: number;
  currency: "INR";
};

export type AdminFinanceCustomer = {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminFinanceTransaction = {
  id: string;
  orderNumber: string;
  paymentStatus: AdminFinancePaymentStatus;
  paymentProvider: "cashfree" | null;
  total: number;
  currency: string;
  kitchenId: string;
  kitchenName: string | null;
  customer: AdminFinanceCustomer | null;
  paymentDate: string;
  createdAt: string;
};

export type AdminFinanceTransactionDetail = AdminFinanceTransaction & {
  cashfreeOrderId: string | null;
  cashfreePaymentId: string | null;
  paymentVerifiedAt: string | null;
};

export type AdminFinanceTransactionListResponse = {
  items: AdminFinanceTransaction[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: string;
  order: "asc" | "desc";
  month: string | null;
  from: string | null;
  to: string | null;
};

export type AdminFinanceListParams = {
  month?: string;
  from?: string;
  to?: string;
  q?: string;
  paymentStatus?: AdminFinancePaymentStatus;
  page?: number;
  pageSize?: number;
  sort?: string;
  order?: "asc" | "desc";
};

function financeSearchParams(params: AdminFinanceListParams): string {
  const search = new URLSearchParams();
  if (params.from && params.to) {
    search.set("from", params.from);
    search.set("to", params.to);
  } else if (params.month) {
    search.set("month", params.month);
  }
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.paymentStatus) search.set("paymentStatus", params.paymentStatus);
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  return search.toString();
}

export function getAdminFinanceMetrics(
  params: Pick<AdminFinanceListParams, "month" | "from" | "to"> = {},
  signal?: AbortSignal,
): Promise<AdminFinanceMetrics> {
  const search = new URLSearchParams();
  if (params.from && params.to) {
    search.set("from", params.from);
    search.set("to", params.to);
  } else if (params.month) {
    search.set("month", params.month);
  }
  const qs = search.toString();
  return apiRequest<AdminFinanceMetrics>(
    `/admin/finance/metrics${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function listAdminFinanceTransactions(
  params: AdminFinanceListParams = {},
  signal?: AbortSignal,
): Promise<AdminFinanceTransactionListResponse> {
  const qs = financeSearchParams(params);
  return apiRequest<AdminFinanceTransactionListResponse>(
    `/admin/finance/transactions${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminFinanceTransaction(
  id: string,
  signal?: AbortSignal,
): Promise<AdminFinanceTransactionDetail> {
  return apiRequest<AdminFinanceTransactionDetail>(
    `/admin/finance/transactions/${encodeURIComponent(id)}`,
    { method: "GET", auth: true, signal },
  );
}

/** Downloads CSV for the current month + filters (not JSON). */
export async function exportAdminFinanceTransactionsCsv(
  params: AdminFinanceListParams = {},
  signal?: AbortSignal,
): Promise<{ blob: Blob; filename: string }> {
  const qs = financeSearchParams(params);
  const headers = new Headers();
  const token = getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(
      buildUrl(`/admin/finance/transactions/export${qs ? `?${qs}` : ""}`),
      { method: "GET", headers, signal },
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Network request failed";
    throw new ApiError(`Unable to reach the API: ${message}`, 0, error);
  }

  if (!response.ok) {
    const { message, details } = await parseErrorMessage(response);
    throw new ApiError(message, response.status, details);
  }

  const disposition = response.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/i.exec(disposition);
  const filename =
    match?.[1] ??
    `aahaa-finance-transactions-${params.month ?? "export"}.csv`;
  const blob = await response.blob();
  return { blob, filename };
}

export type AdminBusRouteStatus = "active" | "inactive";

export type AdminBusRouteSortField =
  | "created_at"
  | "name"
  | "bus_number"
  | "status";

export type AdminBusRouteSortOrder = "asc" | "desc";

export type AdminBusRouteLocation = {
  id: string;
  name: string;
  city: string | null;
  state: string;
  locationType: string;
};

export type AdminBusRouteListItem = {
  id: string;
  name: string;
  busNumber: string;
  status: AdminBusRouteStatus;
  fromLocation: AdminBusRouteLocation;
  toLocation: AdminBusRouteLocation;
  createdAt: string;
  updatedAt: string;
};

export type AdminBusRouteListResponse = {
  items: AdminBusRouteListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminBusRouteSortField;
  order: AdminBusRouteSortOrder;
};

export type AdminBusRouteMetrics = {
  totalRoutes: number;
  activeRoutes: number;
  inactiveRoutes: number;
  cancelledTrips: number;
};

export type AdminBusRouteListParams = {
  name?: string;
  busNumber?: string;
  status?: AdminBusRouteStatus;
  page?: number;
  pageSize?: number;
  sort?: AdminBusRouteSortField;
  order?: AdminBusRouteSortOrder;
};

export type AdminBusRouteUpsertBody = {
  name: string;
  fromLocationId: string;
  toLocationId: string;
  busNumber: string;
  status?: AdminBusRouteStatus;
};

export type AdminTripStatus =
  | "scheduled"
  | "active"
  | "cancelled"
  | "completed";

export type AdminTripSortField = "service_date" | "created_at" | "status";

export type AdminTripSortOrder = "asc" | "desc";

export type AdminTripListItem = {
  id: string;
  busRouteId: string;
  serviceDate: string;
  status: AdminTripStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  route: {
    id: string;
    name: string;
    busNumber: string;
    status: AdminBusRouteStatus;
  } | null;
};

export type AdminTripListResponse = {
  items: AdminTripListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sort: AdminTripSortField;
  order: AdminTripSortOrder;
};

export type AdminTripListParams = {
  busRouteId?: string;
  routeName?: string;
  busNumber?: string;
  status?: AdminTripStatus;
  serviceDateFrom?: string;
  serviceDateTo?: string;
  page?: number;
  pageSize?: number;
  sort?: AdminTripSortField;
  order?: AdminTripSortOrder;
};

export function getAdminBusRouteMetrics(
  signal?: AbortSignal,
): Promise<AdminBusRouteMetrics> {
  return apiRequest<AdminBusRouteMetrics>("/admin/bus-routes/metrics", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function listAdminBusRoutes(
  params: AdminBusRouteListParams = {},
  signal?: AbortSignal,
): Promise<AdminBusRouteListResponse> {
  const search = new URLSearchParams();
  if (params.name?.trim()) search.set("name", params.name.trim());
  if (params.busNumber?.trim()) search.set("busNumber", params.busNumber.trim());
  if (params.status) search.set("status", params.status);
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  const qs = search.toString();
  return apiRequest<AdminBusRouteListResponse>(
    `/admin/bus-routes${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function createAdminBusRoute(
  body: AdminBusRouteUpsertBody,
  signal?: AbortSignal,
): Promise<AdminBusRouteListItem> {
  return apiRequest<AdminBusRouteListItem>("/admin/bus-routes", {
    method: "POST",
    auth: true,
    body,
    signal,
  });
}

export function updateAdminBusRoute(
  id: string,
  body: Partial<AdminBusRouteUpsertBody>,
  signal?: AbortSignal,
): Promise<AdminBusRouteListItem> {
  return apiRequest<AdminBusRouteListItem>(
    `/admin/bus-routes/${encodeURIComponent(id)}`,
    { method: "PATCH", auth: true, body, signal },
  );
}

export function activateAdminBusRoute(
  id: string,
  signal?: AbortSignal,
): Promise<AdminBusRouteListItem> {
  return apiRequest<AdminBusRouteListItem>(
    `/admin/bus-routes/${encodeURIComponent(id)}/activate`,
    { method: "POST", auth: true, signal },
  );
}

export function deactivateAdminBusRoute(
  id: string,
  signal?: AbortSignal,
): Promise<AdminBusRouteListItem> {
  return apiRequest<AdminBusRouteListItem>(
    `/admin/bus-routes/${encodeURIComponent(id)}/deactivate`,
    { method: "POST", auth: true, signal },
  );
}

export function deleteAdminBusRoute(
  id: string,
  signal?: AbortSignal,
): Promise<{ id: string; deleted: true }> {
  return apiRequest<{ id: string; deleted: true }>(
    `/admin/bus-routes/${encodeURIComponent(id)}`,
    { method: "DELETE", auth: true, signal },
  );
}

export function listAdminTrips(
  params: AdminTripListParams = {},
  signal?: AbortSignal,
): Promise<AdminTripListResponse> {
  const search = new URLSearchParams();
  if (params.busRouteId) search.set("busRouteId", params.busRouteId);
  if (params.routeName?.trim()) search.set("routeName", params.routeName.trim());
  if (params.busNumber?.trim()) search.set("busNumber", params.busNumber.trim());
  if (params.status) search.set("status", params.status);
  if (params.serviceDateFrom) search.set("serviceDateFrom", params.serviceDateFrom);
  if (params.serviceDateTo) search.set("serviceDateTo", params.serviceDateTo);
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  const qs = search.toString();
  return apiRequest<AdminTripListResponse>(
    `/admin/trips${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export type DeliveryActiveTracking = {
  partnerId: string;
  partnerStatus: string;
  assignmentId: string | null;
  orderId: string | null;
  sessionId: string | null;
  sessionStatus: string | null;
  trackingEligible: boolean;
};

/** Partner-safe assigned order — no customer personal fields. */
export type DeliveryAssignedOrder = {
  assignmentId: string;
  assignmentStatus: string;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  paymentStatus: "pending" | "paid" | "failed" | "refunded" | string;
  paymentMethod: string | null;
  paymentCollectedAt: string | null;
  pickupStopName: string | null;
  assignedAt: string;
};

export function listDeliveryAssignedOrders(
  signal?: AbortSignal,
): Promise<DeliveryAssignedOrder[]> {
  return apiRequest<DeliveryAssignedOrder[]>("/delivery/orders", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function confirmDeliveryCodCollection(
  orderId: string,
): Promise<Record<string, unknown>> {
  return apiRequest<Record<string, unknown>>(
    `/delivery/orders/${encodeURIComponent(orderId)}/collect-cod`,
    { method: "POST", auth: true },
  );
}

export type DeliveryCompletion = {
  orderId: string;
  assignmentId: string;
  status: "completed";
  completedAt: string | null;
  completedBy: string | null;
  alreadyCompleted: boolean;
};

export function completeDeliveryOrder(
  orderId: string,
): Promise<DeliveryCompletion> {
  return apiRequest<DeliveryCompletion>(
    `/delivery/orders/${encodeURIComponent(orderId)}/complete`,
    { method: "POST", auth: true },
  );
}

export function getDeliveryTrackingActive(
  signal?: AbortSignal,
): Promise<DeliveryActiveTracking> {
  return apiRequest<DeliveryActiveTracking>("/delivery/tracking/active", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function startDeliveryTracking(
  signal?: AbortSignal,
): Promise<DeliveryActiveTracking> {
  return apiRequest<DeliveryActiveTracking>("/delivery/tracking/start", {
    method: "POST",
    auth: true,
    signal,
  });
}

export function stopDeliveryTracking(
  signal?: AbortSignal,
): Promise<DeliveryActiveTracking> {
  return apiRequest<DeliveryActiveTracking>("/delivery/tracking/stop", {
    method: "POST",
    auth: true,
    signal,
  });
}

export type DeliveryLocationPayload = {
  sessionId: string;
  latitude: number;
  longitude: number;
  recordedAt: string;
  accuracyMeters?: number;
  headingDegrees?: number;
};

export function postDeliveryLocation(
  body: DeliveryLocationPayload,
  signal?: AbortSignal,
): Promise<{ ok: true }> {
  return apiRequest<{ ok: true }>("/delivery/tracking/location", {
    method: "POST",
    auth: true,
    body,
    signal,
  });
}

/* ---- Admin Support & Complaints ---- */

export type AdminSupportRequesterRole =
  | "customer"
  | "cook"
  | "delivery_partner";

export type AdminSupportTicketStatus =
  | "open"
  | "in_progress"
  | "waiting_on_user"
  | "resolved"
  | "closed";

export type AdminSupportTicketPriority =
  | "low"
  | "normal"
  | "high"
  | "urgent";

export type AdminSupportTicketCategory =
  | "order"
  | "payment"
  | "pickup"
  | "cook"
  | "account"
  | "app"
  | "other";

export type AdminSupportSortField =
  | "created_at"
  | "updated_at"
  | "status"
  | "priority"
  | "public_id";

export type AdminSupportSortOrder = "asc" | "desc";

export type AdminSupportMetrics = {
  totalTickets: number;
  openTickets: number;
  inProgressTickets: number;
  resolvedTickets: number;
};

export type AdminSupportProfileSummary = {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminSupportTicketListItem = {
  id: string;
  publicId: string;
  subject: string;
  category: AdminSupportTicketCategory;
  status: AdminSupportTicketStatus;
  priority: AdminSupportTicketPriority;
  requesterRole: AdminSupportRequesterRole;
  requester: AdminSupportProfileSummary | null;
  locationLabel: string | null;
  assignedAdmin: AdminSupportProfileSummary | null;
  lastAdminMessageAt: string | null;
  lastRequesterMessageAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdminSupportTicketListResponse = {
  items: AdminSupportTicketListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type AdminSupportTicketListParams = {
  q?: string;
  userType?: AdminSupportRequesterRole;
  status?: AdminSupportTicketStatus;
  newOnly?: boolean;
  location?: string;
  page?: number;
  pageSize?: number;
  sort?: AdminSupportSortField;
  order?: AdminSupportSortOrder;
};

export type AdminSupportOrderSummary = {
  id: string;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  total: number;
  currency: string;
  pickupStopName: string | null;
  createdAt: string;
};

export type AdminSupportLocationSummary = {
  id: string;
  name: string;
  city: string | null;
  state: string;
  locationType: string;
};

export type AdminSupportMessage = {
  id: string;
  authorKind: "requester" | "admin" | "system";
  author: AdminSupportProfileSummary | null;
  body: string;
  isInternal: boolean;
  createdAt: string;
};

export type AdminSupportStatusEvent = {
  id: string;
  fromStatus: AdminSupportTicketStatus | null;
  toStatus: AdminSupportTicketStatus;
  changedBy: AdminSupportProfileSummary | null;
  note: string | null;
  createdAt: string;
};

export type AdminSupportTicketDetail = {
  id: string;
  publicId: string;
  subject: string;
  description: string | null;
  category: AdminSupportTicketCategory;
  status: AdminSupportTicketStatus;
  priority: AdminSupportTicketPriority;
  channel: string;
  requesterRole: AdminSupportRequesterRole;
  requester: AdminSupportProfileSummary | null;
  assignedAdmin: AdminSupportProfileSummary | null;
  createdBy: AdminSupportProfileSummary | null;
  order: AdminSupportOrderSummary | null;
  location: AdminSupportLocationSummary | null;
  locationLabel: string | null;
  lastAdminMessageAt: string | null;
  lastRequesterMessageAt: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  messages: AdminSupportMessage[];
  statusHistory: AdminSupportStatusEvent[];
};

export type AdminSupportUserSearchItem = {
  profileId: string;
  displayName: string | null;
  email: string | null;
  phone: string | null;
  userType: AdminSupportRequesterRole;
};

export type AdminSupportUserSearchResponse = {
  items: AdminSupportUserSearchItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type CreateAdminSupportTicketBody = {
  userType: AdminSupportRequesterRole;
  requesterProfileId: string;
  subject: string;
  category: AdminSupportTicketCategory;
  description: string;
  priority?: AdminSupportTicketPriority;
  orderId?: string;
  locationId?: string;
  locationLabel?: string;
  assignedAdminProfileId?: string;
};

export type CreateAdminSupportMessageBody = {
  body: string;
  isInternal?: boolean;
};

export type UpdateAdminSupportTicketBody = {
  status?: AdminSupportTicketStatus;
  priority?: AdminSupportTicketPriority;
  assignedAdminProfileId?: string | null;
};

export function getAdminSupportMetrics(
  signal?: AbortSignal,
): Promise<AdminSupportMetrics> {
  return apiRequest<AdminSupportMetrics>("/admin/support/metrics", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function listAdminSupportTickets(
  params: AdminSupportTicketListParams = {},
  signal?: AbortSignal,
): Promise<AdminSupportTicketListResponse> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.userType) search.set("userType", params.userType);
  if (params.status) search.set("status", params.status);
  if (params.newOnly) search.set("newOnly", "true");
  if (params.location?.trim()) search.set("location", params.location.trim());
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.sort) search.set("sort", params.sort);
  if (params.order) search.set("order", params.order);
  const qs = search.toString();
  return apiRequest<AdminSupportTicketListResponse>(
    `/admin/support/tickets${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminSupportTicket(
  id: string,
  signal?: AbortSignal,
): Promise<AdminSupportTicketDetail> {
  return apiRequest<AdminSupportTicketDetail>(`/admin/support/tickets/${id}`, {
    method: "GET",
    auth: true,
    signal,
  });
}

export function createAdminSupportTicket(
  body: CreateAdminSupportTicketBody,
  signal?: AbortSignal,
): Promise<AdminSupportTicketDetail> {
  return apiRequest<AdminSupportTicketDetail>("/admin/support/tickets", {
    method: "POST",
    auth: true,
    body,
    signal,
  });
}

export function addAdminSupportMessage(
  id: string,
  body: CreateAdminSupportMessageBody,
  signal?: AbortSignal,
): Promise<AdminSupportTicketDetail> {
  return apiRequest<AdminSupportTicketDetail>(
    `/admin/support/tickets/${id}/messages`,
    { method: "POST", auth: true, body, signal },
  );
}

export function updateAdminSupportTicket(
  id: string,
  body: UpdateAdminSupportTicketBody,
  signal?: AbortSignal,
): Promise<AdminSupportTicketDetail> {
  return apiRequest<AdminSupportTicketDetail>(`/admin/support/tickets/${id}`, {
    method: "PATCH",
    auth: true,
    body,
    signal,
  });
}

export function searchAdminSupportUsers(
  params: {
    userType?: AdminSupportRequesterRole;
    q?: string;
    page?: number;
    pageSize?: number;
  } = {},
  signal?: AbortSignal,
): Promise<AdminSupportUserSearchResponse> {
  const search = new URLSearchParams();
  if (params.userType) search.set("userType", params.userType);
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  const qs = search.toString();
  return apiRequest<AdminSupportUserSearchResponse>(
    `/admin/support/users${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export type AdminSupportAdminSearchItem = {
  profileId: string;
  displayName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminSupportAdminSearchResponse = {
  items: AdminSupportAdminSearchItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export function searchAdminSupportAdmins(
  params: { q?: string; page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<AdminSupportAdminSearchResponse> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  const qs = search.toString();
  return apiRequest<AdminSupportAdminSearchResponse>(
    `/admin/support/admins${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function searchAdminSupportLocations(
  params: { q?: string; page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<{
  items: AdminSupportLocationSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set("q", params.q.trim());
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  const qs = search.toString();
  return apiRequest(`/admin/support/locations${qs ? `?${qs}` : ""}`, {
    method: "GET",
    auth: true,
    signal,
  });
}

export type AdminReviewType = "food" | "home_chef" | "rider";
export type AdminReviewAction = "hide" | "unhide" | "delete";
export type AdminReviewStatus = "open" | "resolved" | "dismissed";

export type AdminReviewRecord = {
  id: string;
  review_type: AdminReviewType | null;
  target_type: string;
  order_id: string | null;
  assignment_id: string | null;
  kitchen_id: string | null;
  delivery_partner_id: string | null;
  author_profile_id: string | null;
  author_display_name: string;
  rating: number | string;
  body: string | null;
  reviewed_at: string;
  is_hidden: boolean;
  hidden_at: string | null;
  hidden_by: string | null;
  deleted_at: string | null;
  deleted_by: string | null;
  created_at: string;
};

export type AdminReviewListResponse = {
  items: AdminReviewRecord[];
  pageSize: number;
  nextCursor: string | null;
  hasMore: boolean;
};

export type AdminReviewReportListResponse = {
  items: AdminReviewReport[];
  page: number;
  pageSize: number;
  total: number;
};

export type AdminReviewReport = {
  id: string;
  review_id: string;
  reporter_profile_id: string;
  reason: string;
  status: AdminReviewStatus;
  created_at: string;
  updated_at: string;
};

export type AdminReviewCustomerContext = {
  id: string;
  fullName: string | null;
  createdAt: string;
  orderSummary: {
    totalOrders: number;
    completedOrders: number;
  };
};

export type AdminReviewOrderContext = {
  orderNumber: string;
  status: string;
  createdAt: string;
  itemCount: number;
};

export type AdminReviewModerationEvent = {
  id: string;
  review_id: string;
  report_id: string | null;
  actor_profile_id: string | null;
  actor_kind: "customer" | "admin" | "system";
  action: string;
  note: string | null;
  created_at: string;
};

export function listAdminReviews(
  params: { pageSize?: number; cursor?: string } = {},
  signal?: AbortSignal,
): Promise<AdminReviewListResponse> {
  const search = new URLSearchParams();
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  if (params.cursor) search.set("cursor", params.cursor);
  const qs = search.toString();
  return apiRequest<AdminReviewListResponse>(
    `/admin/reviews${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function listAdminReviewReports(
  params: {
    status?: AdminReviewStatus;
    page?: number;
    pageSize?: number;
  } = {},
  signal?: AbortSignal,
): Promise<AdminReviewReportListResponse> {
  const search = new URLSearchParams();
  if (params.status) search.set("status", params.status);
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  const qs = search.toString();
  return apiRequest<AdminReviewReportListResponse>(
    `/admin/reviews/reports${qs ? `?${qs}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminReviewCustomerContext(
  customerId: string,
  signal?: AbortSignal,
): Promise<AdminReviewCustomerContext> {
  return apiRequest(
    `/admin/reviews/context/customers/${encodeURIComponent(customerId)}`,
    { method: "GET", auth: true, signal },
  );
}

export function getAdminReviewOrderContext(
  orderId: string,
  signal?: AbortSignal,
): Promise<AdminReviewOrderContext> {
  return apiRequest(
    `/admin/reviews/context/orders/${encodeURIComponent(orderId)}`,
    { method: "GET", auth: true, signal },
  );
}

export function listAdminReviewHistory(
  reviewId: string,
  signal?: AbortSignal,
): Promise<AdminReviewModerationEvent[]> {
  return apiRequest<AdminReviewModerationEvent[]>(
    `/admin/reviews/${encodeURIComponent(reviewId)}/history`,
    { method: "GET", auth: true, signal },
  );
}

export function moderateAdminReview(
  reviewId: string,
  action: AdminReviewAction,
  note?: string,
): Promise<{ id: string; hidden: boolean; deleted: boolean }> {
  return apiRequest(
    `/admin/reviews/${encodeURIComponent(reviewId)}/moderation`,
    {
      method: "PATCH",
      auth: true,
      body: { action, ...(note?.trim() ? { note: note.trim() } : {}) },
    },
  );
}

export function updateAdminReviewReport(
  reportId: string,
  status: Exclude<AdminReviewStatus, "open">,
  note?: string,
): Promise<{ id: string; status: AdminReviewStatus }> {
  return apiRequest(
    `/admin/reviews/reports/${encodeURIComponent(reportId)}`,
    {
      method: "PATCH",
      auth: true,
      body: { status, ...(note?.trim() ? { note: note.trim() } : {}) },
    },
  );
}

export type AdminUserRole = {
  code: "admin" | "cook" | "delivery_partner" | "customer";
  label: string;
};

export type AdminUserListItem = {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  createdAt: string;
  roles: AdminUserRole[];
};

export type AdminUserListResponse = {
  items: AdminUserListItem[];
  page: number;
  pageSize: number;
  total: number;
};

export type AdminPermissionSubmodule = {
  code: string;
  label: string;
};

export type AdminPermissionModule = {
  code: string;
  label: string;
  submodules: AdminPermissionSubmodule[];
};

export type AdminRolePermission = {
  code: AdminUserRole["code"];
  label: string;
  protected: boolean;
  permissionCodes: string[];
};

export type AdminRolePermissionsResponse = {
  modules: AdminPermissionModule[];
  customerPermissionsAvailable: boolean;
  roles: AdminRolePermission[];
};

export type AdminAccessChange = {
  id: string;
  change_type:
    | "role_assigned"
    | "role_revoked"
    | "permission_granted"
    | "permission_revoked";
  actor_profile_id: string | null;
  target_profile_id: string | null;
  role_code: AdminUserRole["code"];
  permission_code: string | null;
  previous_granted: boolean | null;
  new_granted: boolean | null;
  created_at: string;
};

export function listAdminUsers(
  params: { page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<AdminUserListResponse> {
  const search = new URLSearchParams();
  if (params.page != null) search.set("page", String(params.page));
  if (params.pageSize != null) search.set("pageSize", String(params.pageSize));
  const query = search.toString();
  return apiRequest<AdminUserListResponse>(
    `/admin/users${query ? `?${query}` : ""}`,
    { method: "GET", auth: true, signal },
  );
}

export function createAdminUser(input: {
  email: string;
  phone: string;
  password: string;
  roleCode: Exclude<AdminUserRole["code"], "admin">;
}): Promise<{
  id: string;
  email: string;
  phone: string;
  role: AdminUserRole;
}> {
  return apiRequest("/admin/users", {
    method: "POST",
    auth: true,
    body: input,
  });
}

export function assignAdminUserRole(
  profileId: string,
  roleCode: Exclude<AdminUserRole["code"], "admin">,
): Promise<{ assigned: boolean; roleCode: string }> {
  return apiRequest(`/admin/users/${encodeURIComponent(profileId)}/role`, {
    method: "POST",
    auth: true,
    body: { roleCode },
  });
}

export function getAdminRolePermissions(
  signal?: AbortSignal,
): Promise<AdminRolePermissionsResponse> {
  return apiRequest<AdminRolePermissionsResponse>("/admin/roles/permissions", {
    method: "GET",
    auth: true,
    signal,
  });
}

export function saveAdminRolePermissions(
  roleCode: Exclude<AdminUserRole["code"], "admin">,
  permissionCodes: string[],
): Promise<{ roleCode: string; changedPermissions: number }> {
  return apiRequest(
    `/admin/roles/${encodeURIComponent(roleCode)}/permissions`,
    {
      method: "PUT",
      auth: true,
      body: { permissionCodes },
    },
  );
}

export function listAdminPermissionHistory(
  roleCode: AdminUserRole["code"],
  signal?: AbortSignal,
): Promise<AdminAccessChange[]> {
  return apiRequest<AdminAccessChange[]>(
    `/admin/roles/${encodeURIComponent(roleCode)}/permissions/history`,
    { method: "GET", auth: true, signal },
  );
}
