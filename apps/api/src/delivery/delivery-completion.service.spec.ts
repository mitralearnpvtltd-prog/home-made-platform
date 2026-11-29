import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DeliveryCompletionService } from './delivery-completion.service';

describe('DeliveryCompletionService (mocked Supabase)', () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const riderId = '22222222-2222-4222-8222-222222222222';
  const assignmentId = '33333333-3333-4333-8333-333333333333';

  function makeService(result: {
    data?: unknown;
    error?: { code?: string; message: string } | null;
  }) {
    const rpc = jest.fn().mockResolvedValue({
      data: result.data ?? null,
      error: result.error ?? null,
    });
    return {
      service: new DeliveryCompletionService({ rpc } as never),
      rpc,
    };
  }

  it('uses the authenticated rider profile and lets the RPC select their active assignment', async () => {
    const { service, rpc } = makeService({
      data: {
        order_id: orderId,
        assignment_id: assignmentId,
        status: 'completed',
        completed_at: '2026-11-26T12:00:00Z',
        completed_by: riderId,
        already_completed: false,
      },
    });

    await expect(service.completeDelivery(orderId, riderId)).resolves.toEqual({
      orderId,
      assignmentId,
      status: 'completed',
      completedAt: '2026-11-26T12:00:00Z',
      completedBy: riderId,
      alreadyCompleted: false,
    });
    expect(rpc).toHaveBeenCalledWith('dt_complete_delivery_for_order', {
      p_order_id: orderId,
      p_actor_profile_id: riderId,
    });
  });

  it('returns an idempotent result on retry', async () => {
    const { service } = makeService({
      data: {
        order_id: orderId,
        assignment_id: assignmentId,
        status: 'completed',
        completed_at: '2026-11-26T12:00:00Z',
        completed_by: riderId,
        already_completed: true,
      },
    });

    await expect(service.completeDelivery(orderId, riderId)).resolves.toMatchObject({
      alreadyCompleted: true,
      assignmentId,
      completedBy: riderId,
    });
  });

  it.each([
    ['P0002', NotFoundException],
    ['42501', ForbiddenException],
    ['23514', ConflictException],
    ['40001', ConflictException],
  ])('maps database error %s', async (code, exception) => {
    const { service } = makeService({ error: { code, message: 'completion rejected' } });
    await expect(service.completeDelivery(orderId, riderId)).rejects.toBeInstanceOf(
      exception,
    );
  });

  it('surfaces unexpected RPC errors as service unavailable', async () => {
    const { service } = makeService({
      error: { code: 'XX000', message: 'database failure' },
    });
    await expect(service.completeDelivery(orderId, riderId)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
