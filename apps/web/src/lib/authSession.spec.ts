import {
  clearAuthSessionAndWait,
  getAccessToken,
  getRefreshToken,
  getRefreshTokenLengthCategory,
  getRefreshTokenState,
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
    const refreshToken = "r".repeat(20);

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
        refreshToken,
        expiresIn: 3600,
        expiresAt: null,
        tokenType: "bearer",
      },
    });

    expect(hasAuthSession()).toBe(true);
    expect(getAccessToken()).toBe("customer-access");
    expect(getRefreshToken()).toBe(refreshToken);
    expect(values.get("aahaa.auth.accessToken")).toBe("customer-access");
    expect(values.get("aahaa.auth.refreshToken")).toBe(refreshToken);
  });

  it("clears stored customer tokens on sign-out", async () => {
    const values = installStorage();
    await setAuthSession({
      accessToken: "customer-access",
      refreshToken: "customer-refresh-token",
      expiresIn: 3600,
      expiresAt: null,
      tokenType: "bearer",
    });

    await clearAuthSessionAndWait();

    expect(hasAuthSession()).toBe(false);
    expect(values.has("aahaa.auth.accessToken")).toBe(false);
    expect(values.has("aahaa.auth.refreshToken")).toBe(false);
  });

  it.each([
    [undefined, "missing"],
    [null, "missing"],
    ["", "missing"],
    ["short", "1-19"],
    ["r".repeat(19), "1-19"],
    ["r".repeat(20), "20+"],
    ["r".repeat(64), "20+"],
  ])("categorizes refresh-token length safely", (token, category) => {
    expect(getRefreshTokenLengthCategory(token)).toBe(category);
  });

  it.each([undefined, "short"])(
    "rejects a missing or short refresh token before persistence",
    async (refreshToken) => {
      const values = installStorage();
      const session = {
        accessToken: "customer-access",
        ...(refreshToken === undefined ? {} : { refreshToken }),
        expiresIn: 3600,
        expiresAt: null,
        tokenType: "bearer",
      } as Parameters<typeof setAuthSession>[0];

      await expect(setAuthSession(session)).rejects.toThrow(
        "invalid refresh token",
      );
      expect(values.has("aahaa.auth.accessToken")).toBe(false);
      expect(values.has("aahaa.auth.refreshToken")).toBe(false);
    },
  );

  it.each(["r".repeat(20), "a-valid-long-refresh-token"])(
    "persists a valid refresh token",
    async (refreshToken) => {
      const values = installStorage();

      await setAuthSession({
        accessToken: "customer-access",
        refreshToken,
        expiresIn: 3600,
        expiresAt: null,
        tokenType: "bearer",
      });

      expect(values.get("aahaa.auth.refreshToken")).toBe(refreshToken);
    },
  );

  it("does not replace a valid mobile session with a short session", async () => {
    const currentSession = {
      accessToken: "current-access",
      refreshToken: "current-refresh-token",
    };
    const persistSecureSession = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { search: "?aahaa_mobile=1" },
        __AAHAA_SECURE_STORAGE_NONCE: "bridge-nonce",
        __AAHAA_SECURE_SESSION: currentSession,
        AahaaSecureStorage: { postMessage: jest.fn() },
        __AAHAA_PERSIST_SECURE_SESSION: persistSecureSession,
      },
    });

    await expect(
      setAuthSession({
        accessToken: "older-access",
        refreshToken: "short",
        expiresIn: 3600,
        expiresAt: null,
        tokenType: "bearer",
      }),
    ).rejects.toThrow("invalid refresh token");

    expect(
      (window as Window & { __AAHAA_SECURE_SESSION?: unknown })
        .__AAHAA_SECURE_SESSION,
    ).toEqual(currentSession);
    expect(persistSecureSession).not.toHaveBeenCalled();
  });

  it("filters short saved tokens and retains their safe length category", () => {
    const values = installStorage();
    values.set("aahaa.auth.refreshToken", "short");

    expect(getRefreshTokenState()).toEqual({
      refreshToken: null,
      tokenLengthCategory: "1-19",
    });
    expect(getRefreshToken()).toBeNull();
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

  it("sends only a safe refresh-token length category in diagnostics", () => {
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

    logMobileAuthDiagnostic(
      "web_refresh_request_token_length",
      undefined,
      "1-19",
    );

    expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
      nonce: "diagnostic-nonce",
      action: "diagnostic",
      event: "web_refresh_request_token_length",
      tokenLengthCategory: "1-19",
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
      refreshToken: "mobile-refresh-token",
      expiresIn: 3600,
      expiresAt: null,
      tokenType: "bearer",
    }).then(() => {
      persisted = true;
    });

    expect(getAccessToken()).toBe("mobile-access");
    expect(getRefreshToken()).toBe("mobile-refresh-token");
    expect(values.has("aahaa.auth.accessToken")).toBe(false);
    expect(values.has("aahaa.auth.refreshToken")).toBe(false);
    expect(persisted).toBe(false);
    expect(persistSecureSession).toHaveBeenCalledWith({
      accessToken: "mobile-access",
      refreshToken: "mobile-refresh-token",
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
      refreshToken: "legacy-mobile-refresh-token",
      expiresIn: 3600,
      expiresAt: null,
      tokenType: "bearer",
    });
    await clearAuthSessionAndWait();

    expect(values.has("aahaa.auth.accessToken")).toBe(false);
    expect(postMessage.mock.calls.map(([message]) => JSON.parse(message))).toEqual([
      {
        nonce: "older-bridge",
        action: "diagnostic",
        event: "web_auth_session_refresh_token_length",
        tokenLengthCategory: "20+",
      },
      {
        nonce: "older-bridge",
        action: "write",
        accessToken: "legacy-mobile-access",
        refreshToken: "legacy-mobile-refresh-token",
      },
      {
        nonce: "older-bridge",
        action: "clear",
      },
    ]);
  });
});
