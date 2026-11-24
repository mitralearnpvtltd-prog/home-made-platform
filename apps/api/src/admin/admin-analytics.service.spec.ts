import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminController } from './admin.controller';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';

function createCountClient(counts: Record<string, number>) {
  return {
    from: jest.fn((table: string) => {
      const builder: Record<string, unknown> = {};
      builder.select = jest.fn(() => builder);
      builder.eq = jest.fn(() => builder);
      builder.maybeSingle = jest.fn(() =>
        Promise.resolve({
          data: table === 'roles' ? { id: 'role-customer' } : null,
          error: null,
        }),
      );
      builder.then = (
        onFulfilled?: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) =>
        Promise.resolve({
          data: null,
          error: null,
          count: counts[table] ?? 0,
        }).then(onFulfilled, onRejected);
      // Paid totals pagination path
      builder.range = jest.fn(() => builder);
      return builder;
    }),
  };
}

describe('AdminAnalyticsService', () => {
  it('rejects incomplete date ranges', () => {
    const service = new AdminAnalyticsService({} as never);
    expect(() => service.resolveRange({ from: '2026-11-01' })).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.resolveRange({ from: '2026-11-10', to: '2026-11-01' }),
    ).toThrow(BadRequestException);
  });

  it('resolves inclusive IST day bounds', () => {
    const service = new AdminAnalyticsService({} as never);
    expect(
      service.resolveRange({ from: '2026-11-01', to: '2026-11-07' }),
    ).toEqual({
      from: '2026-11-01',
      to: '2026-11-07',
      startIso: '2026-11-01T00:00:00.000+05:30',
      endIso: '2026-11-07T23:59:59.999+05:30',
    });
  });

  it('computes all-time KPIs including total riders across statuses', async () => {
    const client = createCountClient({
      orders: 12,
      kitchens: 4,
      delivery_partners: 9,
      user_roles: 20,
    });
    // Override paid totals fetch: first range returns empty so loop ends with 0 revenue
    const service = new AdminAnalyticsService(client as never);
    // Monkey-patch paid totals to a known sum without full pagination mock complexity
    (
      service as unknown as {
        fetchAllPaidTotals: () => Promise<number[]>;
      }
    ).fetchAllPaidTotals = async () => [100, 50.5];
    (
      service as unknown as {
        countCustomerProfiles: () => Promise<number>;
      }
    ).countCustomerProfiles = async () => 20;

    const metrics = await service.getMetrics();
    expect(metrics.totalOrders).toBe(12);
    expect(metrics.grossPaidRevenue).toBe(150.5);
    expect(metrics.totalCustomers).toBe(20);
    expect(metrics.totalHomeChefs).toBe(4);
    expect(metrics.totalRiders).toBe(9);
    expect(metrics.currency).toBe('INR');
  });

  it('throws when service role client is missing', async () => {
    const service = new AdminAnalyticsService(null);
    await expect(service.getMetrics()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('protects analytics controller routes with AuthGuard + AdminGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController);
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
