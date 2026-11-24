import { ServiceUnavailableException } from '@nestjs/common';
import { AdminService } from './admin.service';

type CountResult = { count: number | null; error: unknown };
type ListResult = { data: unknown; error: unknown };

/**
 * Mocked Supabase admin client — unit tests only.
 * These do not hit a live database.
 */
function createMockAdminClient(options: {
  countsByKey: Record<string, number>;
  recentOrders?: unknown[];
  cookApps?: unknown[];
  deliveryApps?: unknown[];
  overviewOrders?: unknown[];
  paidTotals?: unknown[];
  customerRoleId?: string | null;
  customerRoleCount?: number;
}) {
  const {
    countsByKey,
    recentOrders = [],
    cookApps = [],
    deliveryApps = [],
    overviewOrders = [],
    paidTotals = [],
    customerRoleId = 'role-customer',
    customerRoleCount = 0,
  } = options;

  function countKey(table: string, filters: string[]): string {
    return [table, ...filters].join('|');
  }

  return {
    from(table: string) {
      const filters: string[] = [];
      let mode: 'count' | 'list' | 'role' | 'user_roles' = 'list';
      let isPaidRevenue = false;
      let isOverview = false;
      let isRecentOrders = false;
      let isCookApps = false;
      let isDeliveryApps = false;

      const builder: Record<string, unknown> = {};
      const chain = () => builder;

      builder.select = jest.fn((cols: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.head && opts?.count === 'exact') {
          mode = 'count';
        } else if (table === 'roles') {
          mode = 'role';
        } else if (table === 'user_roles') {
          mode = 'user_roles';
        } else if (table === 'orders' && cols.includes('created_at, total, payment_status')) {
          isOverview = true;
        } else if (table === 'orders' && cols === 'total') {
          isPaidRevenue = true;
        } else if (table === 'orders' && cols.includes('order_number')) {
          isRecentOrders = true;
        } else if (table === 'cook_applications') {
          isCookApps = true;
        } else if (table === 'delivery_partner_applications') {
          isDeliveryApps = true;
        }
        return builder;
      });
      builder.eq = jest.fn((col: string, val: string) => {
        filters.push(`eq:${col}=${val}`);
        return builder;
      });
      builder.gte = jest.fn((col: string, val: string) => {
        filters.push(`gte:${col}`);
        void val;
        return builder;
      });
      builder.not = jest.fn((col: string, op: string, val: string) => {
        filters.push(`not:${col}:${op}:${val}`);
        return builder;
      });
      builder.order = jest.fn(chain);
      builder.limit = jest.fn(chain);
      builder.maybeSingle = jest.fn(async () => {
        if (mode === 'role') {
          return {
            data: customerRoleId ? { id: customerRoleId } : null,
            error: null,
          };
        }
        return { data: null, error: null };
      });

      builder.then = (
        onFulfilled?: (value: CountResult | ListResult) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => {
        if (mode === 'count') {
          if (table === 'user_roles') {
            return Promise.resolve({
              count: customerRoleCount,
              error: null,
            } as CountResult).then(onFulfilled, onRejected);
          }
          const key = countKey(table, filters);
          const count = countsByKey[key] ?? countsByKey[table] ?? 0;
          return Promise.resolve({ count, error: null } as CountResult).then(
            onFulfilled,
            onRejected,
          );
        }
        if (isRecentOrders) {
          return Promise.resolve({
            data: recentOrders,
            error: null,
          } as ListResult).then(onFulfilled, onRejected);
        }
        if (isCookApps) {
          return Promise.resolve({ data: cookApps, error: null } as ListResult).then(
            onFulfilled,
            onRejected,
          );
        }
        if (isDeliveryApps) {
          return Promise.resolve({
            data: deliveryApps,
            error: null,
          } as ListResult).then(onFulfilled, onRejected);
        }
        if (isOverview) {
          return Promise.resolve({
            data: overviewOrders,
            error: null,
          } as ListResult).then(onFulfilled, onRejected);
        }
        if (isPaidRevenue) {
          return Promise.resolve({
            data: paidTotals,
            error: null,
          } as ListResult).then(onFulfilled, onRejected);
        }
        return Promise.resolve({ data: [], error: null } as ListResult).then(
          onFulfilled,
          onRejected,
        );
      };

      return builder;
    },
  };
}

