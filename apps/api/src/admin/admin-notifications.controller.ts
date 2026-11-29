import {
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AdminAuditAction } from '../audit/admin-audit-action.decorator';
import { AdminAuditInterceptor } from '../audit/admin-audit.interceptor';
import { AdminGuard } from '../auth/admin.guard';
import { AdminOnlyGuard } from '../auth/admin-only.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import { AdminNotificationsService } from './admin-notifications.service';
import { ListAdminNotificationsQueryDto } from './dto/list-admin-notifications.query.dto';

@Controller('admin/notifications')
@UseGuards(AuthGuard, AdminGuard, AdminOnlyGuard, AdminPermissionGuard)
@UseInterceptors(AdminAuditInterceptor)
export class AdminNotificationsController {
  constructor(
    private readonly notifications: AdminNotificationsService,
  ) {}

  @Get('kpis')
  kpis() {
    return this.notifications.getKpis();
  }

  @Get()
  list(@Query() query: ListAdminNotificationsQueryDto) {
    return this.notifications.list(query);
  }

  @Get(':notificationId')
  get(
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
  ) {
    return this.notifications.get(notificationId);
  }

  @Patch(':notificationId/read')
  @AdminAuditAction({
    actionCode: 'notification.marked_read',
    category: 'other',
    moduleCode: 'notifications',
    summary: 'Marked an Admin notification as read',
    targetType: 'notification',
    targetParam: 'notificationId',
    activityKind: 'update',
  })
  markRead(
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
  ) {
    return this.notifications.markRead(notificationId);
  }

  @Delete(':notificationId')
  @AdminAuditAction({
    actionCode: 'notification.archived',
    category: 'other',
    moduleCode: 'notifications',
    summary: 'Archived an Admin notification',
    targetType: 'notification',
    targetParam: 'notificationId',
    activityKind: 'update',
  })
  archive(
    @Param('notificationId', ParseUUIDPipe) notificationId: string,
    @Req() request: AuthedRequest,
  ) {
    return this.notifications.archive(
      notificationId,
      request.authUser!.id,
    );
  }
}
