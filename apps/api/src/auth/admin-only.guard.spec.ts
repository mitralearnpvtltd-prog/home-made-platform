import {
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { AdminOnlyGuard } from './admin-only.guard';

function contextFor(request: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('AdminOnlyGuard', () => {
  const guard = new AdminOnlyGuard();

  it('allows an assigned Admin role', () => {
    expect(
      guard.canActivate(
        contextFor({
          authUser: { id: 'admin-id' },
          adminRoleAssignments: [{ id: 'role-id', code: 'admin' }],
        }),
      ),
    ).toBe(true);
  });

  it.each(['cook', 'delivery_partner', 'customer'])(
    'rejects the %s role',
    (code) => {
      expect(() =>
        guard.canActivate(
          contextFor({
            authUser: { id: 'profile-id' },
            adminRoleAssignments: [{ id: 'role-id', code }],
          }),
        ),
      ).toThrow(ForbiddenException);
    },
  );

  it('rejects missing authentication', () => {
    expect(() =>
      guard.canActivate(
        contextFor({
          authUser: undefined,
          adminRoleAssignments: [{ id: 'role-id', code: 'admin' }],
        }),
      ),
    ).toThrow(UnauthorizedException);
  });
});
