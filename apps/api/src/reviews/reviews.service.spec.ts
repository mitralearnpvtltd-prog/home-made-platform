import { ConfigService } from '@nestjs/config';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { ReviewsService } from './reviews.service';
import type { SubmitReviewDto } from './dto/reviews.dto';

const TEST_OTP_HASH_PEPPER = 'test-otp-hash-pepper-with-at-least-32-bytes';

function getTestReviewCursorKey(): Buffer {
  return createHmac('sha256', TEST_OTP_HASH_PEPPER)
    .update('aahaa:admin-reviews:cursor-signing:v1')
    .digest();
}

function createReviewsService(
  client: unknown,
  otpHashPepper: string | null = TEST_OTP_HASH_PEPPER,
): ReviewsService {
  const configService = {
    get: jest.fn((key: string) =>
      key === 'otpHashPepper' ? otpHashPepper ?? undefined : undefined,
    ),
  };
  return new ReviewsService(
    client as SupabaseClient,
    configService as unknown as ConfigService,
  );
}

function encodeTestCursor(payload: Record<string, unknown>): string {
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url',
  );
  const signature = createHmac('sha256', getTestReviewCursorKey())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

type MockQueryResult = {
  data: unknown;
  error: unknown;
  count?: number | null;
};

function createQueryClient(options: {
  singleResults?: Record<string, MockQueryResult>;
  queryResults?: Record<string, MockQueryResult[]>;
} = {}) {
  const calls: Array<{
    table: string;
    selects: Array<{ columns: string; options?: unknown }>;
    equals: Array<[string, unknown]>;
    nullChecks: Array<[string, unknown]>;
    or?: string;
    range?: [number, number];
    orders: Array<{ column: string; ascending: boolean }>;
    limit?: number;
  }> = [];
  const queryIndexes = new Map<string, number>();
  const client = {
    rpc: jest.fn(),
    from: jest.fn((table: string) => {
      const call: (typeof calls)[number] = {
        table,
        selects: [],
        equals: [],
        nullChecks: [],
        orders: [],
      };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      builder.select = jest.fn((columns: string, selectOptions?: unknown) => {
        call.selects.push({ columns, options: selectOptions });
        return builder;
      });
      builder.eq = jest.fn((column: string, value: unknown) => {
        call.equals.push([column, value]);
        return builder;
      });
      builder.is = jest.fn((column: string, value: unknown) => {
        call.nullChecks.push([column, value]);
        return builder;
      });
      builder.or = jest.fn((expression: string) => {
        call.or = expression;
        return builder;
      });
      builder.range = jest.fn((from: number, to: number) => {
        call.range = [from, to];
        return builder;
      });
      builder.order = jest.fn(
        (column: string, orderOptions: { ascending: boolean }) => {
          call.orders.push({ column, ascending: orderOptions.ascending });
          return builder;
        },
      );
      builder.limit = jest.fn((limit: number) => {
        call.limit = limit;
        return builder;
      });
      builder.maybeSingle = jest.fn(async () => {
        return (
          options.singleResults?.[table] ?? { data: null, error: null }
        );
      });
      (
        builder as {
          then: (
            onFulfilled?: (value: MockQueryResult) => unknown,
            onRejected?: (reason: unknown) => unknown,
          ) => Promise<unknown>;
        }
      ).then = (onFulfilled, onRejected) => {
        const index = queryIndexes.get(table) ?? 0;
        queryIndexes.set(table, index + 1);
        const result =
          options.queryResults?.[table]?.[index] ?? {
            data: [],
            error: null,
            count: 0,
          };
        return Promise.resolve(result).then(onFulfilled, onRejected);
      };
      return builder;
    }),
  };
  return { client, calls };
}

