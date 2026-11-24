import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';

/**
 * Mocked unit tests only — do not hit a live database.
 * AuthGuard / AdminGuard coverage for these routes is via controller metadata
 * plus existing AdminGuard specs (unauthenticated / non-admin forbidden).
 */

type FilterCall = { op: string; col: string; val: string };

function createOrdersMockClient(options: {
  listRows?: unknown[];
  listCount?: number;
  listError?: { message: string } | null;
  detailRow?: unknown | null;
  detailError?: { message: string } | null;
  /** Active assignment rows returned when listing order_delivery_assignments. */
  activeAssignments?: Array<{ order_id: string }>;
  assignmentsError?: { message: string } | null;
}) {
  const {
    listRows = [],
    listCount = listRows.length,
    listError = null,
    detailRow = null,
    detailError = null,
    activeAssignments = [],
    assignmentsError = null,
  } = options;

  const filters: FilterCall[] = [];
  let lastOrder: { col: string; ascending: boolean } | null = null;
  let lastRange: { from: number; to: number } | null = null;
  let detailMode = false;

  function createOrdersBuilder() {
    const builder: Record<string, unknown> = {};
    builder.select = jest.fn(() => builder);
    builder.eq = jest.fn((col: string, val: string) => {
      filters.push({ op: 'eq', col, val });
      if (col === 'id') detailMode = true;
      return builder;
    });
    builder.ilike = jest.fn((col: string, val: string) => {
      filters.push({ op: 'ilike', col, val });
      return builder;
    });
    builder.or = jest.fn((expr: string) => {
      filters.push({ op: 'or', col: '*', val: expr });
      return builder;
    });
    builder.gte = jest.fn((col: string, val: string) => {
      filters.push({ op: 'gte', col, val });
      return builder;
    });
    builder.lte = jest.fn((col: string, val: string) => {
      filters.push({ op: 'lte', col, val });
      return builder;
    });
    builder.not = jest.fn((col: string, op: string, val: string) => {
      filters.push({ op: `not:${op}`, col, val });
      return builder;
    });
    builder.order = jest.fn((col: string, opts: { ascending: boolean }) => {
      lastOrder = { col, ascending: opts.ascending };
      return builder;
    });
    builder.range = jest.fn((from: number, to: number) => {
      lastRange = { from, to };
      return builder;
    });
    builder.maybeSingle = jest.fn(async () => ({
      data: detailError ? null : detailRow,
      error: detailError,
    }));
    builder.then = (
      onFulfilled?: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => {
      if (detailMode) {
        return Promise.resolve({
          data: detailError ? null : detailRow,
          error: detailError,
        }).then(onFulfilled, onRejected);
      }
      return Promise.resolve({
        data: listError ? null : listRows,
        error: listError,
        count: listError ? null : listCount,
      }).then(onFulfilled, onRejected);
    };
    return builder;
  }

  function createAssignmentsBuilder() {
    const builder: Record<string, unknown> = {};
    builder.select = jest.fn(() => builder);
    builder.eq = jest.fn((col: string, val: string) => {
      filters.push({ op: 'eq', col, val });
      return builder;
    });
    builder.then = (
      onFulfilled?: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) =>
      Promise.resolve({
        data: assignmentsError ? null : activeAssignments,
        error: assignmentsError,
      }).then(onFulfilled, onRejected);
    return builder;
  }

  return {
    filters,
    getLastOrder: () => lastOrder,
    getLastRange: () => lastRange,
    client: {
      from(table: string) {
        if (table === 'order_delivery_assignments') {
          return createAssignmentsBuilder();
        }
        expect(table).toBe('orders');
        detailMode = false;
        return createOrdersBuilder();
      },
    },
  };
}

const sampleListRow = {
  id: '11111111-1111-1111-1111-111111111111',
  order_number: 'AHA-20261121-000062',
  status: 'confirmed',
  payment_status: 'paid',
  total: 118,
  currency: 'INR',
  collector_name: 'Umme Hani',
  kitchen_id: '22222222-2222-2222-2222-222222222222',
  pickup_stop_name: 'Bangalore',
  created_at: '2026-11-21T10:00:00.000Z',
  updated_at: '2026-11-21T10:05:00.000Z',
  cashfree_order_id: 'cf-order-1',
  cashfree_cf_order_id: null,
  cashfree_payment_id: 'pay-1',
  payment_verified_at: '2026-11-21T10:01:00.000Z',
  kitchens: { name: "Swathi's Kitchen" },
  profiles: {
    id: '33333333-3333-3333-3333-333333333333',
    full_name: 'Customer Name',
    email: 'customer@example.com',
    phone: '9999999999',
  },
};

const sampleDetailRow = {
  ...sampleListRow,
  user_id: '33333333-3333-3333-3333-333333333333',
  collector_phone: '9888888888',
  collection_point: null,
  kitchen_note: null,
  pickup_note: null,
  pickup_time: '12:30',
  journey_from: 'Koramangala',
  journey_to: 'Majestic',
  journey_date: '2026-11-21',
  bus_number: 'KA-01',
  seat_number: '12A',
  subtotal: 100,
  pickup_service_fee: 10,
  tax_amount: 8,
  order_items: [
    {
      id: '44444444-4444-4444-4444-444444444444',
      dish_id: null,
      dish_code: 'D1',
      dish_name: 'Meals',
      unit_price: 100,
      quantity: 1,
      line_total: 100,
      created_at: '2026-11-21T10:00:00.000Z',
    },
  ],
};

describe('AdminService orders (mocked)', () => {
  it('lists orders for a valid admin query with pagination metadata', async () => {
    const mock = createOrdersMockClient({
      listRows: [sampleListRow],
      listCount: 1,
    });
    const service = new AdminService(mock.client as never);
    const result = await service.listOrders({ page: 1, pageSize: 20 });

    expect(result.total).toBe(1);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(20);
    expect(result.totalPages).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.orderNumber).toBe('AHA-20261121-000062');
    expect(result.items[0]?.paymentProvider).toBe('cashfree');
    expect(result.items[0]?.customer?.email).toBe('customer@example.com');
    expect(result.items[0]?.priority).toBeDefined();
    expect(['high', 'medium', 'low', null]).toContain(result.items[0]?.priority);
    expect(mock.getLastRange()).toEqual({ from: 0, to: 19 });
  });

  it('sorts by waiting-time priority High to Low with oldest within band', async () => {
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const rows = [
      {
        ...sampleListRow,
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        order_number: 'LOW-NEW',
        status: 'placed',
        created_at: new Date(now - 0.5 * hour).toISOString(),
      },
      {
        ...sampleListRow,
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        order_number: 'HIGH-OLD',
        status: 'placed',
        created_at: new Date(now - 3 * hour).toISOString(),
      },
      {
        ...sampleListRow,
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        order_number: 'HIGH-NEWER',
        status: 'confirmed',
        created_at: new Date(now - 2.5 * hour).toISOString(),
      },
      {
        ...sampleListRow,
        id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
        order_number: 'MED',
        status: 'preparing',
        created_at: new Date(now - 1.5 * hour).toISOString(),
      },
      {
        ...sampleListRow,
        id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
        order_number: 'DONE',
        status: 'completed',
        created_at: new Date(now - 5 * hour).toISOString(),
      },
    ];
    const mock = createOrdersMockClient({ listRows: rows, listCount: 5 });
    const service = new AdminService(mock.client as never);
    const result = await service.listOrders({
      sort: 'priority',
      order: 'desc',
      page: 1,
      pageSize: 20,
    });

    expect(result.items.map((i) => i.orderNumber)).toEqual([
      'HIGH-OLD',
      'HIGH-NEWER',
      'MED',
      'LOW-NEW',
      'DONE',
    ]);
    expect(result.items.map((i) => i.priority)).toEqual([
      'high',
      'high',
      'medium',
      'low',
      null,
    ]);
    expect(mock.getLastOrder()).toEqual({ col: 'created_at', ascending: true });
    expect(mock.getLastRange()).toEqual({ from: 0, to: 9999 });
  });

  it('sorts by waiting-time priority Low to High', async () => {
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const rows = [
      {
        ...sampleListRow,
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        order_number: 'HIGH',
        status: 'placed',
        created_at: new Date(now - 3 * hour).toISOString(),
      },
      {
        ...sampleListRow,
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        order_number: 'LOW-OLDER',
        status: 'placed',
        created_at: new Date(now - 0.8 * hour).toISOString(),
      },
      {
        ...sampleListRow,
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        order_number: 'LOW-NEWER',
        status: 'placed',
        created_at: new Date(now - 0.2 * hour).toISOString(),
      },
    ];
    const mock = createOrdersMockClient({ listRows: rows, listCount: 3 });
    const service = new AdminService(mock.client as never);
    const result = await service.listOrders({
      sort: 'priority',
      order: 'asc',
      page: 1,
      pageSize: 20,
    });

    expect(result.items.map((i) => i.orderNumber)).toEqual([
      'LOW-OLDER',
      'LOW-NEWER',
      'HIGH',
    ]);
  });

  it('sorts by waiting-time priority Medium first', async () => {
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const rows = [
      {
        ...sampleListRow,
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        order_number: 'HIGH',
        status: 'placed',
        created_at: new Date(now - 3 * hour).toISOString(),
      },
      {
        ...sampleListRow,
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        order_number: 'MED',
        status: 'placed',
        created_at: new Date(now - 1.5 * hour).toISOString(),
      },
      {
        ...sampleListRow,
        id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        order_number: 'LOW',
        status: 'placed',
        created_at: new Date(now - 0.2 * hour).toISOString(),
      },
    ];
    const mock = createOrdersMockClient({ listRows: rows, listCount: 3 });
    const service = new AdminService(mock.client as never);
    const result = await service.listOrders({
      sort: 'priority_medium',
      order: 'desc',
      page: 1,
      pageSize: 20,
    });

    expect(result.items.map((i) => i.orderNumber)).toEqual([
      'MED',
      'HIGH',
      'LOW',
    ]);
  });

  it('searches by order number using escaped ilike', async () => {
    const mock = createOrdersMockClient({ listRows: [], listCount: 0 });
    const service = new AdminService(mock.client as never);
    await service.listOrders({ q: 'AHA%_test' });

    expect(mock.filters).toContainEqual({
      op: 'ilike',
      col: 'order_number',
      val: '%AHA\\%\\_test%',
    });
  });

  it('filters by order status', async () => {
    const mock = createOrdersMockClient({ listRows: [], listCount: 0 });
    const service = new AdminService(mock.client as never);
    await service.listOrders({ status: 'preparing' });
    expect(mock.filters).toContainEqual({
      op: 'eq',
      col: 'status',
      val: 'preparing',
    });
  });

  it('filters by payment status', async () => {
    const mock = createOrdersMockClient({ listRows: [], listCount: 0 });
    const service = new AdminService(mock.client as never);
    await service.listOrders({ paymentStatus: 'failed' });
    expect(mock.filters).toContainEqual({
      op: 'eq',
      col: 'payment_status',
      val: 'failed',
    });
  });

  it('filters by date range', async () => {
    const mock = createOrdersMockClient({ listRows: [], listCount: 0 });
    const service = new AdminService(mock.client as never);
    await service.listOrders({ from: '2026-11-01', to: '2026-11-23' });
    expect(mock.filters).toContainEqual({
      op: 'gte',
      col: 'created_at',
      val: '2026-11-01T00:00:00.000Z',
    });
    expect(mock.filters).toContainEqual({
      op: 'lte',
      col: 'created_at',
      val: '2026-11-23T23:59:59.999Z',
    });
  });

  it('rejects inverted date ranges', async () => {
    const mock = createOrdersMockClient({});
    const service = new AdminService(mock.client as never);
    await expect(
      service.listOrders({ from: '2026-11-23', to: '2026-11-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('applies sorting and pagination offsets', async () => {
    const mock = createOrdersMockClient({ listRows: [], listCount: 55 });
    const service = new AdminService(mock.client as never);
    const result = await service.listOrders({
      page: 3,
      pageSize: 10,
      sort: 'total',
      order: 'asc',
    });
    expect(result.totalPages).toBe(6);
    expect(mock.getLastOrder()).toEqual({ col: 'total', ascending: true });
    expect(mock.getLastRange()).toEqual({ from: 20, to: 29 });
  });

  it('returns empty items with zero total pages when no matches', async () => {
    const mock = createOrdersMockClient({ listRows: [], listCount: 0 });
    const service = new AdminService(mock.client as never);
    const result = await service.listOrders({});
    expect(result.items).toEqual([]);
    expect(result.total).toBe(0);
    expect(result.totalPages).toBe(0);
  });

  it('filters unassigned orders by excluding active assignment order ids', async () => {
    const assignedId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const mock = createOrdersMockClient({
      listRows: [sampleListRow],
      listCount: 1,
      activeAssignments: [
        { order_id: assignedId },
        { order_id: assignedId },
      ],
    });
    const service = new AdminService(mock.client as never);
    await service.listOrders({
      unassigned: true,
      page: 1,
      pageSize: 20,
      status: 'placed',
      paymentStatus: 'paid',
      from: '2026-11-01',
      to: '2026-11-23',
    });

    expect(mock.filters).toContainEqual({
      op: 'eq',
      col: 'status',
      val: 'active',
    });
    expect(mock.filters).toContainEqual({
      op: 'eq',
      col: 'status',
      val: 'placed',
    });
    expect(mock.filters).toContainEqual({
      op: 'eq',
      col: 'payment_status',
      val: 'paid',
    });
    expect(mock.filters).toContainEqual({
      op: 'not:in',
      col: 'id',
      val: `("${assignedId}")`,
    });
    expect(mock.getLastRange()).toEqual({ from: 0, to: 19 });
  });

  it('skips id exclusion when there are no active assignments', async () => {
    const mock = createOrdersMockClient({
      listRows: [sampleListRow],
      listCount: 1,
      activeAssignments: [],
    });
    const service = new AdminService(mock.client as never);
    await service.listOrders({ unassigned: true });
    expect(
      mock.filters.some((f) => f.op === 'not:in' && f.col === 'id'),
    ).toBe(false);
  });

  it('surfaces unavailable when active assignments cannot be loaded', async () => {
    const mock = createOrdersMockClient({
      assignmentsError: { message: 'boom' },
    });
    const service = new AdminService(mock.client as never);
    await expect(
      service.listOrders({ unassigned: true }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('returns order detail with items and customer PII for admin', async () => {
    const mock = createOrdersMockClient({ detailRow: sampleDetailRow });
    const service = new AdminService(mock.client as never);
    const detail = await service.getOrder(sampleDetailRow.id);

    expect(detail.orderNumber).toBe('AHA-20261121-000062');
    expect(detail.collectorPhone).toBe('9888888888');
    expect(detail.items).toHaveLength(1);
    expect(detail.itemCount).toBe(1);
    expect(detail.customer?.email).toBe('customer@example.com');
    expect(detail.paymentProvider).toBe('cashfree');
    expect(detail).not.toHaveProperty('cashfree_payment_session_id');
    expect(JSON.stringify(detail)).not.toContain('payment_session');
  });

  it('returns 404 when order is missing', async () => {
    const mock = createOrdersMockClient({ detailRow: null });
    const service = new AdminService(mock.client as never);
    await expect(
      service.getOrder('55555555-5555-5555-5555-555555555555'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('surfaces service unavailable when the admin client is missing', async () => {
    const service = new AdminService(null);
    await expect(service.listOrders({})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe('AdminController orders route guards (metadata)', () => {
  it('protects the controller with AuthGuard and AdminGuard', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminController,
    ) as unknown[];
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
