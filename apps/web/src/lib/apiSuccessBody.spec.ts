import {
  normalizeLogoutResponse,
  parseSuccessfulApiBody,
} from "./apiSuccessBody";

describe("parseSuccessfulApiBody", () => {
  it("accepts empty 201 bodies without Content-Type (Nest void logout)", () => {
    expect(parseSuccessfulApiBody(201, null, "")).toBeUndefined();
    expect(parseSuccessfulApiBody(200, "", "   ")).toBeUndefined();
    expect(parseSuccessfulApiBody(204, null, "")).toBeUndefined();
  });

  it("parses JSON success bodies", () => {
    expect(
      parseSuccessfulApiBody<{ ok: true }>(
        200,
        "application/json; charset=utf-8",
        '{"ok":true}',
      ),
    ).toEqual({ ok: true });
  });

  it("rejects non-empty non-JSON bodies with the unknown content-type message", () => {
    expect(() =>
      parseSuccessfulApiBody(200, null, "Cannot POST /api/v1/auth/logout"),
    ).toThrow('Expected JSON response but received "unknown"');
  });
});

describe("normalizeLogoutResponse", () => {
  it("keeps explicit ok:true payloads", () => {
    expect(normalizeLogoutResponse({ ok: true })).toEqual({ ok: true });
  });

  it("normalizes empty/void logout success to ok:true", () => {
    expect(normalizeLogoutResponse(undefined)).toEqual({ ok: true });
    expect(normalizeLogoutResponse(null)).toEqual({ ok: true });
  });
});
