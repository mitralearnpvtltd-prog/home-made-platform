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
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type { AuthedRequest } from './auth.guard';

const ADMIN_CONSOLE_ROLE_CODES = ['admin', 'cook', 'delivery_partner'];

function shortId(id: string): string {
  return id.length <= 8 ? id : `${id.slice(0, 8)}…`;
}

/**
 * Requires AuthGuard first. Allows only roles assigned Admin-console permissions.
 * Route-level authorization remains enforced by AdminPermissionGuard.
 */
@Injectable()
export class AdminGuard implements CanActivate {
  private readonly logger = new Logger(AdminGuard.name);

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

    if (!this.adminClient) {
      this.logger.warn(
        `Admin role check unavailable (no service-role client) userId=${shortId(userId)}`,
      );
      throw new ForbiddenException('Admin access is unavailable.');
    }

    const { data: roleRows, error: roleError } = await this.adminClient
      .from('roles')
      .select('id, code')
      .in('code', ADMIN_CONSOLE_ROLE_CODES);

    if (roleError) {
      this.logger.error(
        `Admin role catalogue lookup failed userId=${shortId(userId)} code=${roleError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify administrator access. Role catalogue is not readable by the API.',
      );
    }

    const roles = Array.isArray(roleRows)
      ? roleRows.filter(
          (role): role is { id: string; code: string } =>
            typeof role?.id === 'string' &&
            typeof role?.code === 'string' &&
            ADMIN_CONSOLE_ROLE_CODES.includes(role.code),
        )
      : [];
    if (roles.length === 0) {
      this.logger.warn('Admin-console roles are missing from the role catalogue.');
      throw new ForbiddenException('Admin-console access required.');
    }

    const { data: assignments, error: assignError } = await this.adminClient
      .from('user_roles')
      .select('role_id')
      .eq('profile_id', userId)
      .in(
        'role_id',
        roles.map((role) => role.id),
      );

    if (assignError) {
      this.logger.error(
        `Admin user_roles lookup failed userId=${shortId(userId)} code=${assignError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify administrator access. Role assignments are not readable by the API.',
      );
    }

    const assignedRoleIds = new Set<string>();
    if (Array.isArray(assignments)) {
      for (const assignment of assignments) {
        const row: unknown = assignment;
        if (
          typeof row === 'object' &&
          row !== null &&
          'role_id' in row &&
          typeof row.role_id === 'string'
        ) {
          assignedRoleIds.add(row.role_id);
        }
      }
    }
    const userRoles = roles.filter((role) => assignedRoleIds.has(role.id));

    if (userRoles.length === 0) {
      this.logger.warn(
        `Admin-console role check denied (no eligible assignment) userId=${shortId(userId)}`,
      );
      throw new ForbiddenException('Admin-console access required.');
    }

    request.adminRoleAssignments = userRoles;
    this.logger.log(`Admin-console role check passed userId=${shortId(userId)}`);
    return true;
  }
}
