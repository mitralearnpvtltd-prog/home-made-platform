import {
  Body,
  Controller,
  Get,
  Patch,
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
import {
  UpdateAdminAccountNameDto,
  UpdateAdminBusinessSettingsDto,
  UpdateAdminDeliveryPreferencesDto,
  UpdateAdminNotificationPreferencesDto,
} from './dto/admin-settings.dto';
import { AdminSettingsService } from './admin-settings.service';

@Controller('admin/settings')
@UseGuards(AuthGuard, AdminGuard, AdminOnlyGuard, AdminPermissionGuard)
@UseInterceptors(AdminAuditInterceptor)
export class AdminSettingsController {
  constructor(private readonly settings: AdminSettingsService) {}

  @Get('general')
  getGeneral() {
    return this.settings.getGeneralSettings();
  }

  @Patch('general')
  @AdminAuditAction({
    actionCode: 'admin_settings.general_updated',
    reportOutcomeStatus: true,
    category: 'other',
    moduleCode: 'settings_security',
    summary: 'Updated general Admin Settings',
    targetType: 'admin_business_settings',
  })
  updateGeneral(
    @Req() request: AuthedRequest,
    @Body() body: UpdateAdminBusinessSettingsDto,
  ) {
    return this.settings.updateGeneralSettings(
      request.authUser!.id,
      body,
    );
  }

  @Get('account')
  getAccount(@Req() request: AuthedRequest) {
    return this.settings.getAccountSettings(request.authUser!.id);
  }

  @Patch('account')
  @AdminAuditAction({
    actionCode: 'admin_settings.account_name_updated',
    reportOutcomeStatus: true,
    category: 'other',
    moduleCode: 'settings_security',
    summary: 'Updated own Admin account name',
    targetType: 'admin_account',
  })
  updateAccountName(
    @Req() request: AuthedRequest,
    @Body() body: UpdateAdminAccountNameDto,
  ) {
    return this.settings.updateAccountName(
      request.authUser!.id,
      body,
    );
  }

  @Get('notification-preferences')
  getNotificationPreferences(@Req() request: AuthedRequest) {
    return this.settings.getNotificationPreferences(request.authUser!.id);
  }

  @Patch('notification-preferences')
  @AdminAuditAction({
    actionCode: 'admin_settings.notification_preferences_updated',
    reportOutcomeStatus: true,
    category: 'other',
    moduleCode: 'settings_security',
    summary: 'Updated own Admin notification preferences',
    targetType: 'admin_notification_preferences',
  })
  updateNotificationPreferences(
    @Req() request: AuthedRequest,
    @Body() body: UpdateAdminNotificationPreferencesDto,
  ) {
    return this.settings.updateNotificationPreferences(
      request.authUser!.id,
      body,
    );
  }

  @Get('delivery-preferences')
  getDeliveryPreferences(@Req() request: AuthedRequest) {
    return this.settings.getDeliveryPreferences(request.authUser!.id);
  }

  @Patch('delivery-preferences')
  @AdminAuditAction({
    actionCode: 'admin_settings.delivery_preferences_updated',
    reportOutcomeStatus: true,
    category: 'other',
    moduleCode: 'settings_security',
    summary: 'Updated own Admin delivery preferences',
    targetType: 'admin_delivery_preferences',
  })
  updateDeliveryPreferences(
    @Req() request: AuthedRequest,
    @Body() body: UpdateAdminDeliveryPreferencesDto,
  ) {
    return this.settings.updateDeliveryPreferences(
      request.authUser!.id,
      body,
    );
  }
}
