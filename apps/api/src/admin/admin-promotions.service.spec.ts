import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { AdminController } from './admin.controller';
import { AdminPromotionsService } from './admin-promotions.service';
import type { AdminPromotionDto } from './admin-promotions.types';

type MockError = { message: string; code?: string };
type QueryResult = {
  data: unknown;
  error: MockError | null;
  count?: number | null;
};

const PROMOTION_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const promotionRow = {
  id: PROMOTION_ID,
  name: 'Welcome',
  description: 'First order',
  promotion_type: 'coupon',
  discount_type: 'percentage',
  discount_value: 10,
  maximum_discount_cap: 75,
  target_audience: 'new',
  starts_at: '2026-12-01T00:00:00.000Z',
  ends_at: '2027-01-01T00:00:00.000Z',
  is_enabled: true,
  overall_usage_limit: 100,
  per_customer_usage_limit: 1,
  archived_at: null,
  created_at: '2026-11-25T10:00:00.000Z',
  updated_at: '2026-11-26T10:00:00.000Z',
};
const codeRows = [
  {
    canonical_code: 'WELCOME-10',
    created_at: '2026-11-25T10:00:00.000Z',
    retired_at: null,
  },
];

type MockPromotionRow = Omit<
  typeof promotionRow,
  'archived_at' | 'is_enabled' | 'maximum_discount_cap'
> & {
  archived_at: string | null;
  is_enabled: boolean;
  maximum_discount_cap: number | null;
};

function createMock(options: {
  rpcResults?: Record<string, { data?: unknown; error?: MockError | null }>;
  promotion?: MockPromotionRow | null;
  codes?: typeof codeRows;
} = {}) {
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpcResults = options.rpcResults ?? {};
  const client = {
    rpc: jest.fn((name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      const result = rpcResults[name] ?? { data: null, error: null };
      return Promise.resolve({
        data: result.data ?? null,
        error: result.error ?? null,
      });
    }),
    from: jest.fn((table: string) => {
      const filters: Array<{ op: string; column: string; value: unknown }> = [];
      let headCount = false;
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = jest.fn(
        (_columns: string, options?: { head?: boolean }) => {
          headCount = Boolean(options?.head);
          return builder;
        },
      );
      for (const op of ['eq', 'is', 'lte', 'gt'] as const) {
        builder[op] = jest.fn((column: string, value: unknown) => {
          filters.push({ op, column, value });
          return builder;
        });
      }
      builder.order = jest.fn(chain);
      builder.maybeSingle = jest.fn(async () => ({
        data: options.promotion === undefined ? promotionRow : options.promotion,
        error: null,
      }));
      builder.then = (
        resolve: (result: QueryResult) => unknown,
        reject?: (error: unknown) => unknown,
      ) => {
        let result: QueryResult;
        if (table === 'promotion_coupon_codes') {
          result = { data: options.codes ?? codeRows, error: null };
        } else if (headCount) {
          const enabled = filters.some(
            (filter) =>
              filter.op === 'eq' &&
              filter.column === 'is_enabled' &&
              filter.value === true,
          );
          const startsBeforeOrAt = filters.some(
            (filter) => filter.op === 'lte' && filter.column === 'starts_at',
          );
          const startsAfter = filters.some(
            (filter) => filter.op === 'gt' && filter.column === 'starts_at',
          );
          const endsBeforeOrAt = filters.some(
            (filter) => filter.op === 'lte' && filter.column === 'ends_at',
          );
          const endsAfter = filters.some(
            (filter) => filter.op === 'gt' && filter.column === 'ends_at',
          );
          const count =
            enabled && startsBeforeOrAt && endsAfter
              ? 2
              : enabled && startsAfter && endsAfter
                ? 1
                : !enabled && endsBeforeOrAt
                  ? 3
                  : 10;
          result = { data: null, error: null, count };
        } else {
          result = { data: [], error: null, count: 0 };
        }
        return Promise.resolve(result).then(resolve, reject);
      };
      return builder;
    }),
  };
  return {
    client: client as unknown as SupabaseClient,
    rpcCalls,
  };
}

const validCreate = {
  name: ' Welcome ',
  description: 'First order',
  promotionType: 'coupon' as const,
  couponCode: ' welcome-10 ',
  discountType: 'percentage' as const,
  discountValue: 10,
  maximumDiscountCap: 75,
  targetAudience: 'new' as const,
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2027-01-01T00:00:00.000Z',
  isEnabled: true,
  overallUsageLimit: 100,
  perCustomerUsageLimit: 1,
};

