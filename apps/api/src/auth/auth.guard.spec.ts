import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthGuard } from './auth.guard';

function context(authorization?: string) {
  const headers: Record<string, string> = {};
  if (authorization) headers.authorization = authorization;
  const request = { headers };
  const executionContext = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { executionContext, request };
}

describe('AuthGuard', () => {
  it('authenticates a valid bearer token', async () => {
    const auth = {
      requireUserFromToken: jest.fn().mockResolvedValue({
        id: 'customer-a',
        email: 'customer@example.com',
      }),
    };
    const guard = new AuthGuard(auth as unknown as AuthService);
    const { executionContext, request } = context('Bearer access-token');

    await expect(guard.canActivate(executionContext)).resolves.toBe(true);
    expect(auth.requireUserFromToken).toHaveBeenCalledWith('access-token');
    expect(request).toHaveProperty('authUser', {
      id: 'customer-a',
      email: 'customer@example.com',
      accessToken: 'access-token',
    });
  });

  it('rejects requests without a bearer token', async () => {
    const auth = { requireUserFromToken: jest.fn() };
    const guard = new AuthGuard(auth as unknown as AuthService);
    const { executionContext } = context();

    await expect(guard.canActivate(executionContext)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(auth.requireUserFromToken).not.toHaveBeenCalled();
  });
});
