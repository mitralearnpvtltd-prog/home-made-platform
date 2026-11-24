import { BadRequestException } from '@nestjs/common';
import {
  KITCHEN_PHOTO_ALLOWED_MIME,
  KITCHEN_PHOTO_MAX_BYTES,
  KITCHEN_PHOTO_MIME_TO_EXT,
  type KitchenPhotoMime,
} from './admin-kitchen-photos.constants';

export type KitchenPhotoUploadFile = {
  fieldname?: string;
  originalname?: string;
  mimetype?: string;
  size?: number;
  buffer?: Buffer;
};

function isAllowedMime(value: string | undefined): value is KitchenPhotoMime {
  return (
    typeof value === 'string' &&
    (KITCHEN_PHOTO_ALLOWED_MIME as readonly string[]).includes(value)
  );
}

/** Magic-byte sniff so Content-Type alone cannot pass a non-image. */
export function matchesKitchenPhotoMagic(
  mime: KitchenPhotoMime,
  buffer: Buffer,
): boolean {
  if (buffer.length < 12) return false;
  if (mime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  // RIFF....WEBP
  return (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  );
}

/**
 * Validates a multer memory file for kitchen photo upload.
 * Does not trust originalname for the storage path.
 */
export function assertValidKitchenPhotoUpload(
  file: KitchenPhotoUploadFile | undefined | null,
): { mime: KitchenPhotoMime; ext: string; buffer: Buffer; size: number } {
  if (!file) {
    throw new BadRequestException('An image file is required (field name: file).');
  }
  const buffer = file.buffer;
  const size = file.size ?? buffer?.length ?? 0;
  if (!buffer || !Buffer.isBuffer(buffer) || size <= 0 || buffer.length <= 0) {
    throw new BadRequestException('Empty image uploads are not allowed.');
  }
  if (size > KITCHEN_PHOTO_MAX_BYTES || buffer.length > KITCHEN_PHOTO_MAX_BYTES) {
    throw new BadRequestException('Image must be 5 MB or smaller.');
  }
  if (!isAllowedMime(file.mimetype)) {
    throw new BadRequestException(
      'Unsupported image type. Upload a JPEG, PNG, or WebP file.',
    );
  }
  if (!matchesKitchenPhotoMagic(file.mimetype, buffer)) {
    throw new BadRequestException(
      'File content does not match a valid JPEG, PNG, or WebP image.',
    );
  }
  return {
    mime: file.mimetype,
    ext: KITCHEN_PHOTO_MIME_TO_EXT[file.mimetype],
    buffer,
    size: buffer.length,
  };
}

/** Frontend contract helper — create must wait until upload finishes. */
export function canSubmitHomeChefWhileUploading(uploadInProgress: boolean): boolean {
  return !uploadInProgress;
}
