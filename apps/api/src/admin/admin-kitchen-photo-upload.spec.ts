import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import {
  assertValidKitchenPhotoUpload,
  createKitchenPhotoUploadClaimId,
  hashKitchenPhotoUploadToken,
  matchesKitchenPhotoMagic,
} from './admin-kitchen-photo-upload';
import { KITCHEN_PHOTOS_BUCKET } from './admin-kitchen-photos.constants';
import { canSubmitHomeChefWhileUploading } from './admin-kitchen-photo-upload';
import { AdminService } from './admin.service';

/**
 * MOCKED TESTS ONLY — no live Supabase DB or Storage calls.
 * DB-backed durability/atomicity are represented via mocked RPC/storage contracts,
 * not proven by a real PostgreSQL/Supabase runtime.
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

describe('AdminController upload-photo routes (mocked — AuthGuard/AdminGuard protected)', () => {
  const controllerWith = (service: Record<string, unknown>) =>
    new AdminController(
      service as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

  it('is protected by AuthGuard and AdminGuard on the controller', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });

  it('maps POST kitchens/upload-photo and delegates to service with authenticated admin', async () => {
    const path = Reflect.getMetadata(PATH_METADATA, AdminController.prototype.uploadKitchenPhoto);
    const method = Reflect.getMetadata(METHOD_METADATA, AdminController.prototype.uploadKitchenPhoto);
    expect(path).toBe('kitchens/upload-photo');
    expect(method).toBe(RequestMethod.POST);

    const uploadKitchenPhoto = jest.fn().mockResolvedValue({ uploadToken: 'tok' });
    const controller = controllerWith({ uploadKitchenPhoto });
    const file = { originalname: 'a.jpg', mimetype: 'image/jpeg', size: 3, buffer: Buffer.from([1, 2, 3]) };
    const result = await controller.uploadKitchenPhoto({ authUser: { id: 'admin-1' } } as any, file as any);
    expect(uploadKitchenPhoto).toHaveBeenCalledWith(file, 'admin-1');
    expect(result).toEqual({ uploadToken: 'tok' });
  });

  it('maps POST kitchens/upload-photo/cleanup and delegates to service', async () => {
    const path = Reflect.getMetadata(PATH_METADATA, AdminController.prototype.cleanupKitchenPhoto);
    const method = Reflect.getMetadata(METHOD_METADATA, AdminController.prototype.cleanupKitchenPhoto);
    expect(path).toBe('kitchens/upload-photo/cleanup');
    expect(method).toBe(RequestMethod.POST);

    const cleanupKitchenPhoto = jest.fn().mockResolvedValue({ cleaned: true });
    const controller = controllerWith({ cleanupKitchenPhoto });
    const result = await controller.cleanupKitchenPhoto(
      { authUser: { id: 'admin-1' } } as any,
      { uploadToken: 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-' } as any,
    );
    expect(cleanupKitchenPhoto).toHaveBeenCalledWith(
      'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-',
      'admin-1',
    );
    expect(result).toEqual({ cleaned: true });
  });

  it('maps POST kitchens/upload-photo/retry-pending-cleanup and delegates to service', async () => {
    const path = Reflect.getMetadata(
      PATH_METADATA,
      (AdminController.prototype as any).retryPendingKitchenPhotoCleanup,
    );
    const method = Reflect.getMetadata(
      METHOD_METADATA,
      (AdminController.prototype as any).retryPendingKitchenPhotoCleanup,
    );
    expect(path).toBe('kitchens/upload-photo/retry-pending-cleanup');
    expect(method).toBe(RequestMethod.POST);

    const retryPendingKitchenPhotoCleanups = jest.fn().mockResolvedValue({ scanned: 1, cleaned: 1, failed: 0 });
    const controller = controllerWith({ retryPendingKitchenPhotoCleanups });
    const result = await (controller as any).retryPendingKitchenPhotoCleanup({
      authUser: { id: 'admin-1', email: 'a@b.com' },
    });
    expect(retryPendingKitchenPhotoCleanups).toHaveBeenCalledWith('admin-1');
    expect(result.cleaned).toBe(1);
  });

  it('maps DELETE kitchens/:kitchenId and delegates to service', async () => {
    const path = Reflect.getMetadata(PATH_METADATA, AdminController.prototype.deleteKitchen);
    const method = Reflect.getMetadata(METHOD_METADATA, AdminController.prototype.deleteKitchen);
    expect(path).toBe('kitchens/:kitchenId');
    expect(method).toBe(RequestMethod.DELETE);

    const deleteKitchen = jest.fn().mockResolvedValue({ action: 'archived', kitchenId: 'k1' });
    const controller = controllerWith({ deleteKitchen });
    const result = await controller.deleteKitchen(
      { authUser: { id: 'admin-1' } } as any,
      '11111111-1111-4111-8111-111111111111' as any,
    );
    expect(deleteKitchen).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', 'admin-1');
    expect(result.action).toBe('archived');
  });
});

type RpcResult = { data?: any; error?: { message: string } | null };

function createHarness(options?: {
  rpcImpl?: (name: string, args: any) => Promise<RpcResult> | RpcResult;
  uploadError?: { message: string } | null;
  removeError?: { message: string } | null;
  removeData?: any;
  publicUrlBase?: string;
}) {
  const uploadCalls: any[] = [];
  const removeCalls: string[][] = [];
  const rpcCalls: Array<{ name: string; args: any }> = [];

  const bucketApi = {
    upload: jest.fn(async (path: string, _body: Buffer, opts: unknown) => {
      uploadCalls.push({ path, opts });
      return {
        data: options?.uploadError ? null : { path },
        error: options?.uploadError ?? null,
      };
    }),
    getPublicUrl: jest.fn((path: string) => ({
      data: {
        publicUrl:
          options?.publicUrlBase ??
          `https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/${KITCHEN_PHOTOS_BUCKET}/${path}`,
      },
    })),
    remove: jest.fn(async (paths: string[]) => {
      removeCalls.push(paths);
      if (options?.removeError) {
        return { data: null, error: options.removeError };
      }
      return { data: options?.removeData ?? paths, error: null };
    }),
  };

  const client: any = {
    storage: {
      from: jest.fn((bucket: string) => {
        expect(bucket).toBe(KITCHEN_PHOTOS_BUCKET);
        return bucketApi;
      }),
    },
    rpc: jest.fn(async (name: string, args: any) => {
      rpcCalls.push({ name, args });
      if (options?.rpcImpl) return options.rpcImpl(name, args);
      return { data: null, error: null };
    }),
  };

  const service = new AdminService(client);
  return { service, client, uploadCalls, removeCalls, rpcCalls };
}

function uploadRecord(overrides: Partial<any> = {}) {
  return {
    token_hash: 'hash',
    admin_id: 'admin-1',
    bucket: KITCHEN_PHOTOS_BUCKET,
    storage_path: 'admin-uploads/abc.jpg',
    photo_url:
      'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/admin-uploads/abc.jpg',
    status: 'cleanup_pending',
    ...overrides,
  };
}

describe('AdminService.uploadKitchenPhoto (mocked — durable DB-backed, not live Storage)', () => {
  const adminId = 'admin-session-1';

  it('persists upload ownership as token hash (raw token never stored) and returns opaque token metadata', async () => {
    const h = createHarness({
      rpcImpl: (name) =>
        name === 'admin_register_kitchen_photo_upload'
          ? { data: { id: 'u1' }, error: null }
          : { data: null, error: null },
    });

    const result = await h.service.uploadKitchenPhoto(
      { mimetype: 'image/jpeg', size: 64, buffer: jpegBuffer(), originalname: '../../evil.jpg' },
      adminId,
    );

    expect(result.bucket).toBe(KITCHEN_PHOTOS_BUCKET);
    expect(result.storagePath).toMatch(/^admin-uploads\/[0-9a-f-]+\.jpg$/);
    expect(result.uploadToken).toMatch(/^[A-Za-z0-9_-]{32,128}$/);
    expect(result.photoUrl).toContain('/storage/v1/object/public/kitchen-photos/');
    expect(result).not.toHaveProperty('serviceRoleKey');

    const register = h.rpcCalls.find((c) => c.name === 'admin_register_kitchen_photo_upload');
    expect(register).toBeTruthy();
    expect(register!.args.p_admin_id).toBe(adminId);
    expect(register!.args.p_bucket).toBe(KITCHEN_PHOTOS_BUCKET);
    expect(register!.args.p_storage_path).toBe(result.storagePath);
    expect(register!.args.p_token_hash).toBe(hashKitchenPhotoUploadToken(result.uploadToken));
    expect(register!.args.p_token_hash).not.toBe(result.uploadToken);
    expect(JSON.stringify(register!.args)).not.toContain(result.uploadToken);
    expect(h.uploadCalls[0]?.path).toMatch(/^admin-uploads\//);
    expect(h.uploadCalls[0]?.path).not.toContain('evil');
  });

  it('keeps existing image validation and size limits (mocked)', async () => {
    const h = createHarness({
      rpcImpl: (name) =>
        name === 'admin_register_kitchen_photo_upload' ? { data: { id: 'u1' } } : { data: null },
    });
    await expect(h.service.uploadKitchenPhoto(undefined as any, adminId)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      h.service.uploadKitchenPhoto(
        { mimetype: 'image/jpeg', size: 6 * 1024 * 1024, buffer: jpegBuffer(64) },
        adminId,
      ),
    ).rejects.toThrow(/5 MB/);
    await expect(
      h.service.uploadKitchenPhoto({ mimetype: 'image/gif', size: 64, buffer: jpegBuffer() }, adminId),
    ).rejects.toThrow(/Unsupported image type/);
    expect(h.client.storage.from).not.toHaveBeenCalled();
  });

  it('cleans up storage best-effort if durable registration fails after upload (mocked)', async () => {
    const h = createHarness({
      rpcImpl: (name) =>
        name === 'admin_register_kitchen_photo_upload'
          ? { data: null, error: { message: 'db failed' } }
          : { data: null },
    });
    await expect(
      h.service.uploadKitchenPhoto({ mimetype: 'image/jpeg', size: 64, buffer: jpegBuffer() }, adminId),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(h.removeCalls.length).toBe(1);
    expect(h.removeCalls[0][0]).toMatch(/^admin-uploads\//);
  });
});

describe('AdminService.cleanupKitchenPhoto (mocked — durable, retry-safe)', () => {
  const adminId = 'admin-1';
  const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
  const tokenHash = hashKitchenPhotoUploadToken(token);

  it('records durable cleanup intent before storage delete and marks cleaned only on confirmed deletion', async () => {
    const events: string[] = [];
    const h = createHarness({
      rpcImpl: (name) => {
        events.push(`rpc:${name}`);
        if (name === 'admin_request_kitchen_photo_upload_cleanup') {
          return { data: [uploadRecord({ token_hash: tokenHash, status: 'cleanup_pending' })] };
        }
        if (name === 'admin_mark_kitchen_photo_upload_cleanup_result') {
          return { data: [{ token_hash: tokenHash }] };
        }
        return { data: null };
      },
    });
    (h.client.storage.from(KITCHEN_PHOTOS_BUCKET).remove as jest.Mock).mockImplementation(async (paths: string[]) => {
      events.push('storage:remove');
      h.removeCalls.push(paths);
      return { data: paths, error: null };
    });

    const result = await h.service.cleanupKitchenPhoto(token, adminId);
    expect(result).toEqual({ cleaned: true });
    expect(events.indexOf('rpc:admin_request_kitchen_photo_upload_cleanup')).toBeLessThan(
      events.indexOf('storage:remove'),
    );
    expect(events.indexOf('storage:remove')).toBeLessThan(
      events.indexOf('rpc:admin_mark_kitchen_photo_upload_cleanup_result'),
    );
    const mark = h.rpcCalls.find((c) => c.name === 'admin_mark_kitchen_photo_upload_cleanup_result');
    expect(mark!.args).toMatchObject({ p_token_hash: tokenHash, p_admin_id: adminId, p_cleaned: true });
  });

  it('keeps record retryable (not cleaned) when storage deletion fails', async () => {
    const h = createHarness({
      removeError: { message: 'temporary storage outage' },
      rpcImpl: (name) => {
        if (name === 'admin_request_kitchen_photo_upload_cleanup') {
          return { data: [uploadRecord({ token_hash: tokenHash })] };
        }
        if (name === 'admin_mark_kitchen_photo_upload_cleanup_result') {
          return { data: [{ token_hash: tokenHash }] };
        }
        return { data: null };
      },
    });
    const result = await h.service.cleanupKitchenPhoto(token, adminId);
    expect(result).toEqual({ cleaned: false, retryable: true });
    const mark = h.rpcCalls.find((c) => c.name === 'admin_mark_kitchen_photo_upload_cleanup_result');
    expect(mark!.args.p_cleaned).toBe(false);
    expect(String(mark!.args.p_error)).toContain('temporary storage outage');
  });

  it('treats already-absent storage object as cleaned (idempotent retry)', async () => {
    const h = createHarness({
      removeError: { message: 'Object not found' },
      rpcImpl: (name) => {
        if (name === 'admin_request_kitchen_photo_upload_cleanup') {
          return { data: [uploadRecord({ token_hash: tokenHash })] };
        }
        if (name === 'admin_mark_kitchen_photo_upload_cleanup_result') {
          return { data: [{ token_hash: tokenHash }] };
        }
        return { data: null };
      },
    });
    const result = await h.service.cleanupKitchenPhoto(token, adminId);
    expect(result).toEqual({ cleaned: true });
    const mark = h.rpcCalls.find((c) => c.name === 'admin_mark_kitchen_photo_upload_cleanup_result');
    expect(mark!.args.p_cleaned).toBe(true);
  });

  it('rejects invalid/expired/foreign ownership tokens via DB-backed ownership checks', async () => {
    const h = createHarness({
      rpcImpl: (name) =>
        name === 'admin_request_kitchen_photo_upload_cleanup'
          ? { data: [], error: null }
          : { data: null },
    });
    await expect(h.service.cleanupKitchenPhoto(token, 'other-admin')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('AdminService.createKitchen with workflow/photo claim (mocked)', () => {
  const adminId = 'admin-1';
  const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
  const kitchenRow = {
    id: 'k1',
    kitchenName: "Asha's Kitchen",
    cookId: 'c1',
    chefName: 'Asha',
    isVerified: false,
    hasMenu: false,
    isVegetarian: null,
    rating: null,
    reviewCount: 0,
    fromPrice: null,
    photoUrl: null,
    tagline: null,
    description: null,
    foodCategories: [],
    availabilityStart: null,
    availabilityEnd: null,
    isActive: true,
    archivedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  it('creates Home Chef through photo-claim RPC when photoUploadToken is provided', async () => {
    const h = createHarness({
      rpcImpl: (name, args) => {
        if (name === 'admin_create_home_chef_with_photo_claim') {
          expect(args.p_token_hash).toBe(hashKitchenPhotoUploadToken(token));
          expect(args.p_kitchen_name).toBe("Asha's Kitchen");
          expect(args.p_blurb).toBe('Home style');
          expect(args).not.toHaveProperty('p_description');
          expect(args.p_food_categories).toEqual(['Meals']);
          expect(args.p_availability_start).toBe('08:00');
          expect(args.p_availability_end).toBe('14:00');
          return { data: { ...kitchenRow, photoUrl: 'https://trusted/photo.jpg' } };
        }
        return { data: null };
      },
    });

    const result = await h.service.createKitchen(
      {
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
        description: 'Home style',
        foodCategories: ['Meals'],
        availabilityStart: '08:00',
        availabilityEnd: '14:00',
        photoUploadToken: token,
      } as any,
      adminId,
    );
    expect(result.photoUrl).toBe('https://trusted/photo.jpg');
    expect(
      h.rpcCalls.find((c) => c.name === 'admin_create_home_chef_with_photo_claim'),
    ).toBeTruthy();
  });

  it('creates no-photo Home Chef through admin_create_home_chef RPC', async () => {
    const h = createHarness({
      rpcImpl: (name, args) => {
        if (name === 'admin_create_home_chef') {
          expect(args.p_photo_url).toBeNull();
          expect(args.p_kitchen_name).toBe("Asha's Kitchen");
          expect(args.p_chef_name).toBe('Asha');
          expect(args.p_food_categories).toEqual(['Meals']);
          return { data: kitchenRow };
        }
        return { data: null };
      },
    });

    const result = await h.service.createKitchen(
      { kitchenName: "Asha's Kitchen", chefName: 'Asha', foodCategories: ['Meals'] } as any,
      adminId,
    );
    expect(result.photoUrl).toBeNull();
    expect(h.rpcCalls.filter((c) => c.name === 'admin_create_home_chef')).toHaveLength(1);
    expect(h.rpcCalls.find((c) => c.name === 'admin_create_home_chef_with_photo_claim')).toBeFalsy();
  });

  it('continues rejecting client-supplied photoUrl', async () => {
    const h = createHarness();
    await expect(
      h.service.createKitchen(
        {
          kitchenName: "Asha's Kitchen",
          chefName: 'Asha',
          photoUrl:
            'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/existing.jpg',
        } as any,
        adminId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.rpcCalls).toHaveLength(0);
  });
});

describe('AdminService.retryPendingKitchenPhotoCleanups (mocked — protected/manual recovery)', () => {
  it('recovers expired/expired-claim uploads and retries pending cleanup batch idempotently', async () => {
    const tokenHash = 'deadbeef';
    const pending = [
      {
        token_hash: tokenHash,
        admin_id: 'admin-1',
        bucket: KITCHEN_PHOTOS_BUCKET,
        storage_path: 'admin-uploads/old.jpg',
      },
    ];
    const h = createHarness({
      rpcImpl: (name) => {
        if (name === 'admin_recover_kitchen_photo_uploads') {
          return {
            data: [
              {
                expiredActiveMovedToCleanupPending: 1,
                expiredClaimsMovedToCleanupPending: 1,
              },
            ],
          };
        }
        if (name === 'admin_list_pending_kitchen_photo_upload_cleanups') return { data: pending };
        if (name === 'admin_mark_kitchen_photo_upload_cleanup_result') return { data: [{ token_hash: tokenHash }] };
        return { data: null };
      },
    });
    const result = await h.service.retryPendingKitchenPhotoCleanups();
    expect(result.recovered).toEqual({
      expiredActiveMovedToCleanupPending: 1,
      expiredClaimsMovedToCleanupPending: 1,
    });
    expect(result.processed).toBe(1);
    expect(result.cleaned).toBe(1);
    expect(result.retryableFailures).toBe(0);
    expect(h.removeCalls).toEqual([[pending[0].storage_path]]);
  });

  it('retains retryable failures when storage delete still fails', async () => {
    const tokenHash = 'deadbeef';
    const pending = [
      {
        token_hash: tokenHash,
        admin_id: 'admin-1',
        bucket: KITCHEN_PHOTOS_BUCKET,
        storage_path: 'admin-uploads/old.jpg',
      },
    ];
    const h = createHarness({
      removeError: { message: 'still down' },
      rpcImpl: (name) => {
        if (name === 'admin_recover_kitchen_photo_uploads') {
          return {
            data: [
              {
                expiredActiveMovedToCleanupPending: 0,
                expiredClaimsMovedToCleanupPending: 0,
              },
            ],
          };
        }
        if (name === 'admin_list_pending_kitchen_photo_upload_cleanups') return { data: pending };
        if (name === 'admin_mark_kitchen_photo_upload_cleanup_result') return { data: [{ token_hash: tokenHash }] };
        return { data: null };
      },
    });
    const result = await h.service.retryPendingKitchenPhotoCleanups();
    expect(result.processed).toBe(1);
    expect(result.cleaned).toBe(0);
    expect(result.retryableFailures).toBe(1);
    const mark = h.rpcCalls.find((c) => c.name === 'admin_mark_kitchen_photo_upload_cleanup_result');
    expect(mark!.args.p_cleaned).toBe(false);
  });

  it('logs explicit maintenance audit scope/actor for manual retry endpoint', async () => {
    const h = createHarness({
      rpcImpl: (name) => {
        if (name === 'admin_recover_kitchen_photo_uploads') {
          return {
            data: [
              {
                expiredActiveMovedToCleanupPending: 0,
                expiredClaimsMovedToCleanupPending: 0,
              },
            ],
          };
        }
        if (name === 'admin_list_pending_kitchen_photo_upload_cleanups') return { data: [] };
        return { data: null };
      },
    });
    const warnSpy = jest
      .spyOn((h.service as any).logger, 'warn')
      .mockImplementation(() => undefined);

    const result = await h.service.retryPendingKitchenPhotoCleanups(
      '12345678-admin-actor',
    );

    expect(result).toMatchObject({
      recovered: {
        expiredActiveMovedToCleanupPending: 0,
        expiredClaimsMovedToCleanupPending: 0,
      },
      processed: 0,
      cleaned: 0,
      retryableFailures: 0,
    });
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Manual kitchen photo cleanup maintenance retry requested actor=12345678'),
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('Manual kitchen photo cleanup maintenance retry completed actor=12345678'),
    );
  });
});
