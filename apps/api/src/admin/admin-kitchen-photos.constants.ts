/** Existing public Supabase Storage bucket for cook/kitchen headshots. */
export const KITCHEN_PHOTOS_BUCKET = 'kitchen-photos';

/** Server-generated prefix — never accept client-supplied paths. */
export const KITCHEN_PHOTO_UPLOAD_PREFIX = 'admin-uploads';

export const KITCHEN_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/** Temporary admin uploads expire after one hour unless consumed by create. */
export const KITCHEN_PHOTO_UPLOAD_TTL_MS = 60 * 60 * 1000;

/** Claim lease for in-flight create requests; expired claims are recoverable. */
export const KITCHEN_PHOTO_UPLOAD_CLAIM_LEASE_SECONDS = 120;

/** Bounded batch sizes for protected/manual retry and recovery operations. */
export const KITCHEN_PHOTO_UPLOAD_CLEANUP_BATCH_SIZE = 25;

/** Opaque upload tokens are server-generated and never derived from URLs/paths. */
export const KITCHEN_PHOTO_UPLOAD_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export const KITCHEN_PHOTO_ALLOWED_MIME = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export type KitchenPhotoMime = (typeof KITCHEN_PHOTO_ALLOWED_MIME)[number];

export const KITCHEN_PHOTO_MIME_TO_EXT: Record<KitchenPhotoMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
