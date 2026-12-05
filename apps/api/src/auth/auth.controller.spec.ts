import { AuthController } from './auth.controller';

describe('AuthController customer login responses', () => {
  const profile = {
    id: 'customer-id',
    fullName: 'Customer',
    phone: '+919876543210',
    email: 'customer@example.test',
    avatarUrl: null,
  };
  const session = {
    accessToken: 'access-value',
    refreshToken: 'refresh-value',
    expiresIn: 3600,
    expiresAt: null,
    tokenType: 'bearer',
  };

  function createController() {
    const authService = {
      login: jest.fn().mockResolvedValue({ profile, session }),
      register: jest.fn().mockResolvedValue({ profile, session }),
    };
    const controller = new AuthController(
      authService as never,
      {} as never,
      {} as never,
    );
    return { controller, authService };
  }

  it('returns the customer profile and session from OTP login', async () => {
    const { controller, authService } = createController();

    await expect(
      controller.login({ phone: '9876543210', otp: '1111' }),
    ).resolves.toEqual({ profile, session });
    expect(authService.login).toHaveBeenCalledWith({
      phone: '9876543210',
      otp: '1111',
    });
  });

  it('returns the customer profile and session from registration', async () => {
    const { controller, authService } = createController();
    const body = {} as never;

    await expect(controller.register(body)).resolves.toEqual({ profile, session });
    expect(authService.register).toHaveBeenCalledWith(body);
  });
});
