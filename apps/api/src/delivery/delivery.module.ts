import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeliveryOrdersController } from './delivery-orders.controller';
import { DeliveryTrackingController } from './delivery-tracking.controller';
import { DeliveryTrackingService } from './delivery-tracking.service';

@Module({
  imports: [AuthModule],
  controllers: [DeliveryTrackingController, DeliveryOrdersController],
  providers: [DeliveryTrackingService],
  exports: [DeliveryTrackingService],
})
export class DeliveryModule {}
