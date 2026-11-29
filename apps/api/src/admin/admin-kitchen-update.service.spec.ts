import { createKitchenPhotoUploadClaimId, hashKitchenPhotoUploadToken } from './admin-kitchen-photo-upload';
import { AdminService } from './admin.service';

const updateResult = {
  id: 'kitchen-1',
  kitchenName: 'Asha Kitchen',
  cookId: 'cook-1',
  chefName: 'Asha',
  isVerified: false,
  hasMenu: true,
  isVegetarian: true,
  rating: null,
  adminRating: 4.7,
  reviewCount: 0,
  fromPrice: 120,
  photoUrl: 'https://storage.example/kitchen.jpg',
  createdAt: '2026-01-01T00:00:00.000Z',
  tagline: null,
  description: null,
  foodCategories: ['Meals'],
  availabilityStart: '18:00:00',
  availabilityEnd: '21:00:00',
  isActive: true,
  archivedAt: null,
};

function createHarness(rpc: (name: string, args: Record<string, unknown>) => unknown) {
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const removed: string[][] = [];
  const client = {
    rpc: jest.fn(async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return rpc(name, args);
    }),
    storage: {
      from: jest.fn(() => ({
        remove: jest.fn(async (paths: string[]) => {
          removed.push(paths);
          return { data: [], error: null };
        }),
      })),
    },
  };
  return {
    service: new AdminService(client as never),
    rpcCalls,
    removed,
  };
}

