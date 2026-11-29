import 'reflect-metadata';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AdminOrderCompletionController } from './admin-order-completion.controller';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
import { AdminSettingsController } from './admin-settings.controller';
import { AdminUsersController } from './admin-users.controller';
import { AdminController } from './admin.controller';
import { ADMIN_ROUTE_PERMISSIONS } from './admin-permissions.routes';
import { ADMIN_LEAF_PERMISSION_CODES } from './admin-permissions.catalog';
import { AdminReviewsController } from '../reviews/admin-reviews.controller';
import { ApplicationsController } from '../applications/applications.controller';
import { AdminOnlyGuard } from '../auth/admin-only.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';

const protectedControllers = [
  AdminAuditLogsController,
  AdminSettingsController,
  AdminController,
  AdminUsersController,
  AdminOrderCompletionController,
  AdminReviewsController,
  ApplicationsController,
];

describe('Admin route permission mapping', () => {
  it('maps every AuthGuard/AdminGuard route to a known leaf permission', () => {
    const protectedRoutes: string[] = [];

    for (const controller of protectedControllers) {
      const prototype = controller.prototype;
      const classGuards =
        Reflect.getMetadata(GUARDS_METADATA, controller) ?? [];

      for (const methodName of Object.getOwnPropertyNames(prototype)) {
        if (methodName === 'constructor') continue;
        const handler = Object.getOwnPropertyDescriptor(
          prototype,
          methodName,
        )?.value;
        if (typeof handler !== 'function') continue;
        if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue;

        const methodGuards = Reflect.getMetadata(GUARDS_METADATA, handler) ?? [];
        if (
          !classGuards.includes(AdminPermissionGuard) &&
          !methodGuards.includes(AdminPermissionGuard)
        ) {
          continue;
        }

        const routeKey = `${controller.name}.${methodName}`;
        protectedRoutes.push(routeKey);
        const permissionCode = ADMIN_ROUTE_PERMISSIONS[routeKey];
        if (routeKey === 'AdminController.session') {
          expect(permissionCode).toBeUndefined();
          continue;
        }
        if (!permissionCode) {
          throw new Error(`Missing permission mapping for ${routeKey}`);
        }
        expect(ADMIN_LEAF_PERMISSION_CODES.has(permissionCode!)).toBe(true);
      }
    }

    expect(protectedRoutes.length).toBeGreaterThan(50);
  });

  it('keeps session bootstrap behind AdminPermissionGuard for grant checks', () => {
    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      AdminController,
    ) as unknown[];
    expect(guards).toContain(AdminPermissionGuard);
  });

  it('protects the audit logs endpoint with the dedicated audit permission', () => {
    expect(
      ADMIN_ROUTE_PERMISSIONS['AdminAuditLogsController.list'],
    ).toBe('settings_security.audit_logs');
  });

  it('requires an Admin role for kitchen availability changes', () => {
    const methodGuards =
      Reflect.getMetadata(
        GUARDS_METADATA,
        AdminController.prototype.setKitchenActive,
      ) ?? [];

    expect(methodGuards).toContain(AdminOnlyGuard);
  });
});