describe('AdminService (mocked Supabase — no live database)', () => {
  it('fails closed without Supabase admin client', async () => {
    const service = new AdminService(null);
    await expect(service.getDashboard()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    await expect(
      service.getSession('user-1', 'token'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('returns zero counts when the database has no matching rows', async () => {
    const client = createMockAdminClient({
      countsByKey: {
        orders: 0,
        kitchens: 0,
        delivery_partners: 0,
        cook_applications: 0,
        delivery_partner_applications: 0,
      },
      customerRoleCount: 0,
    });
    const service = new AdminService(client as never);
    const dashboard = await service.getDashboard();

    expect(dashboard.metrics.totalOrders).toBe(0);
    expect(dashboard.metrics.cancelledOrders).toBe(0);
    expect(dashboard.metrics.failedPayments).toBe(0);
    expect(dashboard.metrics.activeDeliveryPartners).toBe(0);
    expect(dashboard.metrics.unassignedOrders).toBe(0);
    expect(dashboard.metrics.orderStatusCounts).toEqual({
      placed: 0,
      confirmed: 0,
      preparing: 0,
      ready_for_pickup: 0,
      completed: 0,
      cancelled: 0,
    });
    expect(dashboard.recentOrders).toEqual([]);
    expect(dashboard.notes.confirmedStatus).toMatch(/payment confirmed/i);
    expect(dashboard.notes.activeDeliveryPartners).toMatch(/Not online/i);
    expect(dashboard.notes.unassignedOrders).toMatch(/active/i);
  });

  it('exposes cancelled, failed payments, active partners, and each order status', async () => {
    const client = createMockAdminClient({
      countsByKey: {
        orders: 20,
        'orders|gte:created_at': 3,
        'orders|not:status:in:(completed,cancelled)': 8,
        'orders|eq:status=completed': 7,
        'orders|eq:status=cancelled': 5,
        'orders|eq:payment_status=failed': 2,
        'delivery_partners|eq:status=active': 4,
        'orders|eq:status=placed': 1,
        'orders|eq:status=confirmed': 2,
        'orders|eq:status=preparing': 3,
        'orders|eq:status=ready_for_pickup': 2,
        kitchens: 6,
        'cook_applications|eq:status=pending': 1,
        'delivery_partner_applications|eq:status=pending': 1,
        'order_delivery_assignments|eq:status=active': 6,
      },
      customerRoleCount: 10,
      paidTotals: [{ total: 100 }, { total: 50.5 }],
      recentOrders: [
        {
          id: 'o1',
          order_number: 'AHA-1',
          status: 'confirmed',
          payment_status: 'paid',
          total: 150,
          created_at: '2026-11-22T10:00:00.000Z',
          kitchen_id: 'k1',
          collector_name: 'Mitra',
          pickup_stop_name: 'Majestic',
          kitchens: { name: 'Swathi’s Kitchen' },
        },
      ],
    });
    const service = new AdminService(client as never);
    const dashboard = await service.getDashboard();

    expect(dashboard.metrics.cancelledOrders).toBe(5);
    expect(dashboard.metrics.failedPayments).toBe(2);
    expect(dashboard.metrics.activeDeliveryPartners).toBe(4);
    expect(dashboard.metrics.unassignedOrders).toBe(14);
    expect(dashboard.metrics.totalRevenue).toBe(150.5);
    expect(dashboard.metrics.orderStatusCounts).toEqual({
      placed: 1,
      confirmed: 2,
      preparing: 3,
      ready_for_pickup: 2,
      completed: 7,
      cancelled: 5,
    });
    expect(dashboard.recentOrders[0]).toMatchObject({
      orderNumber: 'AHA-1',
      kitchenName: 'Swathi’s Kitchen',
      pickupStopName: 'Majestic',
      status: 'confirmed',
      paymentStatus: 'paid',
    });
  });

  it('maps kitchen name when Supabase returns kitchens as an array embed', async () => {
    const client = createMockAdminClient({
      countsByKey: { orders: 0 },
      recentOrders: [
        {
          id: 'o2',
          order_number: 'AHA-2',
          status: 'placed',
          payment_status: 'pending',
          total: 10,
          created_at: '2026-11-22T11:00:00.000Z',
          kitchen_id: 'k2',
          collector_name: 'A',
          pickup_stop_name: '  KR Market  ',
          kitchens: [{ name: 'Lakshmi Kitchen' }],
        },
      ],
    });
    const service = new AdminService(client as never);
    const dashboard = await service.getDashboard();
    expect(dashboard.recentOrders[0].kitchenName).toBe('Lakshmi Kitchen');
    expect(dashboard.recentOrders[0].pickupStopName).toBe('KR Market');
  });
});