describe('AdminPromotionsService', () => {
  it('protects all promotion endpoints with AuthGuard and AdminGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController);
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });

  it('creates promotions through the transactional RPC with a canonical coupon code', async () => {
    const response = {
      id: PROMOTION_ID,
      name: 'Welcome',
    } as AdminPromotionDto;
    const mock = createMock({
      rpcResults: {
        admin_promotions_create: { data: response },
      },
    });
    const service = new AdminPromotionsService(mock.client);

    await expect(
      service.createPromotion(ADMIN_ID, validCreate),
    ).resolves.toBe(response);
    expect(mock.rpcCalls[0]).toMatchObject({
      name: 'admin_promotions_create',
      args: {
        p_actor_profile_id: ADMIN_ID,
        p_name: 'Welcome',
        p_coupon_code: 'WELCOME-10',
        p_maximum_discount_cap: 75,
      },
    });
  });

  it('rejects invalid cross-field combinations before calling the database', async () => {
    const mock = createMock();
    const service = new AdminPromotionsService(mock.client);

    await expect(
      service.createPromotion(ADMIN_ID, {
        ...validCreate,
        promotionType: 'automatic',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createPromotion(ADMIN_ID, {
        ...validCreate,
        discountType: 'fixed_amount',
        maximumDiscountCap: 10,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createPromotion(ADMIN_ID, {
        ...validCreate,
        startsAt: '2026-12-01T00:00:00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mock.rpcCalls).toHaveLength(0);
  });

  it('returns a conflict when a new code duplicates any historical code', async () => {
    const mock = createMock({
      rpcResults: {
        admin_promotions_create: {
          error: {
            code: '23505',
            message: 'duplicate key value violates unique constraint',
          },
        },
      },
    });
    const service = new AdminPromotionsService(mock.client);

    await expect(
      service.createPromotion(ADMIN_ID, validCreate),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rotates codes using one update RPC and preserves the expected version', async () => {
    const updated = { id: PROMOTION_ID } as AdminPromotionDto;
    const mock = createMock({
      rpcResults: {
        admin_promotions_update: { data: updated },
      },
    });
    const service = new AdminPromotionsService(mock.client);

    await expect(
      service.updatePromotion(ADMIN_ID, PROMOTION_ID, {
        couponCode: 'next-20',
      }),
    ).resolves.toBe(updated);
    expect(mock.rpcCalls).toHaveLength(1);
    expect(mock.rpcCalls[0]).toMatchObject({
      name: 'admin_promotions_update',
      args: {
        p_coupon_code: 'NEXT-20',
        p_expected_updated_at: promotionRow.updated_at,
      },
    });
  });

  it('rejects edits after archive without calling a mutation RPC', async () => {
    const mock = createMock({
      promotion: {
        ...promotionRow,
        archived_at: '2026-11-26T12:00:00.000Z',
        is_enabled: false,
      } as MockPromotionRow,
    });
    const service = new AdminPromotionsService(mock.client);

    await expect(
      service.updatePromotion(ADMIN_ID, PROMOTION_ID, { name: 'Changed' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mock.rpcCalls).toHaveLength(0);
  });

  it('rejects maximum-discount-cap changes after redemption, including null transitions', async () => {
    const capChanges: Array<{
      name: string;
      previousCap: number | null;
      requestedCap: number | null;
    }> = [
      { name: 'NULL to a value', previousCap: null, requestedCap: 50 },
      { name: 'a value to NULL', previousCap: 75, requestedCap: null },
      { name: 'a value to a different value', previousCap: 75, requestedCap: 50 },
    ];

    for (const { previousCap, requestedCap } of capChanges) {
      const mock = createMock({
        promotion: {
          ...promotionRow,
          maximum_discount_cap: previousCap,
        },
        rpcResults: {
          admin_promotions_update: {
            error: {
              code: '55000',
              message:
                'discount type, discount value, maximum discount cap, and target audience cannot change after a redeemed usage',
            },
          },
        },
      });
      const service = new AdminPromotionsService(mock.client);

      await expect(
        service.updatePromotion(ADMIN_ID, PROMOTION_ID, {
          maximumDiscountCap: requestedCap,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(mock.rpcCalls[0]).toMatchObject({
        name: 'admin_promotions_update',
        args: { p_maximum_discount_cap: requestedCap },
      });
    }
  });

  it('allows unrelated edits while preserving the existing discount cap', async () => {
    const updated = { id: PROMOTION_ID } as AdminPromotionDto;
    const mock = createMock({
      rpcResults: {
        admin_promotions_update: { data: updated },
      },
    });
    const service = new AdminPromotionsService(mock.client);

    await expect(
      service.updatePromotion(ADMIN_ID, PROMOTION_ID, {
        name: 'Renamed promotion',
        description: 'Updated description',
      }),
    ).resolves.toBe(updated);
    expect(mock.rpcCalls[0]).toMatchObject({
      name: 'admin_promotions_update',
      args: {
        p_name: 'Renamed promotion',
        p_description: 'Updated description',
        p_maximum_discount_cap: 75,
      },
    });
  });

  it('returns a conflict when the database rejects discount edits after redemption', async () => {
    const mock = createMock({
      rpcResults: {
        admin_promotions_update: {
          error: {
            code: '55000',
            message:
              'discount type, discount value, maximum discount cap, and target audience cannot change after a redeemed usage',
          },
        },
      },
    });
    const service = new AdminPromotionsService(mock.client);

    await expect(
      service.updatePromotion(ADMIN_ID, PROMOTION_ID, {
        discountValue: 20,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('calculates KPI counts through filtered server-side counts', async () => {
    const mock = createMock();
    const service = new AdminPromotionsService(mock.client);

    await expect(service.getMetrics()).resolves.toEqual({
      total: 10,
      active: 2,
      scheduled: 1,
      expired: 3,
    });
  });

  it('does not present configured usage limits as enforced usage counts', async () => {
    const mock = createMock();
    const service = new AdminPromotionsService(mock.client);

    const detail = await service.getPromotion(PROMOTION_ID);
    expect(detail.overallUsageLimit).toBe(100);
    expect(detail.perCustomerUsageLimit).toBe(1);
    expect(Object.keys(detail)).not.toContain('usageCount');
  });

  it('reports an unavailable service when the privileged client is absent', async () => {
    const service = new AdminPromotionsService(null);
    await expect(
      service.getPromotion(PROMOTION_ID),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
