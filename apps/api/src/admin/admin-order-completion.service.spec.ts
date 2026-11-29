import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AdminOrderCompletionService } from './admin-order-completion.service';

describe('AdminOrderCompletionService (mocked Supabase)', () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const adminId = '22222222-2222-4222-8222-222222222222';

  function makeService(result: {
    data?: unknown;
    error?: { code?: string; message: string } | null;
  }) {
    const rpc = jest.fn().mockResolvedValue({
      data: result.data ?? null,
      error: result.error ?? null,
    });
    return {
      service: new AdminOrderCompletionService({ rpc } as never),
      rpc,
    };
  }

  it('passes the order and authenticated Admin identity to the atomic RPC', async () => {
    const { service, rpc } = makeService({
      data: {
        order_id: orderId,
        status: 'completed',
        completed_at: '2026-11-26T12:00:00Z',
        completed_by: adminId,
        already_completed: false,
      },
    });

    await expect(service.completeOrder(orderId, adminId)).resolves.toEqual({
      orderId,
      status: 'completed',
      completedAt: '2026-11-26T12:00:00Z',
      completedBy: adminId,
      alreadyCompleted: false,
    });
    expect(rpc).toHaveBeenCalledWith('admin_complete_order', {
      p_order_id: orderId,
      p_actor_profile_id: adminId,
    });
  });

  it('returns the original completion metadata for idempotent retries', async () => {
    const { service } = makeService({
      data: {
        order_id: orderId,
        status: 'completed',
        completed_at: '2026-11-26T12:00:00Z',
        completed_by: adminId,
        already_completed: true,
      },
    });

    await expect(service.completeOrder(orderId, adminId)).resolves.toMatchObject({
      alreadyCompleted: true,
      completedAt: '2026-11-26T12:00:00Z',
      completedBy: adminId,
    });
  });

  it.each([
    ['P0002', NotFoundException],
    ['42501', ForbiddenException],
    ['23514', ConflictException],
  ])('maps database error %s', async (code, exception) => {
    const { service } = makeService({ error: { code, message: 'completion rejected' } });
    await expect(service.completeOrder(orderId, adminId)).rejects.toBeInstanceOf(
      exception,
    );
  });

  it('surfaces unexpected RPC errors as service unavailable', async () => {
    const { service } = makeService({
      error: { code: 'XX000', message: 'database failure' },
    });
    await expect(service.completeOrder(orderId, adminId)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
