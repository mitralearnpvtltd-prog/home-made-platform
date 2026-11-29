import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { ADMIN_ROUTE_PERMISSIONS } from '../admin/admin-permissions.routes';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type { AuthedRequest } from './auth.guard';

@Injectable()
export class AdminPermissionGuard implements CanActivate {
  private readonly logger = new Logger(AdminPermissionGuard.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const userId = request.authUser?.id;
    if (!userId) {
      throw new UnauthorizedException('Missing authenticated user.');
    }

    const controllerName = context.getClass().name;
    const handlerName = context.getHandler().name;
    const isPendingKitchenVerificationList =
      controllerName === 'AdminController' &&
      handlerName === 'listKitchens' &&
      (request.query?.verified === 'false' ||
        request.query?.verified === '0');
    const permissionCode =
      isPendingKitchenVerificationList
        ? 'home_chef_management.verification'
        : ADMIN_ROUTE_PERMISSIONS[`${controllerName}.${handlerName}`];
    const isSessionBootstrap =
      controllerName === 'AdminController' && handlerName === 'session';
    if (!permissionCode && !isSessionBootstrap) {
      this.logger.warn(
        `Admin route denied because no permission is mapped: ${controllerName}.${handlerName}`,
      );
      throw new ForbiddenException('Admin permission is not configured.');
    }

    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Unable to verify administrator permissions.',
      );
    }

    const roleIds = request.adminRoleAssignments?.map((role) => role.id);
    if (!roleIds?.length) {
      this.logger.warn(`Admin permission check has no verified roles userId=${userId.slice(0, 8)}`);
      throw new ForbiddenException('Admin-console access required.');
    }

    const { data: grants, error: permissionError } = await this.adminClient
      .from('admin_role_permissions')
      .select('permission_code')
      .in('role_id', roleIds);

    if (permissionError) {
      this.logger.error(
        `Admin permission lookup failed code=${permissionError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify administrator permissions.',
      );
    }

    const permissionCodes = Array.from(
      new Set(
        Array.isArray(grants)
          ? grants
              .map((grant) => grant?.permission_code)
              .filter(
                (code): code is string =>
                  typeof code === 'string' && code.length > 0,
              )
          : [],
      ),
    );
    request.adminPermissionCodes = permissionCodes;

    if (isSessionBootstrap && permissionCodes.length > 0) {
      return true;
    }
    if (!permissionCode || !permissionCodes.includes(permissionCode)) {
      this.logger.warn(
        `Admin permission denied userId=${userId.slice(0, 8)} permission=${permissionCode ?? 'session-bootstrap'}`,
      );
      throw new ForbiddenException('Required admin permission is missing.');
    }

    return true;
  }
}
