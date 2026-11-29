import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AdminService } from './admin.service';

function createHarness(opts?: { rpcImpl?: (name: string, args: any) => any; storageRemove?: any }) {
  const rpcCalls: Array<{ name: string; args: any }> = [];
  const removeCalls: Array<{ bucket: string; paths: string[] }> = [];
  const rpcImpl = opts?.rpcImpl ?? (() => ({ data: null, error: null }));
  const client: any = {
    rpc: jest.fn(async (name: string, args: any) => {
      rpcCalls.push({ name, args });
      return rpcImpl(name, args);
    }),
    storage: {
      from: jest.fn((bucket: string) => ({
        remove: jest.fn(async (paths: string[]) => {
          removeCalls.push({ bucket, paths });
          if (opts?.storageRemove) return opts.storageRemove(bucket, paths);
          return { data: [], error: null };
        }),
      })),
    },
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
    })),
  };
  const service = new AdminService(client as any);
  return { service, client, rpcCalls, removeCalls };
}

describe('AdminService kitchen workflow (mocked)', () => {
  it('creates a kitchen with workflow fields through admin_create_home_chef', async () => {
    const { service, rpcCalls } = createHarness({
      rpcImpl: (name) => {
        if (name === 'admin_create_home_chef') {
          return {
            data: {
              id: 'k1',
              kitchenName: 'Asha Kitchen',
              cookId: 'c1',
              chefName: 'Asha',
              isVerified: false,
              hasMenu: false,
              isVegetarian: true,
              rating: null,
              reviewCount: 0,
              fromPrice: 120,
              photoUrl: null,
              tagline: 'Home meals',
              description: 'Fresh meals',
              foodCategories: ['Meals', 'Lunch'],
              availabilityStart: '08:00:00',
              availabilityEnd: '14:00:00',
              isActive: true,
              archivedAt: null,
              createdAt: '2026-01-01T00:00:00.000Z',
            },
            error: null,
          };
        }
        return { data: null, error: null };
      },
    });

    const result = await service.createKitchen(
      {
        kitchenName: 'Asha Kitchen',
        chefName: 'Asha',
        description: 'Fresh meals',
        tagline: 'Home meals',
        foodCategories: ['Meals', 'Lunch'],
        availabilityStart: '08:00',
        availabilityEnd: '14:00',
        isVegetarian: true,
        fromPrice: 120,
        offerType: 'meals-snacks',
      } as any,
      'admin-1',
    );

    expect(result.foodCategories).toEqual(['Meals', 'Lunch']);
    expect(result.availabilityStart).toBe('08:00:00');
    expect(result.isActive).toBe(true);
    const rpc = rpcCalls.find((c) => c.name === 'admin_create_home_chef');
    expect(rpc?.args.p_food_categories).toEqual(['Meals', 'Lunch']);
    expect(rpc?.args.p_availability_start).toBe('08:00');
    expect(rpc?.args.p_availability_end).toBe('14:00');
  });

  it('archives/deletes through admin_delete_or_archive_kitchen RPC', async () => {
    const { service } = createHarness({
      rpcImpl: (name) => {
        if (name === 'admin_delete_or_archive_kitchen') {
          return {
            data: {
              action: 'archived',
              kitchenId: 'k1',
              kitchenName: 'Asha Kitchen',
              photoUrl: null,
              storagePath: null,
              bucket: null,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      },
    });

    await expect(service.deleteKitchen('k1', 'admin-1')).resolves.toMatchObject({
      action: 'archived',
      kitchenId: 'k1',
    });
  });

  it('maps missing kitchen to NotFoundException', async () => {
    const { service } = createHarness({
      rpcImpl: (name) => {
        if (name === 'admin_delete_or_archive_kitchen') {
          return { data: null, error: { code: 'P0002', message: 'Kitchen not found' } };
        }
        return { data: null, error: null };
      },
    });
    await expect(service.deleteKitchen('missing', 'admin-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('maps missing delete RPC to ServiceUnavailableException', async () => {
    const { service } = createHarness({
      rpcImpl: (name) => {
        if (name === 'admin_delete_or_archive_kitchen') {
          return {
            data: null,
            error: { code: '42883', message: 'function admin_delete_or_archive_kitchen does not exist' },
          };
        }
        return { data: null, error: null };
      },
    });
    await expect(service.deleteKitchen('k1', 'admin-1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
