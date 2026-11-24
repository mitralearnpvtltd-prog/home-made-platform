/** Existing public Supabase Storage bucket for cook/kitchen headshots. */
export const KITCHEN_PHOTOS_BUCKET = 'kitchen-photos';

/** Server-generated prefix — never accept client-supplied paths. */
export const KITCHEN_PHOTO_UPLOAD_PREFIX = 'admin-uploads';

export const KITCHEN_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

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
