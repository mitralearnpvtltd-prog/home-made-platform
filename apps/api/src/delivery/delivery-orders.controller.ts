import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import { DeliveryTrackingService } from './delivery-tracking.service';

@Controller('delivery/orders')
@UseGuards(AuthGuard)
export class DeliveryOrdersController {
  constructor(private readonly tracking: DeliveryTrackingService) {}

  /**
   * Active assignments for the JWT-authenticated delivery partner only.
   * Returns [] when none are assigned.
   */
  @Get()
  list(@Req() request: AuthedRequest) {
    return this.tracking.listAssignedOrders(request.authUser!.id);
  }
}
