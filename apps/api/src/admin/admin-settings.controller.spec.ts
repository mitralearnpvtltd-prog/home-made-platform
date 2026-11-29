import 'reflect-metadata';
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
} from '@nestjs/common/constants';
import { AdminAuditInterceptor } from '../audit/admin-audit.interceptor';
import { ADMIN_AUDIT_ACTION } from '../audit/admin-audit-action.decorator';
import { AdminGuard } from '../auth/admin.guard';
import { AdminOnlyGuard } from '../auth/admin-only.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard } from '../auth/auth.guard';
import { ADMIN_ROUTE_PERMISSIONS } from './admin-permissions.routes';
import { AdminSettingsController } from './admin-settings.controller';
import { AdminSettingsService } from './admin-settings.service';

const ADMIN_ID = '22222222-2222-4222-8222-222222222222';

describe('AdminSettingsController', () => {
  const service = {
    getGeneralSettings: jest.fn(),
    updateGeneralSettings: jest.fn(),
    getAccountSettings: jest.fn(),
    updateAccountName: jest.fn(),
    getNotificationPreferences: jest.fn(),
    updateNotificationPreferences: jest.fn(),
    getDeliveryPreferences: jest.fn(),
    updateDeliveryPreferences: jest.fn(),
  };
  const controller = new AdminSettingsController(
    service as unknown as AdminSettingsService,
  );
  const request = { authUser: { id: ADMIN_ID } } as never;

  beforeEach(() => jest.clearAllMocks());

  it('requires authentication, Admin role, Admin-only role assignment and permission checks', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, AdminSettingsController)).toEqual([
      AuthGuard,
      AdminGuard,
      AdminOnlyGuard,
      AdminPermissionGuard,
    ]);

    for (const handler of [
      'getGeneral',
      'updateGeneral',
      'getAccount',
      'updateAccountName',
      'getNotificationPreferences',
      'updateNotificationPreferences',
      'getDeliveryPreferences',
      'updateDeliveryPreferences',
    ]) {
      expect(ADMIN_ROUTE_PERMISSIONS[`AdminSettingsController.${handler}`]).toBe(
        'settings_security.settings',
      );
    }
  });

  it('audits all settings mutations', () => {
    expect(
      Reflect.getMetadata(INTERCEPTORS_METADATA, AdminSettingsController),
    ).toContain(AdminAuditInterceptor);

    for (const handler of [
      'updateGeneral',
      'updateAccountName',
      'updateNotificationPreferences',
      'updateDeliveryPreferences',
    ]) {
      const action = Reflect.getMetadata(
        ADMIN_AUDIT_ACTION,
        AdminSettingsController.prototype[handler as keyof AdminSettingsController],
      );
      expect(action.actionCode).toMatch(/^admin_settings\./);
      expect(action.moduleCode).toBe('settings_security');
    }
  });

  it('scopes account and preference operations to the authenticated Admin', async () => {
    await controller.getAccount(request);
    await controller.updateAccountName(
      request,
      { fullName: 'Admin Name' } as never,
    );
    await controller.getNotificationPreferences(request);
    await controller.updateNotificationPreferences(
      request,
      { promotions: true } as never,
    );
    await controller.getDeliveryPreferences(request);
    await controller.updateDeliveryPreferences(
      request,
      { inAppNotifications: true } as never,
    );

    expect(service.getAccountSettings).toHaveBeenCalledWith(ADMIN_ID);
    expect(service.updateAccountName).toHaveBeenCalledWith(
      ADMIN_ID,
      { fullName: 'Admin Name' },
    );
    expect(service.getNotificationPreferences).toHaveBeenCalledWith(ADMIN_ID);
    expect(service.updateNotificationPreferences).toHaveBeenCalledWith(
      ADMIN_ID,
      { promotions: true },
    );
    expect(service.getDeliveryPreferences).toHaveBeenCalledWith(ADMIN_ID);
    expect(service.updateDeliveryPreferences).toHaveBeenCalledWith(
      ADMIN_ID,
      { inAppNotifications: true },
    );
  });
});