describe('ReviewsService', () => {
  const customerId = 'c14fb2ec-3455-4320-9cbf-041a99f7c09d';
  const orderId = 'de2ef1c9-24f2-4c64-bbef-f2aeb00ffac8';
  const assignmentId = '1c2b9c9b-ea58-43e9-8742-03496c8c0abf';
  let rpc: jest.Mock;
  let service: ReviewsService;

  beforeEach(() => {
    rpc = jest.fn().mockResolvedValue({
      data: { id: 'review-id', rating: 5 },
      error: null,
    });
    service = createReviewsService({ rpc });
  });

  it('submits using the authenticated customer id and only the eligible review inputs', async () => {
    const dto: SubmitReviewDto = {
      orderId,
      type: 'rider',
      rating: 5,
      body: '  Great delivery  ',
      assignmentId,
    };

    await service.submitReview(customerId, dto);

    expect(rpc).toHaveBeenCalledWith('customer_submit_review', {
      p_customer_profile_id: customerId,
      p_order_id: orderId,
      p_review_type: 'rider',
      p_rating: 5,
      p_body: 'Great delivery',
      p_assignment_id: assignmentId,
    });
    expect(rpc.mock.calls[0][1]).not.toHaveProperty('p_author_profile_id');
  });

  it('lists only the authenticated customer non-deleted reviews', async () => {
    const { client, calls } = createQueryClient({
      queryResults: {
        reviews: [
          {
            data: [
              {
                id: 'review-own',
                review_type: 'food',
                target_type: 'order',
                order_id: orderId,
                rating: 4,
                body: 'Good',
                reviewed_at: '2026-01-02T00:00:00.000Z',
                is_hidden: false,
              },
            ],
            error: null,
          },
        ],
      },
    });
    service = createReviewsService(client);

    await expect(service.listOwnReviews(customerId)).resolves.toEqual([
      expect.objectContaining({ id: 'review-own', orderId, rating: 4 }),
    ]);
    expect(calls[0]?.equals).toContainEqual([
      'author_profile_id',
      customerId,
    ]);
    expect(calls[0]?.nullChecks).toContainEqual(['deleted_at', null]);
    expect(calls[0]?.selects[0]?.columns).not.toContain('author_profile_id');
  });

  it('soft-deletes and reports through dedicated database functions', async () => {
    await service.softDeleteReview(customerId, 'review-id');
    await service.reportReview(customerId, 'review-id', {
      reason: '  Inappropriate content  ',
    });

    expect(rpc).toHaveBeenNthCalledWith(1, 'customer_soft_delete_review', {
      p_customer_profile_id: customerId,
      p_review_id: 'review-id',
    });
    expect(rpc).toHaveBeenNthCalledWith(2, 'customer_report_review', {
      p_reporter_profile_id: customerId,
      p_review_id: 'review-id',
      p_reason: 'Inappropriate content',
    });
  });

  it('uses the migration 660 argument names for Admin moderation RPCs', async () => {
    await service.moderateReview('admin-profile-id', 'review-id', {
      action: 'hide',
      note: '  Needs review  ',
    });
    await service.updateReport('admin-profile-id', 'report-id', {
      status: 'resolved',
      note: '  Reviewed  ',
    });

    expect(rpc).toHaveBeenNthCalledWith(1, 'admin_moderate_review', {
      p_admin_profile_id: 'admin-profile-id',
      p_review_id: 'review-id',
      p_action: 'hide',
      p_note: 'Needs review',
    });
    expect(rpc).toHaveBeenNthCalledWith(2, 'admin_update_review_report', {
      p_admin_profile_id: 'admin-profile-id',
      p_report_id: 'report-id',
      p_status: 'resolved',
      p_note: 'Reviewed',
    });
  });

  it('maps the migration kitchen-not-found error to HTTP not found', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '23503', message: 'Order kitchen not found' },
    });

    await expect(
      service.submitReview(customerId, {
        orderId,
        type: 'home_chef',
        rating: 5,
      }),
    ).rejects.toMatchObject({
      constructor: NotFoundException,
      message: 'Order kitchen not found',
    });
  });

  it('maps concurrent duplicate submissions to a conflict', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '23505', message: 'unique violation' },
    });

    await expect(
      service.submitReview(customerId, {
        orderId,
        type: 'food',
        rating: 4,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('uses deterministic keyset ordering and returns a next cursor', async () => {
    const first = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      created_at: '2026-11-27T09:00:00.000Z',
    };
    const second = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      created_at: '2026-11-27T08:00:00.000Z',
    };
    const { client, calls } = createQueryClient({
      queryResults: {
        reviews: [{ data: [first, second], error: null }],
      },
    });
    const reviewsService = createReviewsService(client);

    const result = await reviewsService.listAdminReviews({ pageSize: 1 });
    expect(result).toMatchObject({
      items: [first],
      pageSize: 1,
      hasMore: true,
    });
    expect(result.nextCursor).toBeTruthy();
    expect(calls[0]).toMatchObject({
      table: 'reviews',
      range: [0, 1],
      orders: [
        { column: 'created_at', ascending: false },
        { column: 'id', ascending: false },
      ],
    });
    expect(calls[0]?.selects[0]?.options).toBeUndefined();
    expect(calls[0]?.or).toBeUndefined();
    const [encodedPayload, signature] = result.nextCursor!.split('.');
    expect(signature).toBe(
      createHmac('sha256', getTestReviewCursorKey())
        .update(encodedPayload!)
        .digest('base64url'),
    );
    expect(
      JSON.parse(
        Buffer.from(encodedPayload!, 'base64url').toString('utf8'),
      ),
    ).toEqual({
      version: 1,
      createdAt: first.created_at,
      id: first.id,
    });
  });

  it('uses the cursor tuple for the next page and marks completion explicitly', async () => {
    const first = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      created_at: '2026-11-27T09:00:00.000Z',
    };
    const second = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      created_at: '2026-11-27T08:00:00.000Z',
    };
    const { client, calls } = createQueryClient({
      queryResults: {
        reviews: [
          { data: [first, second], error: null },
          { data: [second], error: null },
        ],
      },
    });
    const reviewsService = createReviewsService(client);

    const initial = await reviewsService.listAdminReviews({ pageSize: 1 });
    const final = await reviewsService.listAdminReviews({
      pageSize: 1,
      cursor: initial.nextCursor!,
    });

    expect(final).toEqual({
      items: [second],
      pageSize: 1,
      nextCursor: null,
      hasMore: false,
    });
    expect(calls[1]?.or).toBe(
      `created_at.lt.${first.created_at},and(created_at.eq.${first.created_at},id.lt.${first.id})`,
    );
    expect(calls[1]?.range).toEqual([0, 1]);
  });

  it('preserves PostgreSQL microseconds across page boundaries without skips or duplicates', async () => {
    const first = {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      created_at: '2026-11-27T09:00:00.123456Z',
    };
    const second = {
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      created_at: '2026-11-27T09:00:00.123455Z',
    };
    const third = {
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      created_at: '2026-11-27T09:00:00.123454Z',
    };
    const { client, calls } = createQueryClient({
      queryResults: {
        reviews: [
          { data: [first, second], error: null },
          { data: [second, third], error: null },
          { data: [third], error: null },
        ],
      },
    });
    const reviewsService = createReviewsService(client);

    const pageOne = await reviewsService.listAdminReviews({ pageSize: 1 });
    const pageTwo = await reviewsService.listAdminReviews({
      pageSize: 1,
      cursor: pageOne.nextCursor!,
    });
    const pageThree = await reviewsService.listAdminReviews({
      pageSize: 1,
      cursor: pageTwo.nextCursor!,
    });
    const loaded = [
      ...pageOne.items,
      ...pageTwo.items,
      ...pageThree.items,
    ];

    expect(pageOne.hasMore).toBe(true);
    expect(pageTwo.hasMore).toBe(true);
    expect(pageThree.hasMore).toBe(false);
    const [encodedPayload] = pageOne.nextCursor!.split('.');
    expect(
      JSON.parse(
        Buffer.from(encodedPayload!, 'base64url').toString('utf8'),
      ).createdAt,
    ).toBe(first.created_at);
    expect(calls[1]?.or).toBe(
      `created_at.lt.${first.created_at},and(created_at.eq.${first.created_at},id.lt.${first.id})`,
    );
    expect(calls[2]?.or).toBe(
      `created_at.lt.${second.created_at},and(created_at.eq.${second.created_at},id.lt.${second.id})`,
    );
    expect(loaded.map((row) => row.id)).toEqual([
      first.id,
      second.id,
      third.id,
    ]);
    expect(new Set(loaded.map((row) => row.id)).size).toBe(3);
  });

  it('rejects invalid cursors before constructing a database query', async () => {
    const { client } = createQueryClient();
    const reviewsService = createReviewsService(client);

    const malformed = 'not-a-signed-cursor';
    const invalidTimestamp = encodeTestCursor({
      version: 1,
      createdAt: '2026-99-99T09:00:00.123456Z',
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });

    await expect(
      reviewsService.listAdminReviews({ pageSize: 10, cursor: malformed }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      reviewsService.listAdminReviews({
        pageSize: 10,
        cursor: invalidTimestamp,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('rejects a cursor with an altered payload', async () => {
    const { client } = createQueryClient();
    const reviewsService = createReviewsService(client);
    const original = encodeTestCursor({
      version: 1,
      createdAt: '2026-11-27T09:00:00.123456Z',
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    const [encodedPayload, signature] = original.split('.');
    const payload = JSON.parse(
      Buffer.from(encodedPayload!, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    payload.createdAt = '2026-11-27T09:00:00.123455Z';
    const alteredPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
      'base64url',
    );

    await expect(
      reviewsService.listAdminReviews({
        pageSize: 10,
        cursor: `${alteredPayload}.${signature}`,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('rejects a cursor with an altered signature', async () => {
    const { client } = createQueryClient();
    const reviewsService = createReviewsService(client);
    const [encodedPayload, signature] = encodeTestCursor({
      version: 1,
      createdAt: '2026-11-27T09:00:00.123456Z',
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }).split('.');
    const alteredSignature =
      `${signature![0] === 'A' ? 'B' : 'A'}${signature!.slice(1)}`;

    await expect(
      reviewsService.listAdminReviews({
        pageSize: 10,
        cursor: `${encodedPayload}.${alteredSignature}`,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('fails review pagination when the signing secret is missing', async () => {
    const { client } = createQueryClient();
    const reviewsService = createReviewsService(client, null);

    await expect(
      reviewsService.listAdminReviews({ pageSize: 10 }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('rejects a cursor signing secret shorter than 32 bytes', async () => {
    const { client } = createQueryClient();
    const reviewsService = createReviewsService(client, 'too-short');

    await expect(
      reviewsService.listAdminReviews({ pageSize: 10 }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(client.from).not.toHaveBeenCalled();
  });

  it('does not skip or duplicate pre-existing reviews when a new review is inserted between pages', async () => {
    const existing = [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        created_at: '2026-11-27T09:00:00.000Z',
      },
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        created_at: '2026-11-27T08:00:00.000Z',
      },
      {
        id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        created_at: '2026-11-27T07:00:00.000Z',
      },
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        created_at: '2026-11-27T06:00:00.000Z',
      },
    ];
    const inserted = {
      id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
      created_at: '2026-11-27T10:00:00.000Z',
    };
    let rows = [...existing];
    let pageNumber = 0;
    const client = {
      rpc: jest.fn(),
      from: jest.fn(() => {
        let cursorExpression: string | null = null;
        let rangeTo = 0;
        const builder: Record<string, unknown> = {};
        builder.select = jest.fn(() => builder);
        builder.order = jest.fn(() => builder);
        builder.or = jest.fn((expression: string) => {
          cursorExpression = expression;
          return builder;
        });
        builder.range = jest.fn((_from: number, to: number) => {
          rangeTo = to;
          return builder;
        });
        (
          builder as {
            then: (
              onFulfilled?: (value: { data: unknown[]; error: null }) => unknown,
              onRejected?: (reason: unknown) => unknown,
            ) => Promise<unknown>;
          }
        ).then = (onFulfilled, onRejected) => {
          pageNumber += 1;
          if (pageNumber === 2) rows = [inserted, ...rows];
          let eligible = [...rows];
          if (cursorExpression) {
            const match = cursorExpression.match(
              /^created_at\.lt\.(.*),and\(created_at\.eq\.(.*),id\.lt\.([0-9a-f-]+)\)$/,
            );
            if (!match) throw new Error('Invalid generated keyset predicate.');
            const [, beforeTime, equalTime, beforeId] = match;
            eligible = eligible.filter(
              (row) =>
                row.created_at < beforeTime! ||
                (row.created_at === equalTime! && row.id < beforeId!),
            );
          }
          eligible.sort((left, right) =>
            left.created_at === right.created_at
              ? right.id.localeCompare(left.id)
              : right.created_at.localeCompare(left.created_at),
          );
          return Promise.resolve({
            data: eligible.slice(0, rangeTo + 1),
            error: null,
          }).then(onFulfilled, onRejected);
        };
        return builder;
      }),
    };
    const reviewsService = createReviewsService(client);

    const first = await reviewsService.listAdminReviews({ pageSize: 2 });
    const second = await reviewsService.listAdminReviews({
      pageSize: 2,
      cursor: first.nextCursor!,
    });
    const loaded = [...first.items, ...second.items];

    expect(first.hasMore).toBe(true);
    expect(second.hasMore).toBe(false);
    expect(loaded.map((row) => row.id)).toEqual(existing.map((row) => row.id));
    expect(new Set(loaded.map((row) => row.id)).size).toBe(existing.length);
  });

  it('paginates reports with exact counts and optional status filtering', async () => {
    const { client, calls } = createQueryClient({
      queryResults: {
        review_reports: [{ data: [{ id: 'report-1' }], error: null, count: 237 }],
      },
    });
    const reportsService = createReviewsService(client);

    await expect(
      reportsService.listAdminReports({
        status: 'open',
        page: 3,
        pageSize: 100,
      }),
    ).resolves.toEqual({
      items: [{ id: 'report-1' }],
      page: 3,
      pageSize: 100,
      total: 237,
    });
    expect(calls[0]).toMatchObject({
      table: 'review_reports',
      range: [200, 299],
      orders: [
        { column: 'created_at', ascending: false },
        { column: 'id', ascending: false },
      ],
      equals: [['status', 'open']],
    });
    expect(calls[0]?.selects[0]?.options).toEqual({ count: 'exact' });
    expect(calls[0]?.limit).toBeUndefined();
  });

  it('fails instead of returning a success-shaped zero when report count is unavailable', async () => {
    const { client } = createQueryClient({
      queryResults: {
        review_reports: [{ data: [], error: null, count: null }],
      },
    });
    const reportsService = createReviewsService(client);

    await expect(
      reportsService.listAdminReports({ page: 1, pageSize: 50 }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('returns newest moderation events first while retaining the bounded query', async () => {
    const { client, calls } = createQueryClient({
      queryResults: {
        review_moderation_events: [{ data: [], error: null }],
      },
    });
    const reportsService = createReviewsService(client);

    await reportsService.listAdminReviewHistory('review-id');

    expect(calls[0]).toMatchObject({
      table: 'review_moderation_events',
      equals: [['review_id', 'review-id']],
      orders: [
        { column: 'created_at', ascending: false },
        { column: 'id', ascending: false },
      ],
      limit: 500,
    });
  });

  it('returns only the customer context fields used by Reviews', async () => {
    const { client, calls } = createQueryClient({
      singleResults: {
        roles: { data: { id: 'customer-role' }, error: null },
        user_roles: { data: { profile_id: customerId }, error: null },
        profiles: {
          data: {
            id: customerId,
            full_name: 'Customer One',
            created_at: '2026-11-27T00:00:00.000Z',
          },
          error: null,
        },
      },
      queryResults: {
        orders: [
          { data: null, error: null, count: 8 },
          { data: null, error: null, count: 5 },
        ],
      },
    });
    const reportsService = createReviewsService(client);

    await expect(
      reportsService.getAdminCustomerReviewContext(customerId),
    ).resolves.toEqual({
      id: customerId,
      fullName: 'Customer One',
      createdAt: '2026-11-27T00:00:00.000Z',
      orderSummary: { totalOrders: 8, completedOrders: 5 },
    });
    expect(calls.find((call) => call.table === 'profiles')?.selects[0]?.columns)
      .toBe('id, full_name, created_at');
    expect(calls.filter((call) => call.table === 'orders')).toHaveLength(2);
  });

  it('returns only the order context fields used by Reviews', async () => {
    const { client, calls } = createQueryClient({
      singleResults: {
        orders: {
          data: {
            id: orderId,
            order_number: 'AH-123',
            status: 'completed',
            created_at: '2026-11-27T00:00:00.000Z',
          },
          error: null,
        },
      },
      queryResults: {
        order_items: [{ data: null, error: null, count: 3 }],
      },
    });
    const reportsService = createReviewsService(client);

    await expect(
      reportsService.getAdminOrderReviewContext(orderId),
    ).resolves.toEqual({
      orderNumber: 'AH-123',
      status: 'completed',
      createdAt: '2026-11-27T00:00:00.000Z',
      itemCount: 3,
    });
    expect(calls.find((call) => call.table === 'orders')?.selects[0]?.columns)
      .toBe('id, order_number, status, created_at');
    expect(calls.find((call) => call.table === 'order_items')?.selects[0])
      .toMatchObject({
        columns: 'id',
        options: { count: 'exact', head: true },
      });
  });
});
