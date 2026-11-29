import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DeliveryOrdersController } from './delivery-orders.controller';
import { DeliveryCompletionController } from './delivery-completion.controller';
import { DeliveryCompletionService } from './delivery-completion.service';
import { DeliveryTrackingController } from './delivery-tracking.controller';
import { DeliveryTrackingService } from './delivery-tracking.service';

@Module({
  imports: [AuthModule],
  controllers: [
    DeliveryTrackingController,
    DeliveryOrdersController,
    DeliveryCompletionController,
  ],
  providers: [DeliveryTrackingService, DeliveryCompletionService],
  exports: [DeliveryTrackingService],
})
export class DeliveryModule {}
