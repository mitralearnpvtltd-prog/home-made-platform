import { AuthGuard } from '../auth/auth.guard';
import { DeliveryOrdersController } from './delivery-orders.controller';

describe('DeliveryOrdersController', () => {
  it('protects all routes with AuthGuard', () => {
    const guards = Reflect.getMetadata(
      '__guards__',
      DeliveryOrdersController,
    ) as unknown[];
    expect(guards).toContain(AuthGuard);
  });

  it('lists assigned orders for the authenticated user id only', async () => {
    const tracking = {
      listAssignedOrders: jest.fn(async () => []),
    };
    const controller = new DeliveryOrdersController(tracking as never);
    const request = { authUser: { id: 'user-from-jwt' } };

    await expect(controller.list(request as never)).resolves.toEqual([]);
    expect(tracking.listAssignedOrders).toHaveBeenCalledWith('user-from-jwt');
    expect(tracking.listAssignedOrders).not.toHaveBeenCalledWith(
      expect.objectContaining({ partnerId: expect.anything() }),
    );
  });
});
