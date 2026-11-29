import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AdminAuditAction } from '../audit/admin-audit-action.decorator';
import { AdminAuditInterceptor } from '../audit/admin-audit.interceptor';
import { AdminGuard } from '../auth/admin.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import {
  AssignAdminUserRoleDto,
  CreateAdminUserDto,
  ListAdminUsersQueryDto,
  SaveAdminRolePermissionsDto,
} from './dto/admin-users.dto';
import { AdminUsersService } from './admin-users.service';

type AdminAuditRequest = AuthedRequest & {
  auditStartedEventId?: string;
  auditOutcomeRecorded?: boolean;
};

@Controller('admin')
@UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
@UseInterceptors(AdminAuditInterceptor)
export class AdminUsersController {
  constructor(private readonly adminUsersService: AdminUsersService) {}

  @Get('users')
  listUsers(@Query() query: ListAdminUsersQueryDto) {
    return this.adminUsersService.listUsers(query);
  }

  @Post('users')
  @AdminAuditAction({
    actionCode: 'user.created',
    category: 'user_management',
    moduleCode: 'user_management',
    summary: 'Admin-managed user created',
    targetType: 'profile',
    targetResultKey: 'id',
  })
  createUser(
    @Req() request: AdminAuditRequest,
    @Body() body: CreateAdminUserDto,
  ) {
    return this.adminUsersService.createUser(request.authUser!.id, body);
  }

  @Post('users/:profileId/role')
  @AdminAuditAction({
    actionCode: 'user.role_assigned',
    category: 'user_management',
    moduleCode: 'user_management',
    summary: 'Role assignment requested',
    targetType: 'profile',
    targetParam: 'profileId',
    successOutcomeMayBeMirrored: true,
  })
  async assignRole(
    @Req() request: AdminAuditRequest,
    @Param('profileId', new ParseUUIDPipe({ version: '4' })) profileId: string,
    @Body() body: AssignAdminUserRoleDto,
  ) {
    const result = await this.adminUsersService.assignRole(
      request.authUser!.id,
      profileId,
      body.roleCode,
      request.auditStartedEventId!,
    );
    request.auditOutcomeRecorded = result.auditOutcomeRecorded === true;
    return { assigned: result.assigned, roleCode: result.roleCode };
  }

  @Get('roles/permissions')
  listRolePermissions() {
    return this.adminUsersService.listRolePermissions();
  }

  @Put('roles/:roleCode/permissions')
  @AdminAuditAction({
    actionCode: 'role.permissions_updated',
    category: 'user_management',
    moduleCode: 'user_management',
    summary: 'Role permissions updated',
    targetType: 'role',
    targetParam: 'roleCode',
    successOutcomeMayBeMirrored: true,
  })
  async saveRolePermissions(
    @Req() request: AdminAuditRequest,
    @Param('roleCode') roleCode: string,
    @Body() body: SaveAdminRolePermissionsDto,
  ) {
    const result = await this.adminUsersService.saveRolePermissions(
      request.authUser!.id,
      roleCode,
      body.permissionCodes,
      request.auditStartedEventId!,
    );
    request.auditOutcomeRecorded = result.auditOutcomeRecorded;
    return {
      roleCode: result.roleCode,
      changedPermissions: result.changedPermissions,
    };
  }

  @Get('roles/:roleCode/permissions/history')
  listPermissionHistory(@Param('roleCode') roleCode: string) {
    return this.adminUsersService.listPermissionHistory(roleCode);
  }
}
