import { AuthGuard } from '../auth/auth.guard';
import { DeliveryTrackingController } from './delivery-tracking.controller';

describe('DeliveryTrackingController', () => {
  it('protects all routes with AuthGuard', () => {
    const guards = Reflect.getMetadata(
      '__guards__',
      DeliveryTrackingController,
    ) as unknown[];
    expect(guards).toContain(AuthGuard);
  });
});