describe('AdminService.updateKitchen', () => {
  it('updates admin rating without changing the existing photo when no replacement token is sent', async () => {
    const { service, rpcCalls } = createHarness(async (name) =>
      name === 'admin_update_home_chef_photo_and_rating'
        ? { data: updateResult, error: null }
        : { data: null, error: null },
    );

    await expect(
      service.updateKitchen('kitchen-1', { adminRating: null }, 'admin-1'),
    ).resolves.toMatchObject({ adminRating: 4.7 });

    expect(rpcCalls).toEqual([
      {
        name: 'admin_update_home_chef_photo_and_rating',
        args: {
          p_kitchen_id: 'kitchen-1',
          p_admin_id: 'admin-1',
          p_admin_rating: null,
          p_token_hash: null,
          p_claim_id: null,
        },
      },
    ]);
  });

  it('sends only the server-upload token hash to the atomic update RPC', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const tokenHash = hashKitchenPhotoUploadToken(token);
    const claimId = createKitchenPhotoUploadClaimId(tokenHash, 'admin-1');
    const { service, rpcCalls } = createHarness(async (name) => {
      if (name === 'admin_update_home_chef_photo_and_rating') {
        return { data: updateResult, error: null };
      }
      return { data: null, error: null };
    });

    await service.updateKitchen(
      'kitchen-1',
      { adminRating: 4.7, photoUploadToken: token },
      'admin-1',
    );

    expect(rpcCalls).toEqual([{
      name: 'admin_update_home_chef_photo_and_rating',
      args: {
        p_kitchen_id: 'kitchen-1',
        p_admin_id: 'admin-1',
        p_admin_rating: 4.7,
        p_token_hash: tokenHash,
        p_claim_id: claimId,
      },
    }]);
    expect(JSON.stringify(rpcCalls)).not.toContain(token);
  });

  it('cleans an unconsumed upload after the atomic update fails', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const tokenHash = hashKitchenPhotoUploadToken(token);
    const claimId = createKitchenPhotoUploadClaimId(tokenHash, 'admin-1');
    const { service, rpcCalls, removed } = createHarness(async (name) => {
      if (name === 'admin_update_home_chef_photo_and_rating') {
        return { data: null, error: { message: 'update failed', code: 'XX000' } };
      }
      if (name === 'admin_release_claimed_kitchen_photo_upload_for_cleanup') {
        return {
          data: null,
          error: { message: 'upload claim cannot be released for cleanup' },
        };
      }
      if (name === 'admin_request_kitchen_photo_upload_cleanup') {
        return {
          data: {
            status: 'cleanup_pending',
            bucket: 'kitchen-photos',
            storagePath: 'admin-uploads/replacement.jpg',
            adminId: 'admin-1',
          },
          error: null,
        };
      }
      if (name === 'admin_mark_kitchen_photo_upload_cleanup_result') {
        return { data: { status: 'cleaned', ok: true }, error: null };
      }
      return { data: null, error: null };
    });

    await expect(
      service.updateKitchen(
        'kitchen-1',
        { adminRating: 4.7, photoUploadToken: token },
        'admin-1',
      ),
    ).rejects.toThrow('Unable to update home chef.');

    expect(rpcCalls.map(({ name }) => name)).toContain(
      'admin_request_kitchen_photo_upload_cleanup',
    );
    expect(removed).toEqual([['admin-uploads/replacement.jpg']]);
  });

  it('never deletes an upload after a failure indicates the token was consumed', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const tokenHash = hashKitchenPhotoUploadToken(token);
    const claimId = createKitchenPhotoUploadClaimId(tokenHash, 'admin-1');
    const { service, rpcCalls, removed } = createHarness(async (name) => {
      if (name === 'admin_update_home_chef_photo_and_rating') {
        return { data: null, error: { message: 'upload consume claim mismatch', code: 'P0006' } };
      }
      if (name === 'admin_release_claimed_kitchen_photo_upload_for_cleanup') {
        return { data: null, error: { message: 'upload already consumed' } };
      }
      return { data: null, error: null };
    });

    await expect(
      service.updateKitchen(
        'kitchen-1',
        { adminRating: 4.7, photoUploadToken: token },
        'admin-1',
      ),
    ).rejects.toThrow('Unable to update home chef.');

    expect(rpcCalls.map(({ name }) => name)).toContain(
      'admin_release_claimed_kitchen_photo_upload_for_cleanup',
    );
    expect(removed).toHaveLength(0);
  });

  it('retains the original claim after a status-0 transport error and retries the same payload', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    let updateCalls = 0;
    const { service, rpcCalls, removed } = createHarness(async (name) => {
      if (name !== 'admin_update_home_chef_photo_and_rating') {
        return { data: null, error: null };
      }
      updateCalls += 1;
      if (updateCalls === 1) {
        return {
          data: null,
          error: {
            message: 'FetchError: request failed',
            code: '',
          },
          status: 0,
          statusText: '',
        };
      }
      return { data: updateResult, error: null, status: 200, statusText: 'OK' };
    });
    const body = { adminRating: 4.7, photoUploadToken: token };

    await expect(
      service.updateKitchen('kitchen-1', body, 'admin-1'),
    ).rejects.toThrow('Update outcome is unknown');
    await expect(
      service.updateKitchen('kitchen-1', body, 'admin-1'),
    ).resolves.toMatchObject({ photoUrl: updateResult.photoUrl });

    const updateCallsRecorded = rpcCalls.filter(
      ({ name }) => name === 'admin_update_home_chef_photo_and_rating',
    );
    expect(updateCallsRecorded).toHaveLength(2);
    expect(updateCallsRecorded[0]?.args).toEqual(updateCallsRecorded[1]?.args);
    expect(rpcCalls.some(({ name }) => name.includes('cleanup'))).toBe(false);
    expect(removed).toHaveLength(0);
  });

  it('treats a thrown transport error as uncertain and retains the claim', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const { service, rpcCalls, removed } = createHarness(async (name) => {
      if (name === 'admin_update_home_chef_photo_and_rating') {
        throw new TypeError('fetch failed');
      }
      return { data: null, error: null };
    });

    await expect(
      service.updateKitchen(
        'kitchen-1',
        { adminRating: 4.7, photoUploadToken: token },
        'admin-1',
      ),
    ).rejects.toThrow('Update outcome is unknown');

    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls.some(({ name }) => name.includes('cleanup'))).toBe(false);
    expect(removed).toHaveLength(0);
  });

  it('accepts a same-payload retry for a consumed photo claim', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const { service, rpcCalls, removed } = createHarness(async (name) =>
      name === 'admin_update_home_chef_photo_and_rating'
        ? { data: updateResult, error: null }
        : { data: null, error: null },
    );
    const body = { adminRating: 4.7, photoUploadToken: token };

    await expect(
      service.updateKitchen('kitchen-1', body, 'admin-1'),
    ).resolves.toMatchObject({ photoUrl: updateResult.photoUrl });
    await expect(
      service.updateKitchen('kitchen-1', body, 'admin-1'),
    ).resolves.toMatchObject({ photoUrl: updateResult.photoUrl });

    const updateCalls = rpcCalls.filter(
      ({ name }) => name === 'admin_update_home_chef_photo_and_rating',
    );
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[0]?.args).toEqual(updateCalls[1]?.args);
    expect(updateCalls[0]?.args.p_admin_rating).toBe(4.7);
    expect(removed).toHaveLength(0);
  });

  it('rejects a changed-rating retry without cleaning the consumed photo claim', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const { service, rpcCalls, removed } = createHarness(async (name, args) => {
      if (name !== 'admin_update_home_chef_photo_and_rating') {
        return { data: null, error: null };
      }
      if (args.p_admin_rating === 4.7) {
        return { data: updateResult, error: null };
      }
      return {
        data: null,
        error: {
          code: 'P0006',
          message: 'photo update retry payload mismatch',
        },
      };
    });

    await service.updateKitchen(
      'kitchen-1',
      { adminRating: 4.7, photoUploadToken: token },
      'admin-1',
    );
    await expect(
      service.updateKitchen(
        'kitchen-1',
        { adminRating: 3.2, photoUploadToken: token },
        'admin-1',
      ),
    ).rejects.toThrow('Retry the original save before changing the rating.');

    expect(
      rpcCalls
        .filter(({ name }) => name === 'admin_update_home_chef_photo_and_rating')
        .map(({ args }) => args.p_admin_rating),
    ).toEqual([4.7, 3.2]);
    expect(rpcCalls.some(({ name }) => name.includes('cleanup'))).toBe(false);
    expect(removed).toHaveLength(0);
  });

  it('fails closed for a consumed claim without a pre-migration rating snapshot', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const { service, rpcCalls, removed } = createHarness(async (name) => {
      if (name === 'admin_update_home_chef_photo_and_rating') {
        return {
          data: null,
          error: {
            code: 'P0007',
            message:
              'legacy consumed photo claim cannot validate the original rating; refresh kitchen details',
          },
          status: 409,
          statusText: 'Conflict',
        };
      }
      return { data: null, error: null };
    });

    await expect(
      service.updateKitchen(
        'kitchen-1',
        { adminRating: 4.7, photoUploadToken: token },
        'admin-1',
      ),
    ).rejects.toThrow('Refresh kitchen details');

    expect(rpcCalls).toHaveLength(1);
    expect(removed).toHaveLength(0);
  });

  it('allows a separate rating-only update after photo replacement succeeds', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const { service, rpcCalls } = createHarness(async (name, args) =>
      name === 'admin_update_home_chef_photo_and_rating'
        ? {
            data: {
              ...updateResult,
              adminRating: args.p_admin_rating,
              photoUrl: updateResult.photoUrl,
            },
            error: null,
          }
        : { data: null, error: null },
    );

    await service.updateKitchen(
      'kitchen-1',
      { adminRating: 4.7, photoUploadToken: token },
      'admin-1',
    );
    await expect(
      service.updateKitchen('kitchen-1', { adminRating: 3.2 }, 'admin-1'),
    ).resolves.toMatchObject({
      adminRating: 3.2,
      photoUrl: updateResult.photoUrl,
    });

    const updateCalls = rpcCalls.filter(
      ({ name }) => name === 'admin_update_home_chef_photo_and_rating',
    );
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[1]?.args).toMatchObject({
      p_admin_rating: 3.2,
      p_token_hash: null,
      p_claim_id: null,
    });
  });

  describe('AdminService.setKitchenActive', () => {
    it.each([true, false])(
      'sets kitchen is_active to %s through the Admin-authorized RPC',
      async (isActive) => {
        const status = { id: 'kitchen-1', isActive, archivedAt: null };
        const { service, rpcCalls } = createHarness(async (name) =>
          name === 'admin_set_kitchen_active'
            ? { data: status, error: null }
            : { data: null, error: null },
        );

        await expect(
          service.setKitchenActive('kitchen-1', isActive, 'admin-1'),
        ).resolves.toEqual(status);
        expect(rpcCalls).toEqual([
          {
            name: 'admin_set_kitchen_active',
            args: {
              p_kitchen_id: 'kitchen-1',
              p_admin_id: 'admin-1',
              p_is_active: isActive,
            },
          },
        ]);
      },
    );

    it('refuses archived kitchens and does not issue another update', async () => {
      const { service, rpcCalls } = createHarness(async () => ({
        data: null,
        error: { message: 'archived kitchen cannot be enabled or disabled' },
      }));

      await expect(
        service.setKitchenActive('kitchen-1', true, 'admin-1'),
      ).rejects.toThrow('Archived kitchens cannot be enabled or disabled');
      expect(rpcCalls).toHaveLength(1);
    });
  });

  it('retries the same update claim after a lost response without reclaiming or deleting the consumed upload', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const tokenHash = hashKitchenPhotoUploadToken(token);
    let updateCalls = 0;
    const { service, rpcCalls, removed } = createHarness(async (name) => {
      if (name === 'admin_update_home_chef_photo_and_rating') {
        updateCalls += 1;
        if (updateCalls === 1) throw new Error('network response lost');
        return { data: updateResult, error: null };
      }
      return { data: null, error: null };
    });

    await expect(
      service.updateKitchen(
        'kitchen-1',
        { adminRating: 4.7, photoUploadToken: token },
        'admin-1',
      ),
    ).rejects.toThrow('Update outcome is unknown');
    await expect(
      service.updateKitchen(
        'kitchen-1',
        { adminRating: 4.7, photoUploadToken: token },
        'admin-1',
      ),
    ).resolves.toMatchObject({ photoUrl: updateResult.photoUrl });

    const updateCallsRecorded = rpcCalls.filter(
      ({ name }) => name === 'admin_update_home_chef_photo_and_rating',
    );
    expect(updateCallsRecorded).toHaveLength(2);
    expect(updateCallsRecorded[0]?.args).toEqual(updateCallsRecorded[1]?.args);
    expect(updateCallsRecorded[0]?.args.p_token_hash).toBe(tokenHash);
    expect(rpcCalls.some(({ name }) => name === 'admin_claim_kitchen_photo_upload')).toBe(false);
    expect(rpcCalls.some(({ name }) => name.includes('cleanup'))).toBe(false);
    expect(removed).toHaveLength(0);
  });
});
