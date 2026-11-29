/** Client-side kitchen photo rules (mirrors backend limits). */

export const KITCHEN_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

export const KITCHEN_PHOTO_ACCEPT =
  "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

export function isAcceptedKitchenPhotoFile(file: {
  type?: string;
  size?: number;
}): string | null {
  const type = (file.type ?? "").toLowerCase();
  if (
    type !== "image/jpeg" &&
    type !== "image/png" &&
    type !== "image/webp"
  ) {
    return "Unsupported image type. Choose a JPEG, PNG, or WebP file.";
  }
  if ((file.size ?? 0) <= 0) {
    return "Empty image uploads are not allowed.";
  }
  if ((file.size ?? 0) > KITCHEN_PHOTO_MAX_BYTES) {
    return "Image must be 5 MB or smaller.";
  }
  return null;
}

/** Create chef must not submit while a photo upload or cleanup is in flight. */
export function canSubmitHomeChefCreate(options: {
  uploadInProgress: boolean;
  cleanupInProgress?: boolean;
  createBusy?: boolean;
}): boolean {
  if (options.uploadInProgress) return false;
  if (options.cleanupInProgress) return false;
  if (options.createBusy) return false;
  return true;
}
