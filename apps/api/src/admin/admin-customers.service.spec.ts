import {
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';

type FilterCall = { op: string; col?: string; val: unknown };

function createCustomersMock(options: {
  roleId?: string | null;
  roleError?: { message: string } | null;
  roleJoinRows?: unknown[];
  roleJoinCount?: number;
  roleJoinError?: { message: string } | null;
  assignmentRow?: { profile_id: string } | null;
  assignmentError?: { message: string } | null;
  profileRow?: unknown | null;
  profileError?: { message: string } | null;
  orderRows?: unknown[];
  ordersError?: { message: string } | null;
  recentOrderRows?: unknown[];
}) {
  const {
    roleId = 'role-customer',
    roleError = null,
    roleJoinRows = [],
    roleJoinCount = roleJoinRows.length,
    roleJoinError = null,
    assignmentRow = null,
    assignmentError = null,
    profileRow = null,
    profileError = null,
    orderRows = [],
    ordersError = null,
    recentOrderRows = [],
  } = options;

  const userRoleFilters: FilterCall[] = [];
  const orderFilters: FilterCall[] = [];
  const orders: Array<{
    col: string;
    ascending: boolean;
    foreignTable?: string;
  }> = [];
  let lastRange: { from: number; to: number } | null = null;
  let userRolesSelectCalls = 0;

  return {
    userRoleFilters,
    orderFilters,
    getOrders: () => orders,
    getLastRangeValue: () => lastRange,
    client: {
      from: jest.fn((table: string) => {
        if (table === 'roles') {
          const builder: Record<string, unknown> = {};
          builder.select = jest.fn(() => builder);
          builder.eq = jest.fn(() => builder);
          builder.maybeSingle = jest.fn(() =>
            Promise.resolve({
              data: roleError || !roleId ? null : { id: roleId },
              error: roleError,
            }),
          );
          return builder;
        }
        if (table === 'user_roles') {
          userRolesSelectCalls += 1;
          const isListQuery = userRolesSelectCalls === 1 && !assignmentRow;
          const builder: Record<string, unknown> = {};
          builder.select = jest.fn(() => builder);
          builder.eq = jest.fn((col: string, val: string) => {
            userRoleFilters.push({ op: 'eq', col, val });
            return builder;
          });
          builder.ilike = jest.fn((col: string, val: string) => {
            userRoleFilters.push({ op: 'ilike', col, val });
            return builder;
          });
          builder.gte = jest.fn((col: string, val: string) => {
            userRoleFilters.push({ op: 'gte', col, val });
            return builder;
          });
          builder.lte = jest.fn((col: string, val: string) => {
            userRoleFilters.push({ op: 'lte', col, val });
            return builder;
          });
          builder.in = jest.fn((col: string, val: string[]) => {
            userRoleFilters.push({ op: 'in', col, val });
            return builder;
          });
          builder.order = jest.fn(
            (
              col: string,
              opts: { ascending: boolean; foreignTable?: string },
            ) => {
              orders.push({
                col,
                ascending: opts.ascending,
                foreignTable: opts.foreignTable,
              });
              return builder;
            },
          );
          builder.range = jest.fn((from: number, to: number) => {
            lastRange = { from, to };
            return builder;
          });
          builder.maybeSingle = jest.fn(() =>
            Promise.resolve({
              data: assignmentError ? null : assignmentRow,
              error: assignmentError,
            }),
          );
          builder.then = (
            onFulfilled?: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown,
          ) =>
            Promise.resolve({
              data: roleJoinError ? null : roleJoinRows,
              error: roleJoinError,
              count: roleJoinError ? null : roleJoinCount,
            }).then(onFulfilled, onRejected);
          void isListQuery;
          return builder;
        }
        if (table === 'profiles') {
          const builder: Record<string, unknown> = {};
          builder.select = jest.fn(() => builder);
          builder.eq = jest.fn(() => builder);
          builder.maybeSingle = jest.fn(() =>
            Promise.resolve({
              data: profileError ? null : profileRow,
              error: profileError,
            }),
          );
          return builder;
        }
        if (table === 'orders') {
          const builder: Record<string, unknown> = {};
          const isRecentQuery = { value: false };
          builder.select = jest.fn((cols: string) => {
            if (typeof cols === 'string' && cols.includes('order_number')) {
              isRecentQuery.value = true;
            }
            return builder;
          });
          builder.eq = jest.fn((col: string, val: string) => {
            orderFilters.push({ op: 'eq', col, val });
            return builder;
          });
          builder.in = jest.fn((col: string, val: string[]) => {
            orderFilters.push({ op: 'in', col, val });
            return builder;
          });
          builder.order = jest.fn(() => builder);
          builder.limit = jest.fn(() => builder);
          builder.then = (
            onFulfilled?: (value: unknown) => unknown,
            onRejected?: (reason: unknown) => unknown,
          ) =>
            Promise.resolve({
              data: ordersError
                ? null
                : isRecentQuery.value
                  ? recentOrderRows
                  : orderRows,
              error: ordersError,
            }).then(onFulfilled, onRejected);
          return builder;
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    },
  };
}

const customerAProfile = {
  id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  full_name: 'Mitra Customer',
  phone: '9876543210',
  email: 'mitra@example.com',
  avatar_url: 'https://cdn.example/a.jpg',
  created_at: '2026-11-20T10:00:00.000Z',
};

const customerBProfile = {
  id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  full_name: 'Hani Buyer',
  phone: null,
  email: null,
  avatar_url: null,
  created_at: '2026-11-21T10:00:00.000Z',
};

const roleJoinA = {
  profile_id: customerAProfile.id,
  profiles: customerAProfile,
};

const roleJoinB = {
  profile_id: customerBProfile.id,
  profiles: [customerBProfile],
};

describe('AdminService.listCustomers', () => {
  it('lists customers from user_roles with the same customer role as the dashboard', async () => {
    const mock = createCustomersMock({
      roleJoinRows: [roleJoinA],
      roleJoinCount: 1,
      orderRows: [
        {
          user_id: customerAProfile.id,
          status: 'completed',
          created_at: '2026-11-22T08:00:00.000Z',
        },
        {
          user_id: customerAProfile.id,
          status: 'placed',
          created_at: '2026-11-23T08:00:00.000Z',
        },
      ],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listCustomers({});

    expect(result.total).toBe(1);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(20);
    expect(result.items[0]).toEqual({
      id: customerAProfile.id,
      fullName: 'Mitra Customer',
      phone: '9876543210',
      email: 'mitra@example.com',
      avatarUrl: 'https://cdn.example/a.jpg',
      createdAt: customerAProfile.created_at,
      totalOrders: 2,
      completedOrders: 1,
      lastOrderAt: '2026-11-23T08:00:00.000Z',
    });
    expect(mock.client.from).toHaveBeenCalledWith('user_roles');
    expect(mock.userRoleFilters).toContainEqual({
      op: 'eq',
      col: 'role_id',
      val: 'role-customer',
    });
    expect(mock.getOrders()).toEqual([
      { col: 'created_at', ascending: false, foreignTable: 'profiles' },
      { col: 'profile_id', ascending: true, foreignTable: undefined },
    ]);
  });

  it('does not require orders to appear in the customer total', async () => {
    const mock = createCustomersMock({
      roleJoinRows: [roleJoinA, roleJoinB],
      roleJoinCount: 2,
      orderRows: [],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listCustomers({});
    expect(result.total).toBe(2);
    expect(result.items.map((item) => item.totalOrders)).toEqual([0, 0]);
  });

  it('searches name and phone on embedded profiles with escaped ilike', async () => {
    const mock = createCustomersMock({ roleJoinRows: [] });
    const service = new AdminService(mock.client as never);
    await service.listCustomers({ name: 'Mi%_tra', phone: '98%10' });
    expect(mock.userRoleFilters).toContainEqual({
      op: 'ilike',
      col: 'profiles.full_name',
      val: '%Mi\\%\\_tra%',
    });
    expect(mock.userRoleFilters).toContainEqual({
      op: 'ilike',
      col: 'profiles.phone',
      val: '%98\\%10%',
    });
  });

  it('filters by registration date using IST day bounds on profiles.created_at', async () => {
    const mock = createCustomersMock({ roleJoinRows: [] });
    const service = new AdminService(mock.client as never);
    await service.listCustomers({
      registeredFrom: '2026-11-18',
      registeredTo: '2026-11-24',
    });
    expect(mock.userRoleFilters).toContainEqual({
      op: 'gte',
      col: 'profiles.created_at',
      val: '2026-11-18T00:00:00+05:30',
    });
    expect(mock.userRoleFilters).toContainEqual({
      op: 'lte',
      col: 'profiles.created_at',
      val: '2026-11-24T23:59:59.999+05:30',
    });
  });

  it('returns empty when frequent filter finds no qualifying users', async () => {
    const mock = createCustomersMock({
      roleJoinRows: [roleJoinA],
      orderRows: [
        {
          user_id: customerAProfile.id,
          status: 'completed',
          created_at: '2026-11-22T08:00:00.000Z',
        },
      ],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listCustomers({ minCompletedOrders: 3 });
    expect(result).toEqual({
      items: [],
      total: 0,
      page: 1,
      pageSize: 20,
      totalPages: 0,
      sort: 'created_at',
      order: 'desc',
    });
  });

  it('prefilters frequent customers by completed order count via profile_id', async () => {
    const mock = createCustomersMock({
      roleJoinRows: [roleJoinA],
      roleJoinCount: 1,
      orderRows: [
        {
          user_id: customerAProfile.id,
          status: 'completed',
          created_at: '2026-11-20T08:00:00.000Z',
        },
        {
          user_id: customerAProfile.id,
          status: 'completed',
          created_at: '2026-11-21T08:00:00.000Z',
        },
        {
          user_id: customerAProfile.id,
          status: 'completed',
          created_at: '2026-11-22T08:00:00.000Z',
        },
        {
          user_id: customerBProfile.id,
          status: 'completed',
          created_at: '2026-11-22T08:00:00.000Z',
        },
      ],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listCustomers({ minCompletedOrders: 3 });
    expect(result.total).toBe(1);
    expect(mock.userRoleFilters).toContainEqual({
      op: 'in',
      col: 'profile_id',
      val: [customerAProfile.id],
    });
  });

  it('paginates with range', async () => {
    const mock = createCustomersMock({ roleJoinRows: [] });
    const service = new AdminService(mock.client as never);
    await service.listCustomers({ page: 2, pageSize: 10 });
    expect(mock.getLastRangeValue()).toEqual({ from: 10, to: 19 });
  });

  it('returns empty when customer role is missing', async () => {
    const mock = createCustomersMock({ roleId: null });
    const service = new AdminService(mock.client as never);
    const result = await service.listCustomers({});
    expect(result.total).toBe(0);
    expect(result.items).toEqual([]);
  });

  it('returns total 0 when the customer role exists but no user_roles rows are assigned (dashboard parity)', async () => {
    const mock = createCustomersMock({
      roleId: 'role-customer',
      roleJoinRows: [],
      roleJoinCount: 0,
      orderRows: [],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listCustomers({});
    expect(result.total).toBe(0);
    expect(result.items).toEqual([]);
    expect(result.totalPages).toBe(0);
    // Same identity filter as countCustomerProfiles / registeredCustomers.
    expect(mock.userRoleFilters).toContainEqual({
      op: 'eq',
      col: 'role_id',
      val: 'role-customer',
    });
    expect(mock.client.from).toHaveBeenCalledWith('user_roles');
    expect(mock.client.from).not.toHaveBeenCalledWith('profiles');
  });

  it('throws 503 when user_roles listing fails', async () => {
    const mock = createCustomersMock({
      roleJoinError: { message: 'boom' },
    });
    const service = new AdminService(mock.client as never);
    await expect(service.listCustomers({})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('AdminService.getCustomer', () => {
  it('returns profile only when user_roles assigns the customer role', async () => {
    const mock = createCustomersMock({
      assignmentRow: { profile_id: customerAProfile.id },
      profileRow: customerAProfile,
      orderRows: [
        {
          user_id: customerAProfile.id,
          status: 'completed',
          created_at: '2026-11-22T08:00:00.000Z',
        },
        {
          user_id: customerAProfile.id,
          status: 'cancelled',
          created_at: '2026-11-21T08:00:00.000Z',
        },
      ],
      recentOrderRows: [
        {
          id: 'ord-1',
          order_number: 'A-100',
          status: 'completed',
          payment_status: 'paid',
          total: 250,
          currency: 'INR',
          pickup_stop_name: 'Stop A',
          created_at: '2026-11-22T08:00:00.000Z',
          kitchens: { name: 'Swa Kitchen' },
        },
      ],
    });
    const service = new AdminService(mock.client as never);
    const result = await service.getCustomer(customerAProfile.id);

    expect(result.id).toBe(customerAProfile.id);
    expect(result.fullName).toBe('Mitra Customer');
    expect(result.orderSummary).toEqual({
      totalOrders: 2,
      completedOrders: 1,
      lastOrderAt: '2026-11-22T08:00:00.000Z',
    });
    expect(result.recentOrders).toEqual([
      {
        id: 'ord-1',
        orderNumber: 'A-100',
        status: 'completed',
        paymentStatus: 'paid',
        total: 250,
        currency: 'INR',
        pickupStopName: 'Stop A',
        kitchenName: 'Swa Kitchen',
        createdAt: '2026-11-22T08:00:00.000Z',
      },
    ]);
    expect(mock.userRoleFilters).toContainEqual({
      op: 'eq',
      col: 'profile_id',
      val: customerAProfile.id,
    });
    expect(mock.userRoleFilters).toContainEqual({
      op: 'eq',
      col: 'role_id',
      val: 'role-customer',
    });
  });

  it('throws 404 when profile lacks the customer role assignment', async () => {
    const mock = createCustomersMock({
      assignmentRow: null,
      profileRow: customerAProfile,
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.getCustomer(customerAProfile.id),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminController customers route guards (metadata)', () => {
  it('keeps AuthGuard and AdminGuard on the controller', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController) as
      | unknown[]
      | undefined;
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
