import {
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  SUPABASE_ADMIN_CLIENT,
  SUPABASE_CLIENT,
} from '../supabase/supabase.constants';
import {
  ORDER_DELIVERY_LOCATION_MAX_AGE_MS,
  OrdersService,
} from './orders.service';

type TableResult = { data: unknown; error: unknown };

/**
 * Chains common PostgREST builder methods; terminal maybeSingle resolves.
 * Per-table results are queued in call order for that table.
 */
function mockAdminFrom(tableResults: Record<string, TableResult[]>) {
  const cursors: Record<string, number> = {};
  const from = jest.fn((table: string) => {
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    for (const method of [
      'select',
      'eq',
      'in',
      'order',
      'limit',
      'maybeSingle',
    ]) {
      builder[method] = jest.fn(chain);
    }
    builder.maybeSingle = jest.fn(async () => {
      const list = tableResults[table] ?? [];
      const idx = cursors[table] ?? 0;
      cursors[table] = idx + 1;
      return list[idx] ?? { data: null, error: null };
    });
    return builder;
  });
  return { from, rpc: jest.fn() };
}

const ORDER_ID = '11111111-1111-1111-1111-111111111111';
const USER_ID = '22222222-2222-2222-2222-222222222222';
const OTHER_USER = '33333333-3333-3333-3333-333333333333';
const SESSION_ID = '44444444-4444-4444-4444-444444444444';
const ASSIGN_ID = '55555555-5555-5555-5555-555555555555';

describe('OrdersService.getDeliveryLocation (mocked Supabase)', () => {
  const nowMs = Date.parse('2026-11-22T12:00:00.000Z');
  const freshRecordedAt = new Date(nowMs - 15_000).toISOString();
  const staleRecordedAt = new Date(
    nowMs - ORDER_DELIVERY_LOCATION_MAX_AGE_MS - 1,
  ).toISOString();

  async function buildService(from: jest.Mock) {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: SUPABASE_CLIENT, useValue: {} },
        { provide: SUPABASE_ADMIN_CLIENT, useValue: { from, rpc: jest.fn() } },
      ],
    }).compile();
    return module.get(OrdersService);
  }

  it('returns coordinates for order owner with active session and fresh location', async () => {
    const { from } = mockAdminFrom({
      orders: [
        {
          data: { id: ORDER_ID, user_id: USER_ID, status: 'preparing' },
          error: null,
        },
      ],
      order_delivery_assignments: [
        { data: { id: ASSIGN_ID, status: 'active' }, error: null },
      ],
      delivery_tracking_sessions: [
        {
          data: {
            id: SESSION_ID,
            status: 'active',
            assignment_id: ASSIGN_ID,
          },
          error: null,
        },
      ],
      delivery_location_latest: [
        {
          data: {
            tracking_session_id: SESSION_ID,
            latitude: 12.900197,
            longitude: 77.636678,
            recorded_at: freshRecordedAt,
            heading_degrees: 90,
          },
          error: null,
        },
      ],
    });
    const service = await buildService(from);

    await expect(
      service.getDeliveryLocation(USER_ID, ORDER_ID, nowMs),
    ).resolves.toEqual({
      active: true,
      latitude: 12.900197,
      longitude: 77.636678,
      recordedAt: freshRecordedAt,
      headingDegrees: 90,
      partner: null,
    });
  });

  it('returns active false when there is no active assignment/session', async () => {
    const { from } = mockAdminFrom({
      orders: [
        {
          data: { id: ORDER_ID, user_id: USER_ID, status: 'confirmed' },
          error: null,
        },
      ],
      order_delivery_assignments: [{ data: null, error: null }],
    });
    const service = await buildService(from);

    await expect(
      service.getDeliveryLocation(USER_ID, ORDER_ID, nowMs),
    ).resolves.toEqual({ active: false, partner: null });
  });

  it('returns active false when the tracking session is closed (not active)', async () => {
    const { from } = mockAdminFrom({
      orders: [
        {
          data: { id: ORDER_ID, user_id: USER_ID, status: 'ready_for_pickup' },
          error: null,
        },
      ],
      order_delivery_assignments: [
        { data: { id: ASSIGN_ID, status: 'active' }, error: null },
      ],
      // Query filters status=active, so closed sessions yield null.
      delivery_tracking_sessions: [{ data: null, error: null }],
    });
    const service = await buildService(from);

    await expect(
      service.getDeliveryLocation(USER_ID, ORDER_ID, nowMs),
    ).resolves.toEqual({ active: false, partner: null });
  });

  it('returns active false for a stale location', async () => {
    const { from } = mockAdminFrom({
      orders: [
        {
          data: { id: ORDER_ID, user_id: USER_ID, status: 'preparing' },
          error: null,
        },
      ],
      order_delivery_assignments: [
        { data: { id: ASSIGN_ID, status: 'active' }, error: null },
      ],
      delivery_tracking_sessions: [
        {
          data: {
            id: SESSION_ID,
            status: 'active',
            assignment_id: ASSIGN_ID,
          },
          error: null,
        },
      ],
      delivery_location_latest: [
        {
          data: {
            tracking_session_id: SESSION_ID,
            latitude: 12.9,
            longitude: 77.63,
            recorded_at: staleRecordedAt,
            heading_degrees: null,
          },
          error: null,
        },
      ],
    });
    const service = await buildService(from);

    await expect(
      service.getDeliveryLocation(USER_ID, ORDER_ID, nowMs),
    ).resolves.toEqual({ active: false, partner: null });
  });

  it('returns active false for completed orders', async () => {
    const { from } = mockAdminFrom({
      orders: [
        {
          data: { id: ORDER_ID, user_id: USER_ID, status: 'completed' },
          error: null,
        },
      ],
    });
    const service = await buildService(from);

    await expect(
      service.getDeliveryLocation(USER_ID, ORDER_ID, nowMs),
    ).resolves.toEqual({ active: false, partner: null });
    expect(from).toHaveBeenCalledWith('orders');
    expect(from).not.toHaveBeenCalledWith('order_delivery_assignments');
  });

  it('returns active false for cancelled orders', async () => {
    const { from } = mockAdminFrom({
      orders: [
        {
          data: { id: ORDER_ID, user_id: USER_ID, status: 'cancelled' },
          error: null,
        },
      ],
    });
    const service = await buildService(from);

    await expect(
      service.getDeliveryLocation(USER_ID, ORDER_ID, nowMs),
    ).resolves.toEqual({ active: false, partner: null });
  });

  it('denies a different customer (Forbidden)', async () => {
    const { from } = mockAdminFrom({
      orders: [
        {
          data: { id: ORDER_ID, user_id: USER_ID, status: 'preparing' },
          error: null,
        },
      ],
    });
    const service = await buildService(from);

    await expect(
      service.getDeliveryLocation(OTHER_USER, ORDER_ID, nowMs),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns not found for a missing order', async () => {
    const { from } = mockAdminFrom({
      orders: [{ data: null, error: null }],
    });
    const service = await buildService(from);

    await expect(
      service.getDeliveryLocation(USER_ID, ORDER_ID, nowMs),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
