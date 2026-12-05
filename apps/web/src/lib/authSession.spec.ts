import {
  clearAuthSession,
  getAccessToken,
  getRefreshToken,
  hasAuthSession,
  persistAuth,
  setAuthSession,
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

  it("persists the returned customer access and refresh tokens", () => {
    const values = installStorage();

    persistAuth({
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

  it("clears stored customer tokens on sign-out", () => {
    const values = installStorage();
    setAuthSession({
      accessToken: "customer-access",
      refreshToken: "customer-refresh",
      expiresIn: 3600,
      expiresAt: null,
      tokenType: "bearer",
    });

    clearAuthSession();

    expect(hasAuthSession()).toBe(false);
    expect(values.has("aahaa.auth.accessToken")).toBe(false);
    expect(values.has("aahaa.auth.refreshToken")).toBe(false);
  });
});
