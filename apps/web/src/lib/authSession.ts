const ACCESS_TOKEN_KEY = "aahaa.auth.accessToken";
const REFRESH_TOKEN_KEY = "aahaa.auth.refreshToken";
const PROFILE_CACHE_KEY = "aahaa.auth.profileCache";
const RETURN_PATH_KEY = "aahaa.auth.returnPath";

export const MOBILE_APP_START_EVENT = "aahaa:mobile-startup";
export const MOBILE_SESSION_RESTORED_EVENT = "aahaa:mobile-session-restored";
export const AUTH_SESSION_EXPIRED_EVENT = "aahaa:auth-session-expired";

export type RefreshTokenLengthCategory = "missing" | "1-19" | "20+";

type StoredSessionTokens = Pick<AuthSession, "accessToken" | "refreshToken">;
type MobileWindow = Window & {
  __AAHAA_MOBILE_SECURE_STORAGE_ENABLED?: boolean;
  __AAHAA_SECURE_STORAGE_NONCE?: string;
  __AAHAA_SECURE_SESSION?: StoredSessionTokens | null;
  __AAHAA_MOBILE_STARTUP_COMPLETE?: boolean;
  AahaaSecureStorage?: { postMessage: (message: string) => void };
  __AAHAA_PERSIST_SECURE_SESSION?: (
    tokens: StoredSessionTokens,
  ) => Promise<void>;
  __AAHAA_CLEAR_SECURE_SESSION?: () => Promise<void>;
};

export type MobileAuthDiagnosticEvent =
  | "web_startup_started"
  | "web_startup_session_missing"
  | "web_startup_profile_started"
  | "web_startup_profile_succeeded"
  | "web_startup_profile_failed"
  | "web_startup_completed"
  | "web_session_expired"
  | "web_stored_refresh_token_length"
  | "web_auth_session_refresh_token_length"
  | "web_refresh_started"
  | "web_refresh_skipped_missing_token"
  | "web_refresh_skipped_invalid_token"
  | "web_refresh_request_token_length"
  | "web_refresh_http_response"
  | "web_refresh_succeeded"
  | "web_refresh_rejected"
  | "web_refresh_failed"
  | "web_refresh_storage_failed";

function isMobileAppContext(): boolean {
  if (typeof window === "undefined") return false;
  const mobileWindow = window as MobileWindow;
  return Boolean(
    mobileWindow.AahaaSecureStorage &&
      (mobileWindow.__AAHAA_MOBILE_SECURE_STORAGE_ENABLED ||
        new URLSearchParams(window.location.search).get("aahaa_mobile") ===
          "1"),
  );
}

export function logMobileAuthDiagnostic(
  event: MobileAuthDiagnosticEvent,
  status?: number,
  tokenLengthCategory?: RefreshTokenLengthCategory,
): void {
  if (!isMobileAppContext()) return;

  const mobileWindow = window as MobileWindow;
  const nonce = mobileWindow.__AAHAA_SECURE_STORAGE_NONCE;
  if (!nonce || !mobileWindow.AahaaSecureStorage) return;

  const message: {
    nonce: string;
    action: "diagnostic";
    event: MobileAuthDiagnosticEvent;
    status?: number;
    tokenLengthCategory?: RefreshTokenLengthCategory;
  } = {
    nonce,
    action: "diagnostic",
    event,
  };
  if (
    status !== undefined &&
    Number.isInteger(status) &&
    status >= 0 &&
    status <= 599
  ) {
    message.status = status;
  }
  if (
    tokenLengthCategory === "missing" ||
    tokenLengthCategory === "1-19" ||
    tokenLengthCategory === "20+"
  ) {
    message.tokenLengthCategory = tokenLengthCategory;
  }

  try {
    mobileWindow.AahaaSecureStorage.postMessage(JSON.stringify(message));
  } catch {
    console.warn("Could not send a mobile authentication diagnostic.");
  }
}

export type AuthProfile = {
  id: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  avatarUrl: string | null;
};

export type AuthSession = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  expiresAt: number | null;
  tokenType: string;
};

export type AuthResponse = {
  profile: AuthProfile;
  session: AuthSession;
};

