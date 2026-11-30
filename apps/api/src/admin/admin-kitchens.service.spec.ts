import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import {
  createKitchenPhotoUploadClaimId,
  hashKitchenPhotoUploadToken,
} from './admin-kitchen-photo-upload';

/**
 * Mocked unit tests only — do not hit a live database.
 */

type FilterCall = { op: string; col?: string; val: string | string[] };

function createKitchensMockClient(options: {
  listRows?: unknown[];
  listCount?: number;
  listError?: { message: string } | null;
  /** Available dish rows returned from dishes (is_available = true filter applied by service). */
  availableDishRows?: Array<{ kitchen_id: string }>;
  dishesError?: { message: string } | null;
  /** Cook ids returned from display_name ilike when q is set. */
  matchingCookIds?: string[];
  cookSearchError?: { message: string } | null;
}) {
  const {
    listRows = [],
    listCount = listRows.length,
    listError = null,
    availableDishRows = [],
    dishesError = null,
    matchingCookIds = [],
    cookSearchError = null,
  } = options;

  const filters: FilterCall[] = [];
  const dishFilters: FilterCall[] = [];
  const cookFilters: FilterCall[] = [];
  const orders: Array<{ col: string; ascending: boolean }> = [];
  let lastRange: { from: number; to: number } | null = null;
  let dishesQueried = false;
  let cooksQueried = false;

  function createKitchensBuilder() {
    const builder: Record<string, unknown> = {};
    builder.select = jest.fn(() => builder);
    builder.eq = jest.fn((col: string, val: string | boolean) => {
      filters.push({ op: 'eq', col, val: String(val) });
      return builder;
    });
    builder.ilike = jest.fn((col: string, val: string) => {
      filters.push({ op: 'ilike', col, val });
      return builder;
    });
    builder.or = jest.fn((val: string) => {
      filters.push({ op: 'or', val });
      return builder;
    });
    builder.order = jest.fn((col: string, opts: { ascending: boolean }) => {
      orders.push({ col, ascending: opts.ascending });
      return builder;
    });
    builder.range = jest.fn((from: number, to: number) => {
      lastRange = { from, to };
      return builder;
    });
    builder.then = (
      onFulfilled?: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) =>
      Promise.resolve({
        data: listError ? null : listRows,
        error: listError,
        count: listError ? null : listCount,
      }).then(onFulfilled, onRejected);
    return builder;
  }

  function createCooksSearchBuilder() {
    const builder: Record<string, unknown> = {};
    builder.select = jest.fn(() => builder);
    builder.ilike = jest.fn((col: string, val: string) => {
      cookFilters.push({ op: 'ilike', col, val });
      return builder;
    });
    builder.limit = jest.fn(() => builder);
    builder.then = (
      onFulfilled?: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) =>
      Promise.resolve({
        data: cookSearchError
          ? null
          : matchingCookIds.map((id) => ({ id })),
        error: cookSearchError,
      }).then(onFulfilled, onRejected);
    return builder;
  }

  function createDishesBuilder() {
    const builder: Record<string, unknown> = {};
    builder.select = jest.fn(() => builder);
    builder.eq = jest.fn((col: string, val: string | boolean) => {
      dishFilters.push({ op: 'eq', col, val: String(val) });
      return builder;
    });
    builder.in = jest.fn((col: string, val: string[]) => {
      dishFilters.push({ op: 'in', col, val });
      return builder;
    });
    builder.then = (
      onFulfilled?: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) =>
      Promise.resolve({
        data: dishesError ? null : availableDishRows,
        error: dishesError,
      }).then(onFulfilled, onRejected);
    return builder;
  }

  return {
    filters,
    dishFilters,
    cookFilters,
    getOrders: () => orders,
    getLastRange: () => lastRange,
    wasDishesQueried: () => dishesQueried,
    wasCooksQueried: () => cooksQueried,
    client: {
      from: jest.fn((table: string) => {
        if (table === 'kitchens') return createKitchensBuilder();
        if (table === 'cooks') {
          cooksQueried = true;
          return createCooksSearchBuilder();
        }
        if (table === 'dishes') {
          dishesQueried = true;
          return createDishesBuilder();
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    },
  };
}

function kitchenRow(
  id: string,
  name: string,
  cook: Partial<{
    id: string;
    display_name: string;
    has_menu: boolean;
    is_verified: boolean;
    is_vegetarian: boolean | null;
    rating: number | null;
    admin_rating: number | null;
    review_count: number;
    from_price: number | null;
    photo_url: string | null;
  }> = {},
) {
  return {
    id,
    name,
    created_at: '2026-11-14T00:00:01.000Z',
    cook: {
      id: cook.id ?? `cook-${id}`,
      display_name: cook.display_name ?? name,
      // Stale flag must not drive admin hasMenu — tests set this opposite of dishes.
      has_menu: cook.has_menu ?? false,
      is_verified: cook.is_verified ?? true,
      is_vegetarian: cook.is_vegetarian === undefined ? true : cook.is_vegetarian,
      rating: cook.rating === undefined ? 4.5 : cook.rating,
      admin_rating: cook.admin_rating ?? null,
      review_count: cook.review_count ?? 12,
      from_price: cook.from_price === undefined ? 99 : cook.from_price,
      photo_url: cook.photo_url ?? null,
    },
  };
}

const SWATHI_ID = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11';
const KAVITA_ID = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b12';
const MONICA_ID = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b13';
const EMPTY_ID = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b99';

const sampleRow = kitchenRow(SWATHI_ID, "Swathi's Kitchen", {
  id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  display_name: 'Swathi',
  has_menu: true,
  is_verified: true,
  admin_rating: 4.7,
});

describe('AdminService.listKitchens', () => {
  it('lists kitchens with default pagination and mapping', async () => {
    const mock = createKitchensMockClient({
      listRows: [sampleRow],
      listCount: 1,
      availableDishRows: [{ kitchen_id: SWATHI_ID }],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listKitchens({});

    expect(result.total).toBe(1);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(20);
    expect(result.sort).toBe('created_at');
    expect(result.order).toBe('desc');
    expect(result.items[0]).toEqual({
      id: sampleRow.id,
      kitchenName: "Swathi's Kitchen",
      cookId: sampleRow.cook.id,
      chefName: 'Swathi',
      isVerified: true,
      hasMenu: true,
      isVegetarian: true,
      rating: 4.5,
      adminRating: 4.7,
      reviewCount: 12,
      fromPrice: 99,
      photoUrl: null,
      createdAt: sampleRow.created_at,
      tagline: null,
      description: null,
      foodCategories: [],
      availabilityStart: null,
      availabilityEnd: null,
      isActive: true,
      archivedAt: null,
    });
    expect(mock.getOrders()).toEqual([
      { col: 'created_at', ascending: false },
      { col: 'id', ascending: true },
    ]);
    expect(mock.getLastRange()).toEqual({ from: 0, to: 19 });
    expect(mock.dishFilters).toContainEqual({
      op: 'eq',
      col: 'is_available',
      val: 'true',
    });
  });

  it('returns hasMenu true when kitchen has available dishes even if cooks.has_menu is false', async () => {
    const row = kitchenRow(KAVITA_ID, "Kavita's Kitchen", {
      display_name: 'Kavita',
      has_menu: false,
    });
    const mock = createKitchensMockClient({
      listRows: [row],
      availableDishRows: [
        { kitchen_id: KAVITA_ID },
        { kitchen_id: KAVITA_ID },
      ],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listKitchens({});
    expect(result.items[0]?.hasMenu).toBe(true);
  });

  it('returns hasMenu false when kitchen has no dish rows', async () => {
    const row = kitchenRow(EMPTY_ID, 'Empty Kitchen', {
      display_name: 'Empty',
      has_menu: true,
    });
    const mock = createKitchensMockClient({
      listRows: [row],
      availableDishRows: [],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listKitchens({});
    expect(result.items[0]?.hasMenu).toBe(false);
  });

  it('returns hasMenu false when kitchen only has unavailable dishes', async () => {
    // Service only queries is_available=true; unavailable dishes never appear in availableDishRows.
    const row = kitchenRow(MONICA_ID, "Monica's Kitchen", {
      display_name: 'Monica',
      has_menu: true,
    });
    const mock = createKitchensMockClient({
      listRows: [row],
      availableDishRows: [],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listKitchens({});
    expect(result.items[0]?.hasMenu).toBe(false);
    expect(mock.dishFilters).toContainEqual({
      op: 'eq',
      col: 'is_available',
      val: 'true',
    });
  });

  it('maps hasMenu per kitchen across mixed available-dish counts', async () => {
    const rows = [
      kitchenRow(SWATHI_ID, "Swathi's Kitchen", {
        display_name: 'Swathi',
        has_menu: false,
      }),
      kitchenRow(KAVITA_ID, "Kavita's Kitchen", {
        display_name: 'Kavita',
        has_menu: true,
      }),
      kitchenRow(MONICA_ID, "Monica's Kitchen", {
        display_name: 'Monica',
        has_menu: true,
      }),
      kitchenRow(EMPTY_ID, 'No Dishes Kitchen', {
        display_name: 'None',
        has_menu: true,
      }),
    ];
    const mock = createKitchensMockClient({
      listRows: rows,
      listCount: 4,
      availableDishRows: [
        { kitchen_id: SWATHI_ID },
        { kitchen_id: KAVITA_ID },
        { kitchen_id: KAVITA_ID },
        { kitchen_id: MONICA_ID },
      ],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listKitchens({});

    expect(result.items.map((item) => [item.kitchenName, item.hasMenu])).toEqual([
      ["Swathi's Kitchen", true],
      ["Kavita's Kitchen", true],
      ["Monica's Kitchen", true],
      ['No Dishes Kitchen', false],
    ]);
    expect(mock.wasDishesQueried()).toBe(true);
    expect(mock.dishFilters).toContainEqual({
      op: 'in',
      col: 'kitchen_id',
      val: [SWATHI_ID, KAVITA_ID, MONICA_ID, EMPTY_ID],
    });
  });

  it('skips dishes lookup when the kitchen page is empty', async () => {
    const mock = createKitchensMockClient({ listRows: [], listCount: 0 });
    const service = new AdminService(mock.client as never);
    await service.listKitchens({});
    expect(mock.wasDishesQueried()).toBe(false);
  });

  it('searches chef names via cooks lookup then kitchen name OR cook_id (mocked)', async () => {
    const cookId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
    const mock = createKitchensMockClient({
      listRows: [],
      listCount: 0,
      matchingCookIds: [cookId],
    });
    const service = new AdminService(mock.client as never);
    await service.listKitchens({ q: 'Inchara' });

    expect(mock.wasCooksQueried()).toBe(true);
    expect(mock.cookFilters).toContainEqual({
      op: 'ilike',
      col: 'display_name',
      val: '%Inchara%',
    });
    expect(mock.filters).toContainEqual({
      op: 'or',
      val: `name.ilike."%Inchara%",cook_id.in.(${cookId})`,
    });
  });

  it('falls back to kitchen-name ilike when no chef display_name matches (mocked)', async () => {
    const mock = createKitchensMockClient({
      listRows: [],
      listCount: 0,
      matchingCookIds: [],
    });
    const service = new AdminService(mock.client as never);
    await service.listKitchens({ q: 'Swa%_thi' });

    expect(mock.cookFilters).toContainEqual({
      op: 'ilike',
      col: 'display_name',
      val: '%Swa\\%\\_thi%',
    });
    expect(mock.filters).toContainEqual({
      op: 'ilike',
      col: 'name',
      val: '%Swa\\%\\_thi%',
    });
  });

  it('maps chef-name search failures to Unable to load admin kitchens (mocked)', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const mock = createKitchensMockClient({
      cookSearchError: { message: 'cooks search failed' },
    });
    const service = new AdminService(mock.client as never);
    await expect(service.listKitchens({ q: 'Inchara' })).rejects.toMatchObject({
      message: 'Unable to load admin kitchens.',
    });
    logSpy.mockRestore();
  });

  it('filters by verification status', async () => {
    const mock = createKitchensMockClient({ listRows: [], listCount: 0 });
    const service = new AdminService(mock.client as never);
    await service.listKitchens({ verified: false });

    expect(mock.filters).toContainEqual({
      op: 'eq',
      col: 'cooks.is_verified',
      val: 'false',
    });
  });

  it('applies pagination range for page 2', async () => {
    const mock = createKitchensMockClient({ listRows: [], listCount: 45 });
    const service = new AdminService(mock.client as never);
    const result = await service.listKitchens({ page: 2, pageSize: 10 });

    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(10);
    expect(result.totalPages).toBe(5);
    expect(mock.getLastRange()).toEqual({ from: 10, to: 19 });
  });

  it('sorts by kitchen name ascending when requested', async () => {
    const mock = createKitchensMockClient({ listRows: [], listCount: 0 });
    const service = new AdminService(mock.client as never);
    await service.listKitchens({ sort: 'name', order: 'asc' });

    expect(mock.getOrders()[0]).toEqual({ col: 'name', ascending: true });
  });

  it('maps null vegetarian as null and cook array embeds', async () => {
    const mock = createKitchensMockClient({
      listRows: [
        {
          ...sampleRow,
          cook: [{ ...sampleRow.cook, is_vegetarian: null, rating: null }],
        },
      ],
      listCount: 1,
      availableDishRows: [{ kitchen_id: SWATHI_ID }],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listKitchens({});
    expect(result.items[0]?.isVegetarian).toBeNull();
    expect(result.items[0]?.rating).toBeNull();
  });

  it('surfaces service unavailable when the admin client is missing', async () => {
    const service = new AdminService(null);
    await expect(service.listKitchens({})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('logs the Supabase error then returns a generic 503', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const mock = createKitchensMockClient({
      listError: { message: 'permission denied for table cooks' },
    });
    const service = new AdminService(mock.client as never);
    await expect(service.listKitchens({})).rejects.toMatchObject({
      message: 'Unable to load admin kitchens.',
    });
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('permission denied for table cooks'),
    );
    logSpy.mockRestore();
  });

  it('logs dishes lookup failures and returns a generic 503', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const mock = createKitchensMockClient({
      listRows: [sampleRow],
      dishesError: { message: 'permission denied for table dishes' },
    });
    const service = new AdminService(mock.client as never);
    await expect(service.listKitchens({})).rejects.toMatchObject({
      message: 'Unable to load admin kitchens.',
    });
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('permission denied for table dishes'),
    );
    logSpy.mockRestore();
  });
});

describe('AdminService.createKitchen', () => {
  function createRpcMockClient(options: {
    data?: unknown;
    error?: { message: string } | null;
    rpcImpl?: (name: string, args: unknown) => { data?: unknown; error?: { message: string } | null };
  }) {
    const calls: unknown[] = [];
    return {
      calls,
      client: {
        rpc: jest.fn(async (name: string, args: unknown) => {
          calls.push(args);
          if (options.rpcImpl) {
            return options.rpcImpl(name, args);
          }
          return {
            data: options.error ? null : (options.data ?? null),
            error: options.error ?? null,
          };
        }),
      },
    };
  }

  const successPayload = {
    id: 'kitchen-new',
    kitchenName: "Asha's Kitchen",
    cookId: 'cook-new',
    chefName: 'Asha',
    isVerified: false,
    hasMenu: false,
    isVegetarian: true,
    rating: null,
    adminRating: null,
    reviewCount: 0,
    fromPrice: 80,
    photoUrl: null,
    createdAt: '2026-11-24T10:00:01.000Z',
  };

  it('creates via atomic RPC and forces is_verified false', async () => {
    const mock = createRpcMockClient({ data: successPayload });
    const service = new AdminService(mock.client as never);
    const result = await service.createKitchen({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      fromPrice: 80,
      isVegetarian: true,
    });

    expect(mock.client.rpc).toHaveBeenCalledWith(
      'admin_create_home_chef',
      expect.objectContaining({
        p_kitchen_name: "Asha's Kitchen",
        p_chef_name: 'Asha',
        p_from_price: 80,
        p_is_vegetarian: true,
        p_photo_url: null,
      }),
    );
    expect(result.isVerified).toBe(false);
    expect(result.hasMenu).toBe(false);
    expect(result.fromPrice).toBe(80);
    expect(result.photoUrl).toBeNull();
  });

  it('creates a kitchen with its public rating and review count', async () => {
    const mock = createRpcMockClient({
      data: { ...successPayload, rating: 4.8, reviewCount: 126 },
    });
    const service = new AdminService(mock.client as never);

    const result = await service.createKitchen({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      rating: 4.8,
      reviewCount: 126,
    });

    expect(mock.client.rpc).toHaveBeenCalledWith(
      'admin_create_home_chef_with_review_summary',
      expect.objectContaining({
        p_kitchen_name: "Asha's Kitchen",
        p_chef_name: 'Asha',
        p_rating: 4.8,
        p_review_count: 126,
      }),
    );
    expect(result.rating).toBe(4.8);
    expect(result.reviewCount).toBe(126);
  });

  it('rejects client-supplied photoUrl in the admin create flow', async () => {
    const photoUrl =
      'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/admin-uploads/abcd.jpg';
    const mock = createRpcMockClient({
      data: { ...successPayload, photoUrl },
    });
    const service = new AdminService(mock.client as never);

    await expect(
      service.createKitchen({
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
        photoUrl: photoUrl as any,
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Client-supplied photo URLs are not allowed'),
    });
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it('accepts photoUploadToken and creates through photo-claim RPC', async () => {
    const mock = createRpcMockClient({
      rpcImpl: (name: string) => {
        if (name === 'admin_create_home_chef_with_photo_claim') {
          return {
            data: {
              ...successPayload,
              photoUrl: 'https://trusted/photo.jpg',
              description: 'Fresh home meals',
              foodCategories: ['Meals', 'Lunch'],
              availabilityStart: '08:00:00',
              availabilityEnd: '14:00:00',
              isVegetarian: true,
            },
            error: null,
          };
        }
        return { data: successPayload, error: null };
      },
    });
    const service = new AdminService(mock.client as never);

    const result = await service.createKitchen(
      {
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
        description: 'Fresh home meals',
        tagline: 'Homestyle',
        offerLabel: '10% off',
        offerType: 'meals-snacks',
        fromPrice: 120,
        isVegetarian: true,
        foodCategories: ['Meals', 'Lunch'],
        availabilityStart: '08:00',
        availabilityEnd: '14:00',
        photoUploadToken: 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-',
      } as any,
      'admin-1',
    );

    expect(result.photoUrl).toBe('https://trusted/photo.jpg');
    expect(mock.client.rpc).toHaveBeenCalledWith(
      'admin_create_home_chef_with_photo_claim',
      expect.objectContaining({
        p_kitchen_name: "Asha's Kitchen",
        p_chef_name: 'Asha',
        p_tagline: 'Homestyle',
        p_blurb: 'Fresh home meals',
        p_offer_label: '10% off',
        p_offer_type: 'meals-snacks',
        p_from_price: 120,
        p_photo_url: null,
        p_is_vegetarian: true,
        p_food_categories: ['Meals', 'Lunch'],
        p_availability_start: '08:00',
        p_availability_end: '14:00',
      }),
    );
    const photoClaimCall = mock.client.rpc.mock.calls.find(
      (call: [string, unknown]) =>
        call[0] === 'admin_create_home_chef_with_photo_claim',
    );
    expect(photoClaimCall?.[1] as Record<string, unknown>).not.toHaveProperty(
      'p_description',
    );
  });

  it('maps duplicate kitchen name to ConflictException (HTTP 409) — mocked', async () => {
    const mock = createRpcMockClient({
      error: { message: 'A kitchen with this name already exists' },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.createKitchen({
        kitchenName: "Swathi's Kitchen",
        chefName: 'Swathi',
      }),
    ).rejects.toMatchObject({
      message:
        'A kitchen with this name already exists. Choose a different kitchen name.',
      status: 409,
    });
  });

  it('maps case/whitespace-normalized duplicate RPC errors to HTTP 409 — mocked', async () => {
    const mock = createRpcMockClient({
      error: { message: 'A kitchen with this name already exists' },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.createKitchen({
        kitchenName: "  swathi's kitchen  ",
        chefName: 'Swathi',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('maps cook/kitchen validation RPC errors to BadRequestException', async () => {
    const mock = createRpcMockClient({
      error: { message: 'kitchen_name is required' },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.createKitchen({ kitchenName: 'ab', chefName: 'ab' }),
    ).rejects.toMatchObject({ message: 'kitchen_name is required' });
  });

  it('rejects client-supplied photoUrl before RPC even when URL looks storage-hosted (mocked)', async () => {
    const mock = createRpcMockClient({
      error: {
        message:
          'photo_url must be an https URL on an approved Supabase storage host (kitchen-photos or food-images)',
      },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.createKitchen({
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
        photoUrl:
          'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/Asha/Asha.jpeg' as any,
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('Client-supplied photo URLs are not allowed'),
    });
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it('maps missing RPC / permission errors to ServiceUnavailableException', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const mock = createRpcMockClient({
      error: { message: 'function admin_create_home_chef(text) does not exist' },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.createKitchen({
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('required admin kitchen migrations'),
    });
    logSpy.mockRestore();
  });

  it('maps generic RPC failure without inventing partial rows', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const mock = createRpcMockClient({
      error: { message: 'cook insert failed inside transaction' },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.createKitchen({
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
      }),
    ).rejects.toMatchObject({ message: 'Unable to create home chef.' });
    expect(mock.client.rpc).toHaveBeenCalledTimes(1);
    logSpy.mockRestore();
  });

  it('defaults missing fromPrice to null in RPC args', async () => {
    const mock = createRpcMockClient({
      data: { ...successPayload, fromPrice: null },
    });
    const service = new AdminService(mock.client as never);
    const result = await service.createKitchen({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
    });
    expect(mock.calls[0]).toMatchObject({ p_from_price: null });
    expect(result.fromPrice).toBeNull();
  });

  it('creates kitchen without meals and without kitchen photo via admin_create_home_chef', async () => {
    const mock = createRpcMockClient({ data: successPayload });
    const service = new AdminService(mock.client as never);

    await service.createKitchen({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
    });

    expect(mock.client.rpc).toHaveBeenCalledTimes(1);
    expect(mock.client.rpc).toHaveBeenCalledWith(
      'admin_create_home_chef',
      expect.objectContaining({
        p_kitchen_name: "Asha's Kitchen",
        p_chef_name: 'Asha',
        p_photo_url: null,
      }),
    );
    expect(mock.calls[0]).not.toHaveProperty('p_meals');
  });

  it('creates kitchen with meals but no photos via admin_create_home_chef_with_meals', async () => {
    const mock = createRpcMockClient({
      data: { ...successPayload, hasMenu: true },
    });
    const service = new AdminService(mock.client as never);

    await service.createKitchen(
      {
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
        meals: [
          {
            name: 'Idli',
            description: 'Soft idli',
            price: 60,
            categoryCode: 'breakfast',
            isVegetarian: true,
          },
        ],
      } as any,
      'admin-1',
    );

    expect(mock.client.rpc).toHaveBeenCalledWith(
      'admin_create_home_chef_with_meals',
      expect.objectContaining({
        p_kitchen_name: "Asha's Kitchen",
        p_photo_url: null,
        p_meals: [
          expect.objectContaining({
            name: 'Idli',
            description: 'Soft idli',
            price: 60,
            categoryCode: 'breakfast',
            isVegetarian: true,
            photoTokenHash: null,
            photoClaimId: null,
          }),
        ],
      }),
    );
  });

  it('creates kitchen with meals and meal photos via admin_create_home_chef_with_meal_photo_claims', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const tokenHash = hashKitchenPhotoUploadToken(token);
    const claimId = createKitchenPhotoUploadClaimId(tokenHash, 'admin-1');
    const mock = createRpcMockClient({
      rpcImpl: (name: string) => {
        if (name === 'admin_create_home_chef_with_meal_photo_claims') {
          return { data: { ...successPayload, hasMenu: true }, error: null };
        }
        return { data: successPayload, error: null };
      },
    });
    const service = new AdminService(mock.client as never);

    await service.createKitchen(
      {
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
        meals: [
          {
            name: 'Dosa',
            description: 'Crispy dosa',
            price: 90,
            categoryCode: 'meals',
            isVegetarian: false,
            photoUploadToken: token,
          },
        ],
      } as any,
      'admin-1',
    );

    expect(mock.client.rpc).toHaveBeenCalledWith(
      'admin_create_home_chef_with_meal_photo_claims',
      expect.objectContaining({
        p_admin_id: 'admin-1',
        p_kitchen_name: "Asha's Kitchen",
        p_meals: [
          expect.objectContaining({
            name: 'Dosa',
            description: 'Crispy dosa',
            price: 90,
            categoryCode: 'meals',
            isVegetarian: false,
            photoTokenHash: tokenHash,
            photoClaimId: claimId,
          }),
        ],
      }),
    );
  });

  it('creates kitchen photo together with meals via admin_create_home_chef_with_photo_claim_with_meals', async () => {
    const kitchenToken = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const mealToken = 'bbcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const mealTokenHash = hashKitchenPhotoUploadToken(mealToken);
    const mealClaimId = createKitchenPhotoUploadClaimId(mealTokenHash, 'admin-1');
    const mock = createRpcMockClient({
      rpcImpl: (name: string) => {
        if (name === 'admin_create_home_chef_with_photo_claim_with_meals') {
          return { data: { ...successPayload, hasMenu: true }, error: null };
        }
        return { data: successPayload, error: null };
      },
    });
    const service = new AdminService(mock.client as never);

    await service.createKitchen(
      {
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
        photoUploadToken: kitchenToken,
        meals: [
          {
            name: 'Poori',
            price: 70,
            categoryCode: 'breakfast',
            isVegetarian: true,
            photoUploadToken: mealToken,
          },
        ],
      } as any,
      'admin-1',
    );

    const call = mock.client.rpc.mock.calls.find(
      (c: [string, unknown]) => c[0] === 'admin_create_home_chef_with_photo_claim_with_meals',
    );
    expect(call).toBeDefined();
    expect(call![1]).toEqual(
      expect.objectContaining({
        p_admin_id: 'admin-1',
        p_kitchen_name: "Asha's Kitchen",
        p_photo_url: null,
        p_meals: [
          expect.objectContaining({
            name: 'Poori',
            price: 70,
            categoryCode: 'breakfast',
            isVegetarian: true,
            photoTokenHash: mealTokenHash,
            photoClaimId: mealClaimId,
          }),
        ],
      }),
    );
    expect(call![1] as Record<string, unknown>).not.toHaveProperty('p_description');
  });

  it('uses the migration RPC signature for kitchen photo with meals and review summary', async () => {
    const kitchenToken = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const kitchenTokenHash = hashKitchenPhotoUploadToken(kitchenToken);
    const kitchenClaimId = createKitchenPhotoUploadClaimId(
      kitchenTokenHash,
      'admin-1',
    );
    const rpcName =
      'admin_create_home_chef_with_photo_claim_with_meals_review_summa';
    const mock = createRpcMockClient({
      rpcImpl: (name: string) => {
        if (name === rpcName) {
          return {
            data: { ...successPayload, hasMenu: true, rating: 4.8, reviewCount: 126 },
            error: null,
          };
        }
        return { data: successPayload, error: null };
      },
    });
    const service = new AdminService(mock.client as never);

    await service.createKitchen(
      {
        kitchenName: "Asha's Kitchen",
        chefName: 'Asha',
        photoUploadToken: kitchenToken,
        rating: 4.8,
        reviewCount: 126,
        meals: [
          {
            name: 'Poori',
            price: 70,
            categoryCode: 'breakfast',
            isVegetarian: true,
          },
        ],
      } as any,
      'admin-1',
    );

    expect(mock.client.rpc).toHaveBeenCalledWith(rpcName, {
      p_token_hash: kitchenTokenHash,
      p_admin_id: 'admin-1',
      p_claim_id: kitchenClaimId,
      p_kitchen_name: "Asha's Kitchen",
      p_chef_name: 'Asha',
      p_tagline: null,
      p_blurb: null,
      p_offer_label: null,
      p_offer_type: null,
      p_from_price: null,
      p_photo_url: null,
      p_is_vegetarian: null,
      p_food_categories: null,
      p_availability_start: null,
      p_availability_end: null,
      p_meals: [
        {
          name: 'Poori',
          description: null,
          price: 70,
          categoryCode: 'breakfast',
          isVegetarian: true,
          photoTokenHash: null,
          photoClaimId: null,
        },
      ],
      p_rating: 4.8,
      p_review_count: 126,
    });
  });

  it('rejects client-supplied meal photo URLs before RPC', async () => {
    const mock = createRpcMockClient({ data: successPayload });
    const service = new AdminService(mock.client as never);

    await expect(
      service.createKitchen(
        {
          kitchenName: "Asha's Kitchen",
          chefName: 'Asha',
          meals: [
            {
              name: 'Idli',
              price: 60,
              categoryCode: 'breakfast',
              isVegetarian: true,
              photoUrl: 'https://example.com/evil.jpg',
            },
          ],
        } as any,
        'admin-1',
      ),
    ).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining('client-supplied photo URLs are not allowed'),
    });
    expect(mock.client.rpc).not.toHaveBeenCalled();
  });

  it('cleans up unconsumed meal photo claims when create RPC fails', async () => {
    const token = 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-';
    const tokenHash = hashKitchenPhotoUploadToken(token);
    const claimId = createKitchenPhotoUploadClaimId(tokenHash, 'admin-1');
    const mock = createRpcMockClient({
      rpcImpl: (name: string) => {
        if (name === 'admin_create_home_chef_with_meal_photo_claims') {
          return { data: null, error: { message: 'meal insert failed' } };
        }
        return { data: successPayload, error: null };
      },
    });
    const service = new AdminService(mock.client as never);
    const cleanupSpy = jest
      .spyOn(service as any, 'cleanupMealPhotoClaimsAfterFailure')
      .mockResolvedValue(undefined);

    await expect(
      service.createKitchen(
        {
          kitchenName: "Asha's Kitchen",
          chefName: 'Asha',
          meals: [
            {
              name: 'Idli',
              price: 60,
              categoryCode: 'breakfast',
              isVegetarian: true,
              photoUploadToken: token,
            },
          ],
        } as any,
        'admin-1',
      ),
    ).rejects.toBeDefined();

    expect(cleanupSpy).toHaveBeenCalledWith(
      mock.client,
      [
        expect.objectContaining({
          photoTokenHash: tokenHash,
          photoClaimId: claimId,
        }),
      ],
      'admin-1',
    );
  });

  it('never deletes consumed or referenced photo uploads during atomic-create cleanup', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const mock = {
      rpc: jest.fn(async (name: string) => {
        if (name === 'admin_release_claimed_kitchen_photo_upload_for_cleanup') {
          return { data: null, error: { message: 'already consumed' } };
        }
        if (name === 'admin_request_kitchen_photo_upload_cleanup') {
          return { data: null, error: { message: 'should not be called' } };
        }
        return { data: null, error: null };
      }),
    };
    const service = new AdminService(mock as never);
    const attemptCleanupSpy = jest.spyOn(service as any, 'attemptDurableKitchenPhotoCleanup');
    const intentSpy = jest.spyOn(service as any, 'requestKitchenPhotoUploadCleanupIntent');

    await (service as any).cleanupUploadAfterAtomicCreateFailure(
      mock,
      'token-hash',
      'admin-1',
      'claim-1',
    );

    expect(attemptCleanupSpy).not.toHaveBeenCalled();
    expect(intentSpy).not.toHaveBeenCalled();

    mock.rpc.mockImplementation(async (name: string) => {
      if (name === 'admin_release_claimed_kitchen_photo_upload_for_cleanup') {
        return { data: null, error: { message: 'consume claim mismatch' } };
      }
      return { data: null, error: null };
    });

    await (service as any).cleanupUploadAfterAtomicCreateFailure(
      mock,
      'token-hash',
      'admin-1',
      'claim-1',
    );

    expect(attemptCleanupSpy).not.toHaveBeenCalled();
    expect(intentSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});

describe('AdminController kitchens route guards (metadata)', () => {
  it('protects the controller with AuthGuard and AdminGuard', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminController,
    ) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
