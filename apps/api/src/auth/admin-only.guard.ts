import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { AuthedRequest } from './auth.guard';

@Injectable()
export class AdminOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    if (!request.authUser?.id) {
      throw new UnauthorizedException('Missing authenticated user.');
    }
    if (
      !request.adminRoleAssignments?.some((role) => role.code === 'admin')
    ) {
      throw new ForbiddenException('Administrator role required.');
    }
    return true;
  }
}
