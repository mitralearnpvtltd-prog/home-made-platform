import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AuthGuard } from '../auth/auth.guard';
import { DeliveryCompletionController } from './delivery-completion.controller';

describe('DeliveryCompletionController', () => {
  it('requires an authenticated rider session', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      DeliveryCompletionController,
    ) as unknown[];
    expect(guards).toEqual([AuthGuard]);
  });

  it('derives the rider identity from the authenticated request', async () => {
    const completionService = {
      completeDelivery: jest.fn().mockResolvedValue({ status: 'completed' }),
    };
    const controller = new DeliveryCompletionController(
      completionService as never,
    );

    await controller.completeDelivery(
      { authUser: { id: 'rider-profile-id' } } as never,
      '11111111-1111-4111-8111-111111111111',
    );

    expect(completionService.completeDelivery).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      'rider-profile-id',
    );
  });
});
