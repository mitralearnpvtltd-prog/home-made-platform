import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminOrderCompletionController } from './admin-order-completion.controller';
import { AdminGuard } from '../auth/admin.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard } from '../auth/auth.guard';

describe('AdminOrderCompletionController', () => {
  it('protects order completion with authentication, Admin, and permission authorization', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminOrderCompletionController,
    ) as unknown[];
    expect(guards).toEqual([AuthGuard, AdminGuard, AdminPermissionGuard]);
  });

  it('derives the actor from the authenticated request', async () => {
    const completionService = {
      completeOrder: jest.fn().mockResolvedValue({ status: 'completed' }),
    };
    const controller = new AdminOrderCompletionController(
      completionService as never,
    );

    await controller.completeOrder(
      { authUser: { id: 'admin-profile-id' } } as never,
      '11111111-1111-4111-8111-111111111111',
    );

    expect(completionService.completeOrder).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      'admin-profile-id',
    );
  });
});
