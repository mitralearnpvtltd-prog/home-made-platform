import { AuthGuard } from '../auth/auth.guard';
import { OrdersController } from './orders.controller';

describe('OrdersController delivery-location route', () => {
  it('protects the orders controller with AuthGuard', () => {
    const guards = Reflect.getMetadata('__guards__', OrdersController) as unknown[];
    expect(guards).toContain(AuthGuard);
  });

  it('exposes getDeliveryLocation handler', () => {
    expect(typeof OrdersController.prototype.getDeliveryLocation).toBe(
      'function',
    );
  });
});
