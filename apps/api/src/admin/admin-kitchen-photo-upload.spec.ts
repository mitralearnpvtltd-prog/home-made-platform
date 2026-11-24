import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import {
  assertValidKitchenPhotoUpload,
  canSubmitHomeChefWhileUploading,
  matchesKitchenPhotoMagic,
} from './admin-kitchen-photo-upload';
import { KITCHEN_PHOTOS_BUCKET } from './admin-kitchen-photos.constants';
import { AdminService } from './admin.service';
import { Logger, ServiceUnavailableException } from '@nestjs/common';

/**
 * MOCKED TESTS ONLY — no live Supabase Storage calls.
 */

function jpegBuffer(size = 64): Buffer {
  const buf = Buffer.alloc(size, 0);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  return buf;
}

function pngBuffer(size = 64): Buffer {
  const buf = Buffer.alloc(size, 0);
  buf[0] = 0x89;
  buf[1] = 0x50;
  buf[2] = 0x4e;
  buf[3] = 0x47;
  return buf;
}

function webpBuffer(size = 64): Buffer {
  const buf = Buffer.alloc(size, 0);
  buf.write('RIFF', 0);
  buf.write('WEBP', 8);
  return buf;
}

describe('assertValidKitchenPhotoUpload (mocked/unit)', () => {
  it('accepts valid JPEG, PNG and WebP buffers', () => {
    expect(
      assertValidKitchenPhotoUpload({
        mimetype: 'image/jpeg',
        size: 64,
        buffer: jpegBuffer(),
      }).ext,
    ).toBe('jpg');
    expect(
      assertValidKitchenPhotoUpload({
        mimetype: 'image/png',
        size: 64,
        buffer: pngBuffer(),
      }).ext,
    ).toBe('png');
    expect(
      assertValidKitchenPhotoUpload({
        mimetype: 'image/webp',
        size: 64,
        buffer: webpBuffer(),
      }).ext,
    ).toBe('webp');
  });

  it('rejects missing, empty, oversized and unsupported files', () => {
    expect(() => assertValidKitchenPhotoUpload(undefined)).toThrow(
      BadRequestException,
    );
    expect(() =>
      assertValidKitchenPhotoUpload({
        mimetype: 'image/jpeg',
        size: 0,
        buffer: Buffer.alloc(0),
      }),
    ).toThrow(/Empty image/);
    expect(() =>
      assertValidKitchenPhotoUpload({
        mimetype: 'image/jpeg',
        size: 6 * 1024 * 1024,
        buffer: jpegBuffer(64),
      }),
    ).toThrow(/5 MB/);
    expect(() =>
      assertValidKitchenPhotoUpload({
        mimetype: 'image/gif',
        size: 64,
        buffer: jpegBuffer(),
      }),
    ).toThrow(/Unsupported image type/);
    expect(() =>
      assertValidKitchenPhotoUpload({
        mimetype: 'image/jpeg',
        size: 64,
        buffer: Buffer.alloc(64, 1),
      }),
    ).toThrow(/does not match/);
  });

  it('sniffs magic bytes for each allowed mime', () => {
    expect(matchesKitchenPhotoMagic('image/jpeg', jpegBuffer())).toBe(true);
    expect(matchesKitchenPhotoMagic('image/png', pngBuffer())).toBe(true);
    expect(matchesKitchenPhotoMagic('image/webp', webpBuffer())).toBe(true);
    expect(matchesKitchenPhotoMagic('image/jpeg', pngBuffer())).toBe(false);
  });
});

describe('frontend create-while-upload contract (mocked/unit — not a React test)', () => {
  it('blocks submit while upload is in progress', () => {
    expect(canSubmitHomeChefWhileUploading(true)).toBe(false);
    expect(canSubmitHomeChefWhileUploading(false)).toBe(true);
  });
});

describe('AdminController upload-photo route (metadata — mocked)', () => {
  it('is protected by AuthGuard and AdminGuard on the controller', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminController,
    ) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });

  it('maps POST kitchens/upload-photo', () => {
    const proto = AdminController.prototype as object;
    const path = Reflect.getMetadata(
      PATH_METADATA,
      AdminController.prototype.uploadKitchenPhoto,
    );
    const method = Reflect.getMetadata(
      METHOD_METADATA,
      AdminController.prototype.uploadKitchenPhoto,
    );
    expect(path).toBe('kitchens/upload-photo');
    expect(method).toBe(RequestMethod.POST);
    expect(proto).toBeTruthy();
  });
});

