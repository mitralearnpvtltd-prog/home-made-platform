import {
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import { DeliveryCompletionService } from './delivery-completion.service';

@Controller('delivery/orders')
@UseGuards(AuthGuard)
export class DeliveryCompletionController {
  constructor(private readonly completionService: DeliveryCompletionService) {}

  @Post(':orderId/complete')
  completeDelivery(
    @Req() request: AuthedRequest,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.completionService.completeDelivery(
      orderId,
      request.authUser!.id,
    );
  }
}
