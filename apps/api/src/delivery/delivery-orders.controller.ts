import { Controller, Get, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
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

  @Post(':orderId/collect-cod')
  collectCod(
    @Req() request: AuthedRequest,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.tracking.confirmCodCollection(request.authUser!.id, orderId);
  }
}
