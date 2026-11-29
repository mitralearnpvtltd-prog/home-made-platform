import {
  Controller,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AdminAuditAction } from '../audit/admin-audit-action.decorator';
import { AdminAuditInterceptor } from '../audit/admin-audit.interceptor';
import { AdminGuard } from '../auth/admin.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import { AdminOrderCompletionService } from './admin-order-completion.service';

@Controller('admin/orders')
@UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
@UseInterceptors(AdminAuditInterceptor)
export class AdminOrderCompletionController {
  constructor(private readonly completionService: AdminOrderCompletionService) {}

  @Post(':id/complete')
  @AdminAuditAction({
    actionCode: 'order.completed',
    category: 'order_activities',
    moduleCode: 'order_management',
    summary: 'Order marked completed',
    targetType: 'order',
    targetParam: 'id',
  })
  completeOrder(
    @Req() request: AuthedRequest,
    @Param('id', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.completionService.completeOrder(
      orderId,
      request.authUser!.id,
    );
  }
}
