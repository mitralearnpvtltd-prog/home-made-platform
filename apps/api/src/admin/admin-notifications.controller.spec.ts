import { GUARDS_METADATA, INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { AdminAuditInterceptor } from '../audit/admin-audit.interceptor';
import { AdminGuard } from '../auth/admin.guard';
import { AdminOnlyGuard } from '../auth/admin-only.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard } from '../auth/auth.guard';
import { ADMIN_ROUTE_PERMISSIONS } from './admin-permissions.routes';
import { AdminNotificationsController } from './admin-notifications.controller';
import { AdminNotificationsService } from './admin-notifications.service';

describe('AdminNotificationsController', () => {
  it('requires authentication, an Admin-console role, and notifications.manage', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminNotificationsController,
    ) as unknown[];
    expect(guards).toEqual([
      AuthGuard,
      AdminGuard,
      AdminOnlyGuard,
      AdminPermissionGuard,
    ]);
    expect(ADMIN_ROUTE_PERMISSIONS).toMatchObject({
      'AdminNotificationsController.list': 'notifications.manage',
      'AdminNotificationsController.kpis': 'notifications.manage',
      'AdminNotificationsController.get': 'notifications.manage',
      'AdminNotificationsController.markRead': 'notifications.manage',
      'AdminNotificationsController.archive': 'notifications.manage',
    });
  });

  it('audits mark-read and archive mutations', () => {
    const interceptors = Reflect.getMetadata(
      INTERCEPTORS_METADATA,
      AdminNotificationsController,
    ) as unknown[];
    expect(interceptors).toContain(AdminAuditInterceptor);
  });

  it('derives archive actor identity from the authenticated request', async () => {
    const service = {
      archive: jest.fn().mockResolvedValue({ id: 'notification-id' }),
    };
    const controller = new AdminNotificationsController(
      service as unknown as AdminNotificationsService,
    );
    const request = {
      authUser: { id: 'authenticated-admin-id' },
    } as never;

    await controller.archive(
      '00000000-0000-4000-8000-000000000001',
      request,
    );
    expect(service.archive).toHaveBeenCalledWith(
      '00000000-0000-4000-8000-000000000001',
      'authenticated-admin-id',
    );
  });
});