export function getAccessToken(): string | null {
  if (isMobileAppContext()) {
    return (window as MobileWindow).__AAHAA_SECURE_SESSION?.accessToken ?? null;
  }
  try {
    return localStorage.getItem(ACCESS_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getRefreshTokenLengthCategory(
  token: unknown,
): RefreshTokenLengthCategory {
  if (typeof token !== "string" || token.length === 0) return "missing";
  return token.length < 20 ? "1-19" : "20+";
}

export function getRefreshTokenState(): {
  refreshToken: string | null;
  tokenLengthCategory: RefreshTokenLengthCategory;
} {
  let token: unknown;
  if (isMobileAppContext()) {
    token = (window as MobileWindow).__AAHAA_SECURE_SESSION?.refreshToken;
  } else {
    try {
      token = localStorage.getItem(REFRESH_TOKEN_KEY);
    } catch {
      token = null;
    }
  }

  const tokenLengthCategory = getRefreshTokenLengthCategory(token);
  return {
    refreshToken:
      tokenLengthCategory === "20+" && typeof token === "string"
        ? token
        : null,
    tokenLengthCategory,
  };
}

export function getRefreshToken(): string | null {
  const state = getRefreshTokenState();
  logMobileAuthDiagnostic(
    "web_stored_refresh_token_length",
    undefined,
    state.tokenLengthCategory,
  );
  return state.refreshToken;
}

export async function setAuthSession(session: AuthSession): Promise<void> {
  const tokenLengthCategory = getRefreshTokenLengthCategory(
    session?.refreshToken,
  );
  logMobileAuthDiagnostic(
    "web_auth_session_refresh_token_length",
    undefined,
    tokenLengthCategory,
  );
  if (tokenLengthCategory !== "20+") {
    throw new Error("The login session contains an invalid refresh token.");
  }

  if (isMobileAppContext()) {
    const tokens = {
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    };
    const mobileWindow = window as MobileWindow;
    const nonce = mobileWindow.__AAHAA_SECURE_STORAGE_NONCE;
    if (!nonce || !mobileWindow.AahaaSecureStorage) {
      throw new Error("Secure login storage is not ready on this device.");
    }
    mobileWindow.__AAHAA_SECURE_SESSION = tokens;
    if (mobileWindow.__AAHAA_PERSIST_SECURE_SESSION) {
      await mobileWindow.__AAHAA_PERSIST_SECURE_SESSION(tokens);
    } else {
      mobileWindow.AahaaSecureStorage.postMessage(
        JSON.stringify({ nonce, action: "write", ...tokens }),
      );
    }
    return;
  }
  localStorage.setItem(ACCESS_TOKEN_KEY, session.accessToken);
  localStorage.setItem(REFRESH_TOKEN_KEY, session.refreshToken);
}

export function hasAuthSession(): boolean {
  return Boolean(getAccessToken());
}

export function waitForMobileSessionRestoration(
  timeoutMs = 15_000,
): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(true);

  const mobileWindow = window as MobileWindow;
  if (!mobileWindow.AahaaSecureStorage) return Promise.resolve(true);
  if (mobileWindow.__AAHAA_MOBILE_STARTUP_COMPLETE) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let settled = false;
    const finish = (restored: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener(MOBILE_SESSION_RESTORED_EVENT, onRestored);
      if (timeout !== null) clearTimeout(timeout);
      resolve(restored);
    };
    const onRestored = () => finish(true);

    window.addEventListener(MOBILE_SESSION_RESTORED_EVENT, onRestored, {
      once: true,
    });
    timeout = setTimeout(() => finish(false), timeoutMs);
    if (mobileWindow.__AAHAA_MOBILE_STARTUP_COMPLETE) finish(true);
  });
}

export function clearAuthSession(): void {
  if (isMobileAppContext()) {
    const mobileWindow = window as MobileWindow;
    mobileWindow.__AAHAA_SECURE_SESSION = null;
    void clearMobileSession(mobileWindow).catch((error: unknown) => {
      console.error("Could not clear the saved Aahaa login session.", error);
    });
  } else {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  }
  localStorage.removeItem(PROFILE_CACHE_KEY);
}

export async function clearAuthSessionAndWait(): Promise<void> {
  if (isMobileAppContext()) {
    const mobileWindow = window as MobileWindow;
    mobileWindow.__AAHAA_SECURE_SESSION = null;
    await clearMobileSession(mobileWindow);
  } else {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
  }
  localStorage.removeItem(PROFILE_CACHE_KEY);
}

function clearMobileSession(mobileWindow: MobileWindow): Promise<void> {
  const nonce = mobileWindow.__AAHAA_SECURE_STORAGE_NONCE;
  if (!nonce || !mobileWindow.AahaaSecureStorage) {
    return Promise.reject(
      new Error("Secure login storage is not ready on this device."),
    );
  }
  if (mobileWindow.__AAHAA_CLEAR_SECURE_SESSION) {
    return mobileWindow.__AAHAA_CLEAR_SECURE_SESSION();
  }
  mobileWindow.AahaaSecureStorage.postMessage(
    JSON.stringify({ nonce, action: "clear" }),
  );
  return Promise.resolve();
}

export function notifyAuthSessionExpired(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_SESSION_EXPIRED_EVENT));
  }
}

export function cacheProfile(profile: AuthProfile): void {
  try {
    localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile));
  } catch {
    // ignore quota
  }
}

export function readCachedProfile(): AuthProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AuthProfile;
  } catch {
    return null;
  }
}

function cacheProfileAndMergeGuestCart(profile: AuthProfile): AuthProfile {
  cacheProfile(profile);
  // Fire-and-forget: transfer guest Meal Bag into the signed-in cart when present.
  void import("./guestCart")
    .then(({ mergeGuestCartToServer }) => mergeGuestCartToServer())
    .catch(() => {
      // Guest merge is best-effort; Meal Bag UI still works from server cart.
    });
  return profile;
}

export async function persistAuth(response: AuthResponse): Promise<AuthProfile> {
  await setAuthSession(response.session);
  return cacheProfileAndMergeGuestCart(response.profile);
}

/**
 * Customer post-login return paths.
 * Admin URLs are never accepted here — admin authentication uses /admin/login only.
 */
export function isSafeAuthReturnPath(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("://")) {
    return false;
  }
  // Reserved for future customer deep-links. Admin paths must never qualify.
  if (path === "/admin" || path.startsWith("/admin/")) {
    return false;
  }
  return false;
}

export function setAuthReturnPath(path: string): void {
  if (!isSafeAuthReturnPath(path)) return;
  try {
    sessionStorage.setItem(RETURN_PATH_KEY, path);
  } catch {
    // ignore quota / private mode
  }
}

export function peekAuthReturnPath(): string | null {
  try {
    const path = sessionStorage.getItem(RETURN_PATH_KEY);
    if (!path || !isSafeAuthReturnPath(path)) return null;
    return path;
  } catch {
    return null;
  }
}

export function consumeAuthReturnPath(): string | null {
  const path = peekAuthReturnPath();
  try {
    sessionStorage.removeItem(RETURN_PATH_KEY);
  } catch {
    // ignore
  }
  return path;
}

export function clearAuthReturnPath(): void {
  try {
    sessionStorage.removeItem(RETURN_PATH_KEY);
  } catch {
    // ignore
  }
}
