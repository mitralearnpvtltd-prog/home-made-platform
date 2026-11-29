import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DeliveryTrackingService } from './delivery-tracking.service';

function mockQuery(result: { data: unknown; error: unknown }) {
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
  builder.maybeSingle = jest.fn(async () => result);
  // List queries await the builder directly (no maybeSingle).
  builder.then = (
    onFulfilled?: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise.resolve(result).then(onFulfilled, onRejected);
  return builder;
}

describe('DeliveryTrackingService (mocked Supabase — no real database)', () => {
  const partner = {
    id: 'partner-1',
    profile_id: 'user-1',
    status: 'active',
    display_name: 'Rider',
  };
  const assignment = {
    id: 'assign-1',
    order_id: 'order-1',
    delivery_partner_id: 'partner-1',
    status: 'active',
  };
  const session = {
    id: 'session-1',
    order_id: 'order-1',
    delivery_partner_id: 'partner-1',
    assignment_id: 'assign-1',
    status: 'active',
  };

  function freshRecordedAt(): string {
    return new Date().toISOString();
  }

  it('rejects location updates for another partner session', async () => {
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        return mockQuery({
          data: { ...session, delivery_partner_id: 'other-partner' },
          error: null,
        });
      }),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);

    await expect(
      service.upsertLocation('user-1', {
        sessionId: 'session-1',
        latitude: 12.97,
        longitude: 77.59,
        recordedAt: freshRecordedAt(),
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('calls dt_upsert_delivery_location for an owned active session', async () => {
    const recordedAt = freshRecordedAt();
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        return mockQuery({ data: session, error: null });
      }),
      rpc: jest.fn(async () => ({ data: null, error: null })),
    };
    const service = new DeliveryTrackingService(admin as never);

    await expect(
      service.upsertLocation('user-1', {
        sessionId: 'session-1',
        latitude: 12.97,
        longitude: 77.59,
        recordedAt,
        accuracyMeters: 12,
      }),
    ).resolves.toEqual({ ok: true });

    expect(admin.rpc).toHaveBeenCalledWith('dt_upsert_delivery_location', {
      p_session_id: 'session-1',
      p_latitude: 12.97,
      p_longitude: 77.59,
      p_recorded_at: recordedAt,
      p_accuracy_meters: 12,
      p_heading_degrees: null,
    });
  });

  it('rejects GPS when session is not active (upload after closure)', async () => {
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        return mockQuery({
          data: { ...session, status: 'completed' },
          error: null,
        });
      }),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);

    await expect(
      service.upsertLocation('user-1', {
        sessionId: 'session-1',
        latitude: 12.97,
        longitude: 77.59,
        recordedAt: freshRecordedAt(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('refuses GPS when session is pending', async () => {
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        return mockQuery({
          data: { ...session, status: 'pending' },
          error: null,
        });
      }),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);

    await expect(
      service.upsertLocation('user-1', {
        sessionId: 'session-1',
        latitude: 12.97,
        longitude: 77.59,
        recordedAt: freshRecordedAt(),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects old recordedAt before calling the RPC', async () => {
    const admin = {
      from: jest.fn(),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    const old = new Date(Date.now() - 3 * 60 * 1000).toISOString();

    await expect(
      service.upsertLocation('user-1', {
        sessionId: 'session-1',
        latitude: 12.97,
        longitude: 77.59,
        recordedAt: old,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(admin.from).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('rejects future recordedAt before calling the RPC', async () => {
    const admin = {
      from: jest.fn(),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    const future = new Date(Date.now() + 60_000).toISOString();

    await expect(
      service.upsertLocation('user-1', {
        sessionId: 'session-1',
        latitude: 12.97,
        longitude: 77.59,
        recordedAt: future,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('rejects negative accuracy before calling the RPC', async () => {
    const admin = {
      from: jest.fn(),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);

    await expect(
      service.upsertLocation('user-1', {
        sessionId: 'session-1',
        latitude: 12.97,
        longitude: 77.59,
        recordedAt: freshRecordedAt(),
        accuracyMeters: -5,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('rejects accuracy above 5,000 meters before calling the RPC', async () => {
    const admin = {
      from: jest.fn(),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);

    await expect(
      service.upsertLocation('user-1', {
        sessionId: 'session-1',
        latitude: 12.97,
        longitude: 77.59,
        recordedAt: freshRecordedAt(),
        accuracyMeters: 5001,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it('starts tracking via open + activate RPCs when no session exists', async () => {
    let sessionLookup = 0;
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        if (table === 'order_delivery_assignments') {
          return mockQuery({ data: assignment, error: null });
        }
        sessionLookup += 1;
        return mockQuery({
          data: sessionLookup === 1 ? null : { ...session, status: 'pending' },
          error: null,
        });
      }),
      rpc: jest.fn(async (name: string) => {
        if (name === 'dt_open_tracking_session') {
          return { data: 'session-1', error: null };
        }
        return { data: null, error: null };
      }),
    };
    const service = new DeliveryTrackingService(admin as never);
    const result = await service.startTracking('user-1');
    expect(result.trackingEligible).toBe(true);
    expect(result.sessionId).toBe('session-1');
    expect(admin.rpc).toHaveBeenCalledWith('dt_open_tracking_session', {
      p_assignment_id: 'assign-1',
    });
    expect(admin.rpc).toHaveBeenCalledWith('dt_activate_tracking_session', {
      p_session_id: 'session-1',
    });
  });

  it('reuses an existing eligible open session without opening another', async () => {
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        if (table === 'order_delivery_assignments') {
          return mockQuery({ data: assignment, error: null });
        }
        return mockQuery({ data: session, error: null });
      }),
      rpc: jest.fn(async () => ({ data: null, error: null })),
    };
    const service = new DeliveryTrackingService(admin as never);
    const result = await service.startTracking('user-1');
    expect(result.sessionId).toBe('session-1');
    expect(result.trackingEligible).toBe(true);
    expect(admin.rpc).not.toHaveBeenCalledWith(
      'dt_open_tracking_session',
      expect.anything(),
    );
    expect(admin.rpc).not.toHaveBeenCalledWith(
      'dt_activate_tracking_session',
      expect.anything(),
    );
  });

  it('handles two simultaneous start requests via unique-conflict reuse', async () => {
    let sessionLookup = 0;
    const pendingSession = { ...session, status: 'pending' };
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        if (table === 'order_delivery_assignments') {
          return mockQuery({ data: assignment, error: null });
        }
        sessionLookup += 1;
        // 1st: no session yet; after unique conflict: re-fetch pending.
        return mockQuery({
          data: sessionLookup === 1 ? null : pendingSession,
          error: null,
        });
      }),
      rpc: jest.fn(async (name: string) => {
        if (name === 'dt_open_tracking_session') {
          return {
            data: null,
            error: {
              code: '23505',
              message:
                'duplicate key value violates unique constraint "delivery_tracking_sessions_one_open_per_order_uidx"',
            },
          };
        }
        if (name === 'dt_activate_tracking_session') {
          return { data: null, error: null };
        }
        return { data: null, error: null };
      }),
    };
    const service = new DeliveryTrackingService(admin as never);
    const result = await service.startTracking('user-1');
    expect(result.sessionId).toBe('session-1');
    expect(result.trackingEligible).toBe(true);
    expect(admin.rpc).toHaveBeenCalledWith('dt_open_tracking_session', {
      p_assignment_id: 'assign-1',
    });
    expect(admin.rpc).toHaveBeenCalledWith('dt_activate_tracking_session', {
      p_session_id: 'session-1',
    });
  });

  it('reuses session when concurrent activate already succeeded', async () => {
    const pendingSession = { ...session, status: 'pending' };
    let sessionLookup = 0;
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        if (table === 'order_delivery_assignments') {
          return mockQuery({ data: assignment, error: null });
        }
        sessionLookup += 1;
        // First lookup returns pending; after failed activate, returns active.
        return mockQuery({
          data: sessionLookup === 1 ? pendingSession : session,
          error: null,
        });
      }),
      rpc: jest.fn(async (name: string) => {
        if (name === 'dt_activate_tracking_session') {
          return {
            data: null,
            error: {
              message: 'session session-1 must be pending to activate (found active)',
            },
          };
        }
        return { data: null, error: null };
      }),
    };
    const service = new DeliveryTrackingService(admin as never);
    const result = await service.startTracking('user-1');
    expect(result.sessionId).toBe('session-1');
    expect(result.trackingEligible).toBe(true);
  });

  it('returns not found when partner has no active assignment on start', async () => {
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        return mockQuery({ data: null, error: null });
      }),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    await expect(service.startTracking('user-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('lists assigned orders for the authenticated partner only', async () => {
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        return mockQuery({
          data: [
            {
              id: 'assign-1',
              status: 'active',
              assigned_at: '2026-11-22T10:00:00.000Z',
              order_id: 'order-1',
              orders: {
                id: 'order-1',
                order_number: 'AHA-20261122-000001',
                status: 'ready_for_pickup',
                payment_status: 'pending',
                payment_method: null,
                payment_collected_at: null,
                pickup_stop_name: 'Majestic Bus Station',
              },
            },
          ],
          error: null,
        });
      }),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    const result = await service.listAssignedOrders('user-1');

    expect(result).toEqual([
      {
        assignmentId: 'assign-1',
        assignmentStatus: 'active',
        orderId: 'order-1',
        orderNumber: 'AHA-20261122-000001',
        orderStatus: 'ready_for_pickup',
        paymentStatus: 'pending',
        paymentMethod: null,
        paymentCollectedAt: null,
        pickupStopName: 'Majestic Bus Station',
        assignedAt: '2026-11-22T10:00:00.000Z',
      },
    ]);
    expect(admin.from).toHaveBeenCalledWith('order_delivery_assignments');
  });

  it('returns an empty list when the partner has no active assignments', async () => {
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        return mockQuery({ data: [], error: null });
      }),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    await expect(service.listAssignedOrders('user-1')).resolves.toEqual([]);
  });

  it('rejects non-partners listing assigned orders', async () => {
    const admin = {
      from: jest.fn(() => mockQuery({ data: null, error: null })),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    await expect(service.listAssignedOrders('user-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rejects inactive partners listing assigned orders', async () => {
    const admin = {
      from: jest.fn(() =>
        mockQuery({
          data: { ...partner, status: 'inactive' },
          error: null,
        }),
      ),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    await expect(service.listAssignedOrders('user-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('rejects suspended partners listing assigned orders', async () => {
    const admin = {
      from: jest.fn(() =>
        mockQuery({
          data: { ...partner, status: 'suspended' },
          error: null,
        }),
      ),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    await expect(service.listAssignedOrders('user-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('does not expose customer personal fields on assigned orders', async () => {
    const admin = {
      from: jest.fn((table: string) => {
        if (table === 'delivery_partners') {
          return mockQuery({ data: partner, error: null });
        }
        return mockQuery({
          data: [
            {
              id: 'assign-1',
              status: 'active',
              assigned_at: '2026-11-22T10:00:00.000Z',
              order_id: 'order-1',
              orders: {
                id: 'order-1',
                order_number: 'AHA-1',
                status: 'confirmed',
                payment_status: 'pending',
                payment_method: 'cash_on_delivery',
                payment_collected_at: null,
                pickup_stop_name: 'KR Market',
                user_id: 'customer-secret',
                collector_phone: '9999999999',
                collector_name: 'Secret Customer',
              },
            },
          ],
          error: null,
        });
      }),
      rpc: jest.fn(),
    };
    const service = new DeliveryTrackingService(admin as never);
    const [row] = await service.listAssignedOrders('user-1');
    expect(row).toEqual({
      assignmentId: 'assign-1',
      assignmentStatus: 'active',
      orderId: 'order-1',
      orderNumber: 'AHA-1',
      orderStatus: 'confirmed',
      paymentStatus: 'pending',
      paymentMethod: 'cash_on_delivery',
      paymentCollectedAt: null,
      pickupStopName: 'KR Market',
      assignedAt: '2026-11-22T10:00:00.000Z',
    });
    expect(row).not.toHaveProperty('user_id');
    expect(row).not.toHaveProperty('collector_phone');
    expect(row).not.toHaveProperty('collector_name');
  });

  it('confirms COD collection for assigned rider through RPC', async () => {
    const admin = {
      from: jest.fn(() => mockQuery({ data: partner, error: null })),
      rpc: jest.fn().mockResolvedValue({
        data: {
          applied: true,
          order_id: 'order-1',
          payment_status: 'paid',
          already_collected: false,
          payment_collected_at: '2026-11-23T10:00:00.000Z',
          payment_collected_by: 'user-1',
          payment_collection_source: 'rider',
        },
        error: null,
      }),
    };
    const service = new DeliveryTrackingService(admin as never);
    const result = await service.confirmCodCollection('user-1', 'order-1');

    expect(admin.rpc).toHaveBeenCalledWith('order_confirm_cod_collection', {
      p_order_id: 'order-1',
      p_actor_user_id: 'user-1',
      p_source: 'rider',
    });
    expect(result).toMatchObject({
      applied: true,
      order_id: 'order-1',
      payment_status: 'paid',
      already_collected: false,
    });
  });

  it('maps cancelled/already-collected COD collection RPC errors', async () => {
    const admin = {
      from: jest.fn(() => mockQuery({ data: partner, error: null })),
      rpc: jest.fn().mockResolvedValue({
        data: null,
        error: { message: 'cancelled COD order cannot be collected' },
      }),
    };
    const service = new DeliveryTrackingService(admin as never);
    await expect(service.confirmCodCollection('user-1', 'order-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
