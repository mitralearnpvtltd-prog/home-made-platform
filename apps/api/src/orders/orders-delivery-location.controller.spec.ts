import { AuthGuard } from '../auth/auth.guard';
import { CustomerPermissionGuard } from '../auth/customer-permission.guard';
import { OrdersController } from './orders.controller';

describe('OrdersController delivery-location route', () => {
  it('protects the delivery-location handler with authentication and permission guards', () => {
    const guards = Reflect.getMetadata(
      '__guards__',
      OrdersController.prototype.getDeliveryLocation,
    ) as unknown[];
    expect(guards).toContain(AuthGuard);
    expect(guards).toContain(CustomerPermissionGuard);
  });

  it('exposes getDeliveryLocation handler', () => {
    expect(typeof OrdersController.prototype.getDeliveryLocation).toBe(
      'function',
    );
  });
});
