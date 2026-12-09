import {
  clearAuthSessionAndWait,
  getAccessToken,
  getRefreshToken,
  hasAuthSession,
  logMobileAuthDiagnostic,
  MOBILE_SESSION_RESTORED_EVENT,
  persistAuth,
  setAuthSession,
  waitForMobileSessionRestoration,
} from "./authSession";

jest.mock("./guestCart", () => ({
  mergeGuestCartToServer: jest.fn().mockResolvedValue("noop"),
}));

function installStorage() {
  const values = new Map<string, string>();
  const storage = {
    getItem: jest.fn((key: string) => values.get(key) ?? null),
    setItem: jest.fn((key: string, value: string) => {
      values.set(key, value);
    }),
    removeItem: jest.fn((key: string) => {
      values.delete(key);
    }),
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
  return values;
}

describe("customer token session storage", () => {
  beforeEach(() => {
    installStorage();
  });

  afterEach(() => {
    delete (globalThis as typeof globalThis & { window?: Window }).window;
  });

  it("persists the returned customer access and refresh tokens", async () => {
    const values = installStorage();

    await persistAuth({
      profile: {
        id: "customer-id",
        fullName: "Customer",
        phone: "+919876543210",
        email: "customer@example.test",
        avatarUrl: null,
      },
      session: {
        accessToken: "customer-access",
        refreshToken: "customer-refresh",
        expiresIn: 3600,
        expiresAt: null,
        tokenType: "bearer",
      },
    });

    expect(hasAuthSession()).toBe(true);
    expect(getAccessToken()).toBe("customer-access");
    expect(getRefreshToken()).toBe("customer-refresh");
    expect(values.get("aahaa.auth.accessToken")).toBe("customer-access");
    expect(values.get("aahaa.auth.refreshToken")).toBe("customer-refresh");
  });

  it("clears stored customer tokens on sign-out", async () => {
    const values = installStorage();
    await setAuthSession({
      accessToken: "customer-access",
      refreshToken: "customer-refresh",
      expiresIn: 3600,
      expiresAt: null,
      tokenType: "bearer",
    });

    await clearAuthSessionAndWait();

    expect(hasAuthSession()).toBe(false);
    expect(values.has("aahaa.auth.accessToken")).toBe(false);
    expect(values.has("aahaa.auth.refreshToken")).toBe(false);
  });

  it("waits for Android's secure session restoration signal", async () => {
    const mobileWindow = new EventTarget() as unknown as Window & {
      AahaaSecureStorage?: { postMessage: (message: string) => void };
      __AAHAA_MOBILE_STARTUP_COMPLETE?: boolean;
    };
    mobileWindow.AahaaSecureStorage = { postMessage: jest.fn() };
    mobileWindow.__AAHAA_MOBILE_STARTUP_COMPLETE = false;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: mobileWindow,
    });

    let restored = false;
    const waiting = waitForMobileSessionRestoration(1000).then((result) => {
      restored = result;
    });
    await Promise.resolve();
    expect(restored).toBe(false);

    mobileWindow.dispatchEvent(new Event(MOBILE_SESSION_RESTORED_EVENT));
    await waiting;
    expect(restored).toBe(true);
  });

  it("sends only allow-listed mobile diagnostic event data to the native bridge", () => {
    const postMessage = jest.fn();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { search: "?aahaa_mobile=1" },
        __AAHAA_MOBILE_SECURE_STORAGE_ENABLED: true,
        __AAHAA_SECURE_STORAGE_NONCE: "diagnostic-nonce",
        AahaaSecureStorage: { postMessage },
      },
    });

    logMobileAuthDiagnostic("web_refresh_http_response", 401);

    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
      nonce: "diagnostic-nonce",
      action: "diagnostic",
      event: "web_refresh_http_response",
      status: 401,
    });
  });

  it("does not send diagnostic events outside the mobile app context", () => {
    const postMessage = jest.fn();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { search: "" },
        __AAHAA_SECURE_STORAGE_NONCE: "diagnostic-nonce",
        AahaaSecureStorage: { postMessage },
      },
    });

    logMobileAuthDiagnostic("web_refresh_http_response", 401);

    expect(postMessage).not.toHaveBeenCalled();
  });

  it("awaits the native secure bridge instead of using localStorage in Android", async () => {
    const values = installStorage();
    let finishSecureWrite: (() => void) | undefined;
    const persistSecureSession = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finishSecureWrite = resolve;
        }),
    );
    const clearSecureSession = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { search: "?aahaa_mobile=1" },
        __AAHAA_SECURE_STORAGE_NONCE: "bridge-nonce",
        AahaaSecureStorage: { postMessage: jest.fn() },
        __AAHAA_PERSIST_SECURE_SESSION: persistSecureSession,
        __AAHAA_CLEAR_SECURE_SESSION: clearSecureSession,
      },
    });

    let persisted = false;
    const storing = setAuthSession({
      accessToken: "mobile-access",
      refreshToken: "mobile-refresh",
      expiresIn: 3600,
      expiresAt: null,
      tokenType: "bearer",
    }).then(() => {
      persisted = true;
    });

    expect(getAccessToken()).toBe("mobile-access");
    expect(getRefreshToken()).toBe("mobile-refresh");
    expect(values.has("aahaa.auth.accessToken")).toBe(false);
    expect(values.has("aahaa.auth.refreshToken")).toBe(false);
    expect(persisted).toBe(false);
    expect(persistSecureSession).toHaveBeenCalledWith({
      accessToken: "mobile-access",
      refreshToken: "mobile-refresh",
    });
    finishSecureWrite?.();
    await storing;
    expect(persisted).toBe(true);

    await clearAuthSessionAndWait();
    expect(getAccessToken()).toBeNull();
    expect(clearSecureSession).toHaveBeenCalledTimes(1);
  });

  it("remains compatible with Android builds that expose only postMessage", async () => {
    const values = installStorage();
    const postMessage = jest.fn();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { search: "?aahaa_mobile=1" },
        __AAHAA_SECURE_STORAGE_NONCE: "older-bridge",
        AahaaSecureStorage: { postMessage },
      },
    });

    await setAuthSession({
      accessToken: "legacy-mobile-access",
      refreshToken: "legacy-mobile-refresh",
      expiresIn: 3600,
      expiresAt: null,
      tokenType: "bearer",
    });
    await clearAuthSessionAndWait();

    expect(values.has("aahaa.auth.accessToken")).toBe(false);
    expect(postMessage.mock.calls.map(([message]) => JSON.parse(message))).toEqual([
      {
        nonce: "older-bridge",
        action: "write",
        accessToken: "legacy-mobile-access",
        refreshToken: "legacy-mobile-refresh",
      },
      {
        nonce: "older-bridge",
        action: "clear",
      },
    ]);
  });
});
