import type { UpdateAdminKitchenBody } from "../lib/api";

export type AdminRatingInputResult =
  | { ok: true; value: number | null }
  | { ok: false; error: string };

export type KitchenEditRetryRequest = {
  adminRating: number | null;
  photoUploadToken: string;
};

export function parseAdminRatingInput(value: string): AdminRatingInputResult {
  const normalized = value.trim();
  if (!normalized) return { ok: true, value: null };

  const rating = Number(normalized);
  if (
    !Number.isFinite(rating) ||
    rating < 0 ||
    rating > 5 ||
    Math.round(rating * 10) !== rating * 10
  ) {
    return {
      ok: false,
      error: 'Admin rating must be between 0 and 5 with at most one decimal place.',
    };
  }
  return { ok: true, value: rating };
}

export function buildAdminKitchenUpdateBody(
  adminRating: number | null,
  photoUploadToken: string | null,
): UpdateAdminKitchenBody {
  return {
    adminRating,
    ...(photoUploadToken ? { photoUploadToken } : {}),
  };
}

export function resolveKitchenEditRequest(
  adminRating: number | null,
  photoUploadToken: string | null,
  retryRequest: KitchenEditRetryRequest | null,
): { adminRating: number | null; photoUploadToken: string | null } {
  return retryRequest ?? { adminRating, photoUploadToken };
}

export function shouldRetainKitchenPhotoTokenForRetry(
  status: number,
  message: string,
): boolean {
  const normalizedMessage = message.toLowerCase();
  return (
    status === 0 ||
    normalizedMessage.includes('update outcome is unknown') ||
    normalizedMessage.includes('retry the original save')
  );
}

export function isLegacyConsumedPhotoClaimError(
  status: number,
  message: string,
): boolean {
  return (
    status === 409 &&
    message
      .toLowerCase()
      .includes('already consumed before retry protection was installed')
  );
}
