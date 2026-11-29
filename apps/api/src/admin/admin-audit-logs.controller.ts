import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard } from '../auth/auth.guard';
import { AdminAuditLogsService } from './admin-audit-logs.service';
import { ListAdminAuditLogsQueryDto } from './dto/list-admin-audit-logs.query.dto';

@Controller('admin/audit-logs')
@UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
export class AdminAuditLogsController {
  constructor(private readonly auditLogsService: AdminAuditLogsService) {}

  @Get()
  list(@Query() query: ListAdminAuditLogsQueryDto) {
    return this.auditLogsService.list(query);
  }
}