function createStorageMockClient(options: {
  uploadError?: { message: string } | null;
  publicUrl?: string;
  removeError?: { message: string } | null;
}) {
  const {
    uploadError = null,
    publicUrl = `https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/${KITCHEN_PHOTOS_BUCKET}/admin-uploads/test.jpg`,
    removeError = null,
  } = options;

  const uploadCalls: Array<{ path: string; opts: unknown }> = [];
  const removeCalls: string[][] = [];

  const bucketApi = {
    upload: jest.fn(async (path: string, _body: Buffer, opts: unknown) => {
      uploadCalls.push({ path, opts });
      return { data: uploadError ? null : { path }, error: uploadError };
    }),
    getPublicUrl: jest.fn((path: string) => ({
      data: {
        publicUrl: publicUrl.includes('admin-uploads')
          ? publicUrl
          : `https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/${KITCHEN_PHOTOS_BUCKET}/${path}`,
      },
    })),
    remove: jest.fn(async (paths: string[]) => {
      removeCalls.push(paths);
      return { data: removeError ? null : paths, error: removeError };
    }),
  };

  return {
    uploadCalls,
    removeCalls,
    client: {
      storage: {
        from: jest.fn((bucket: string) => {
          expect(bucket).toBe(KITCHEN_PHOTOS_BUCKET);
          return bucketApi;
        }),
      },
      rpc: jest.fn(),
    },
  };
}

describe('AdminService.uploadKitchenPhoto (mocked — not live Storage)', () => {
  it('uploads JPEG and returns public URL + storage path under admin-uploads', async () => {
    const mock = createStorageMockClient({});
    const service = new AdminService(mock.client as never);
    const result = await service.uploadKitchenPhoto({
      mimetype: 'image/jpeg',
      size: 64,
      buffer: jpegBuffer(),
      originalname: '../../evil.jpg',
    });

    expect(result.bucket).toBe(KITCHEN_PHOTOS_BUCKET);
    expect(result.storagePath).toMatch(/^admin-uploads\/[0-9a-f-]+\.jpg$/);
    expect(result.photoUrl).toContain('/storage/v1/object/public/kitchen-photos/');
    expect(result).not.toHaveProperty('serviceRoleKey');
    expect(mock.uploadCalls[0]?.path).toMatch(/^admin-uploads\//);
    expect(mock.uploadCalls[0]?.path).not.toContain('evil');
    expect(mock.uploadCalls[0]?.opts).toMatchObject({
      contentType: 'image/jpeg',
      upsert: false,
    });
  });

  it('accepts PNG and WebP mime types (mocked)', async () => {
    const mock = createStorageMockClient({});
    const service = new AdminService(mock.client as never);
    const png = await service.uploadKitchenPhoto({
      mimetype: 'image/png',
      size: 64,
      buffer: pngBuffer(),
    });
    expect(png.storagePath.endsWith('.png')).toBe(true);
    const webp = await service.uploadKitchenPhoto({
      mimetype: 'image/webp',
      size: 64,
      buffer: webpBuffer(),
    });
    expect(webp.storagePath.endsWith('.webp')).toBe(true);
  });

  it('rejects empty and unsupported uploads before Storage (mocked)', async () => {
    const mock = createStorageMockClient({});
    const service = new AdminService(mock.client as never);
    await expect(service.uploadKitchenPhoto(undefined)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.uploadKitchenPhoto({
        mimetype: 'application/pdf',
        size: 64,
        buffer: jpegBuffer(),
      }),
    ).rejects.toThrow(/Unsupported image type/);
    expect(mock.uploadCalls).toHaveLength(0);
  });

  it('maps Storage upload failures to ServiceUnavailableException (mocked)', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const mock = createStorageMockClient({
      uploadError: { message: 'Bucket not found' },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.uploadKitchenPhoto({
        mimetype: 'image/jpeg',
        size: 64,
        buffer: jpegBuffer(),
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    logSpy.mockRestore();
  });
});

describe('AdminService.createKitchen photo cleanup on RPC failure (mocked)', () => {
  it('removes only admin-uploads objects when create RPC fails', async () => {
    const photoUrl =
      'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/admin-uploads/abc.jpg';
    const mock = createStorageMockClient({});
    mock.client.rpc = jest.fn(async () => ({
      data: null,
      error: { message: 'A kitchen with this name already exists' },
    }));
    const service = new AdminService(mock.client as never);
    await expect(
      service.createKitchen({
        kitchenName: "Swathi's Kitchen",
        chefName: 'Swathi',
        photoUrl,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(mock.removeCalls).toEqual([['admin-uploads/abc.jpg']]);
  });
});
