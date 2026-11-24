import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import { DeliveryTrackingService } from './delivery-tracking.service';
import { UpsertDeliveryLocationDto } from './dto/upsert-delivery-location.dto';

@Controller('delivery/tracking')
@UseGuards(AuthGuard)
export class DeliveryTrackingController {
  constructor(private readonly tracking: DeliveryTrackingService) {}

  @Get('active')
  getActive(@Req() request: AuthedRequest) {
    return this.tracking.getActiveTracking(request.authUser!.id);
  }

  @Post('start')
  start(@Req() request: AuthedRequest) {
    return this.tracking.startTracking(request.authUser!.id);
  }

  @Post('stop')
  stop(@Req() request: AuthedRequest) {
    return this.tracking.stopTracking(request.authUser!.id);
  }

  @Post('location')
  upsertLocation(
    @Req() request: AuthedRequest,
    @Body() body: UpsertDeliveryLocationDto,
  ) {
    return this.tracking.upsertLocation(request.authUser!.id, body);
  }
}
