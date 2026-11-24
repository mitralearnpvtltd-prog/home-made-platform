import {
  ConflictException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';

type FilterCall = { op: string; col?: string; val: unknown };

function createSimplePartnersMock(options: {
  partnerRows?: unknown[];
  partnerCount?: number;
  partnerError?: { message: string } | null;
  assignmentRows?: unknown[];
  assignmentsError?: { message: string } | null;
}) {
  const {
    partnerRows = [],
    partnerCount = partnerRows.length,
    partnerError = null,
    assignmentRows = [],
    assignmentsError = null,
  } = options;

  const partnerFilters: FilterCall[] = [];
  const assignmentFilters: FilterCall[] = [];
  const orders: Array<{ col: string; ascending: boolean }> = [];
  let lastRange: { from: number; to: number } | null = null;

  return {
    partnerFilters,
    assignmentFilters,
    getOrders: () => orders,
    getLastRange: () => lastRange,
    client: {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          const builder: Record<string, unknown> = {};
          builder.select = jest.fn(() => builder);
          builder.eq = jest.fn((col: string, val: string) => {
            partnerFilters.push({ op: 'eq', col, val });
            return builder;
          });
          builder.ilike = jest.fn((col: string, val: string) => {
            partnerFilters.push({ op: 'ilike', col, val });
            return builder;
          });
          builder.in = jest.fn((col: string, val: string[]) => {
            partnerFilters.push({ op: 'in', col, val });
            return builder;
          });
          builder.order = jest.fn(
            (col: string, opts: { ascending: boolean }) => {
              orders.push({ col, ascending: opts.ascending });
              return builder;
            },
          );
          builder.range = jest.fn((from: number, to: number) => {
            lastRange = { from, to };
            return builder;
          });
          builder.then = (
            onFulfilled?: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown,
          ) =>
            Promise.resolve({
              data: partnerError ? null : partnerRows,
              error: partnerError,
              count: partnerError ? null : partnerCount,
            }).then(onFulfilled, onRejected);
          return builder;
        }
        if (table === 'order_delivery_assignments') {
          const builder: Record<string, unknown> = {};
          builder.select = jest.fn(() => builder);
          builder.eq = jest.fn((col: string, val: string) => {
            assignmentFilters.push({ op: 'eq', col, val });
            return builder;
          });
          builder.in = jest.fn((col: string, val: string[]) => {
            assignmentFilters.push({ op: 'in', col, val });
            return builder;
          });
          builder.order = jest.fn(() => builder);
          builder.then = (
            onFulfilled?: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown,
          ) =>
            Promise.resolve({
              data: assignmentsError ? null : assignmentRows,
              error: assignmentsError,
            }).then(onFulfilled, onRejected);
          return builder;
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    },
  };
}

const partnerA = {
  id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  display_name: 'Ravi Kumar',
  status: 'active',
  created_at: '2026-11-20T10:00:00.000Z',
  profiles: { id: 'pppppppp-pppp-pppp-pppp-pppppppppppp', phone: '9876543210' },
};

const partnerB = {
  id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  display_name: 'Anita Devi',
  status: 'suspended',
  created_at: '2026-11-21T10:00:00.000Z',
  profiles: [{ id: 'qqqqqqqq-qqqq-qqqq-qqqq-qqqqqqqqqqqq', phone: null }],
};

describe('AdminService.listDeliveryPartners', () => {
  it('lists partners with phone mapping and pagination defaults', async () => {
    const mock = createSimplePartnersMock({
      partnerRows: [partnerA],
      partnerCount: 1,
      assignmentRows: [],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listDeliveryPartners({});

    expect(result.total).toBe(1);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(20);
    expect(result.items[0]).toEqual({
      id: partnerA.id,
      displayName: 'Ravi Kumar',
      status: 'active',
      phone: '9876543210',
      createdAt: partnerA.created_at,
      currentDelivery: null,
    });
    expect(mock.getOrders()).toEqual([
      { col: 'created_at', ascending: false },
      { col: 'id', ascending: true },
    ]);
  });

  it('searches display_name with escaped ilike', async () => {
    const mock = createSimplePartnersMock({
      partnerRows: [],
      assignmentRows: [],
    });
    const service = new AdminService(mock.client as never);
    await service.listDeliveryPartners({ q: 'Ra%_vi' });
    expect(mock.partnerFilters).toContainEqual({
      op: 'ilike',
      col: 'display_name',
      val: '%Ra\\%\\_vi%',
    });
  });

  it('filters by account status', async () => {
    const mock = createSimplePartnersMock({
      partnerRows: [],
      assignmentRows: [],
    });
    const service = new AdminService(mock.client as never);
    await service.listDeliveryPartners({ status: 'suspended' });
    expect(mock.partnerFilters).toContainEqual({
      op: 'eq',
      col: 'status',
      val: 'suspended',
    });
  });

  it('returns empty when currentlyDelivering and no active assignments', async () => {
    const mock = createSimplePartnersMock({
      partnerRows: [partnerA],
      assignmentRows: [],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listDeliveryPartners({
      currentlyDelivering: true,
    });
    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
  });

  it('filters currentlyDelivering partners without duplicate rows', async () => {
    const mock = createSimplePartnersMock({
      partnerRows: [partnerA],
      partnerCount: 1,
      assignmentRows: [
        {
          id: 'asg-1',
          delivery_partner_id: partnerA.id,
          order_id: 'ord-1',
          assigned_at: '2026-11-23T12:00:00.000Z',
          orders: { order_number: 'AHA-1' },
        },
        {
          id: 'asg-2',
          delivery_partner_id: partnerA.id,
          order_id: 'ord-2',
          assigned_at: '2026-11-23T11:00:00.000Z',
          orders: { order_number: 'AHA-0' },
        },
      ],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listDeliveryPartners({
      currentlyDelivering: true,
    });

    expect(result.items).toHaveLength(1);
    expect(mock.partnerFilters).toContainEqual({
      op: 'in',
      col: 'id',
      val: [partnerA.id],
    });
    expect(result.items[0]?.currentDelivery).toEqual({
      assignmentId: 'asg-1',
      orderId: 'ord-1',
      orderNumber: 'AHA-1',
    });
  });

  it('maps currentDelivery for all-riders list when an active assignment exists', async () => {
    const mock = createSimplePartnersMock({
      partnerRows: [partnerA, partnerB],
      partnerCount: 2,
      assignmentRows: [
        {
          id: 'asg-9',
          delivery_partner_id: partnerA.id,
          order_id: 'ord-9',
          assigned_at: '2026-11-23T12:00:00.000Z',
          orders: [{ order_number: 'AHA-9' }],
        },
      ],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listDeliveryPartners({});
    expect(result.items[0]?.currentDelivery?.orderNumber).toBe('AHA-9');
    expect(result.items[1]?.currentDelivery).toBeNull();
    expect(result.items[1]?.phone).toBeNull();
  });

  it('applies pagination range', async () => {
    const mock = createSimplePartnersMock({
      partnerRows: [],
      partnerCount: 45,
      assignmentRows: [],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listDeliveryPartners({
      page: 2,
      pageSize: 10,
    });
    expect(result.totalPages).toBe(5);
    expect(mock.getLastRange()).toEqual({ from: 10, to: 19 });
  });

  it('surfaces service unavailable when admin client is missing', async () => {
    const service = new AdminService(null);
    await expect(service.listDeliveryPartners({})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('logs partner query failures with a generic 503', async () => {
    const logSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const mock = createSimplePartnersMock({
      partnerError: {
        message: 'permission denied for table delivery_partners',
      },
    });
    const service = new AdminService(mock.client as never);
    await expect(service.listDeliveryPartners({})).rejects.toMatchObject({
      message: 'Unable to load admin delivery partners.',
    });
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('permission denied for table delivery_partners'),
    );
    logSpy.mockRestore();
  });
});

/**
 * Mocked unit tests only — do not hit a live database.
 * createDeliveryPartner uses profiles lookup + dt_* RPCs.
 */
function createCreatePartnerMockClient(options: {
  profile?: { id: string; phone: string } | null;
  profileError?: { message: string } | null;
  existingPartner?: { id: string } | null;
  existingError?: { message: string } | null;
  upsertId?: string;
  upsertError?: { message: string } | null;
  statusError?: { message: string } | null;
  reloadRow?: unknown;
  reloadError?: { message: string } | null;
}) {
  const {
    profile = {
      id: 'pppppppp-pppp-4ppp-8ppp-pppppppppppp',
      phone: '+919876543210',
    },
    profileError = null,
    existingPartner = null,
    existingError = null,
    upsertId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    upsertError = null,
    statusError = null,
    reloadRow = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      display_name: 'Ravi Kumar',
      status: 'active',
      created_at: '2026-11-24T12:00:00.000Z',
      profiles: { id: 'pppppppp-pppp-4ppp-8ppp-pppppppppppp', phone: '+919876543210' },
    },
    reloadError = null,
  } = options;

  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];

  return {
    rpcCalls,
    client: {
      from: jest.fn((table: string) => {
        if (table === 'profiles') {
          const builder: Record<string, unknown> = {};
          builder.select = jest.fn(() => builder);
          builder.eq = jest.fn(() => builder);
          builder.maybeSingle = jest.fn(async () => ({
            data: profileError ? null : profile,
            error: profileError,
          }));
          return builder;
        }
        if (table === 'delivery_partners') {
          const builder: Record<string, unknown> = {};
          let mode: 'existing' | 'reload' = 'existing';
          builder.select = jest.fn((cols?: string) => {
            mode =
              typeof cols === 'string' && cols.includes('display_name')
                ? 'reload'
                : 'existing';
            return builder;
          });
          builder.eq = jest.fn(() => builder);
          builder.maybeSingle = jest.fn(async () => {
            if (mode === 'existing') {
              return {
                data: existingError ? null : existingPartner,
                error: existingError,
              };
            }
            return {
              data: reloadError ? null : reloadRow,
              error: reloadError,
            };
          });
          return builder;
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
      rpc: jest.fn(async (name: string, args: Record<string, unknown>) => {
        rpcCalls.push({ name, args });
        if (name === 'dt_upsert_delivery_partner') {
          return { data: upsertError ? null : upsertId, error: upsertError };
        }
        if (name === 'dt_set_delivery_partner_status') {
          return { data: null, error: statusError };
        }
        throw new Error(`Unexpected rpc: ${name}`);
      }),
    },
  };
}

describe('AdminService.createDeliveryPartner (mocked)', () => {
  it('creates via upsert RPC then activates status', async () => {
    const mock = createCreatePartnerMockClient({});
    const service = new AdminService(mock.client as never);
    const result = await service.createDeliveryPartner({
      displayName: 'Ravi Kumar',
      phone: '9876543210',
      status: 'active',
    });

    expect(mock.rpcCalls[0]).toEqual({
      name: 'dt_upsert_delivery_partner',
      args: {
        p_profile_id: 'pppppppp-pppp-4ppp-8ppp-pppppppppppp',
        p_display_name: 'Ravi Kumar',
        p_source_application_id: null,
      },
    });
    expect(mock.rpcCalls[1]).toEqual({
      name: 'dt_set_delivery_partner_status',
      args: {
        p_partner_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        p_status: 'active',
      },
    });
    expect(result).toMatchObject({
      displayName: 'Ravi Kumar',
      status: 'active',
      phone: '+919876543210',
      currentDelivery: null,
    });
  });

  it('maps missing profile to BadRequestException (mocked)', async () => {
    const mock = createCreatePartnerMockClient({ profile: null });
    const service = new AdminService(mock.client as never);
    await expect(
      service.createDeliveryPartner({
        displayName: 'Ravi',
        phone: '9876543210',
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('No registered user found'),
    });
  });

  it('maps existing partner to ConflictException HTTP 409 (mocked)', async () => {
    const mock = createCreatePartnerMockClient({
      existingPartner: { id: 'existing-id' },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.createDeliveryPartner({
        displayName: 'Ravi',
        phone: '9876543210',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('skips status RPC when status is inactive (mocked)', async () => {
    const mock = createCreatePartnerMockClient({
      reloadRow: {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        display_name: 'Ravi Kumar',
        status: 'inactive',
        created_at: '2026-11-24T12:00:00.000Z',
        profiles: {
          id: 'pppppppp-pppp-4ppp-8ppp-pppppppppppp',
          phone: '+919876543210',
        },
      },
    });
    const service = new AdminService(mock.client as never);
    await service.createDeliveryPartner({
      displayName: 'Ravi Kumar',
      phone: '+91 98765 43210',
      status: 'inactive',
    });
    expect(mock.rpcCalls.map((c) => c.name)).toEqual([
      'dt_upsert_delivery_partner',
    ]);
  });
});

describe('AdminController delivery-partners route guards (metadata)', () => {
  it('protects the controller with AuthGuard and AdminGuard', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminController,
    ) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
