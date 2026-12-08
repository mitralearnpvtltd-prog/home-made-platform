/**
 * Shared success-body parsing for apiRequest.
 * Empty 2xx bodies (Nest void handlers) are treated as void success.
 */
export function parseSuccessfulApiBody<T>(
  status: number,
  contentType: string | null | undefined,
  rawBody: string,
): T | undefined {
  if (status === 204 || !rawBody.trim()) {
    return undefined;
  }

  const type = contentType ?? "";
  if (!type.includes("application/json")) {
    throw new Error(
      `Expected JSON response but received "${type || "unknown"}"`,
    );
  }

  try {
    return JSON.parse(rawBody) as T;
  } catch {
    throw new Error("Expected JSON response but received invalid JSON");
  }
}

export type LogoutResponse = { ok: true };

export function normalizeLogoutResponse(
  result: LogoutResponse | void | null | undefined,
): LogoutResponse {
  if (result && typeof result === "object" && result.ok === true) {
    return result;
  }
  return { ok: true };
}
