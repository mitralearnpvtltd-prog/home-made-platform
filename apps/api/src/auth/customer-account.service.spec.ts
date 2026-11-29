import { CustomerAccountService } from './customer-account.service';

describe('CustomerAccountService', () => {
  it('reactivates only the authenticated profile by deleting its deactivation state', async () => {
    const deleteFilters: unknown[][] = [];
    let active = false;
    const query: {
      select: jest.Mock;
      eq: jest.Mock;
      maybeSingle: jest.Mock;
      delete: jest.Mock;
    } = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn(),
      maybeSingle: jest.fn(async () => ({
        data: active ? null : { deactivated_at: '2026-01-01T00:00:00.000Z' },
        error: null,
      })),
      delete: jest.fn(() => ({
        eq: jest.fn((...args: unknown[]) => {
          deleteFilters.push(args);
          active = true;
          return Promise.resolve({ error: null });
        }),
      })),
    };
    query.eq.mockImplementation((column: string, value: unknown) => {
      expect(column).toBe('profile_id');
      expect(value).toBe('customer-a');
      return query;
    });
    const admin = {
      from: jest.fn(() => query),
    };
    const service = new CustomerAccountService(admin as never);

    await expect(service.setStatus('customer-a', 'reactivate')).resolves.toEqual({
      status: 'active',
      deactivatedAt: null,
    });
    expect(admin.from).toHaveBeenCalledWith('customer_account_deactivations');
    expect(deleteFilters).toContainEqual(['profile_id', 'customer-a']);
  });

  it('scopes account status lookup to the verified profile identity', async () => {
    const maybeSingle = jest.fn().mockResolvedValue({
      data: { deactivated_at: '2026-01-01T00:00:00.000Z' },
      error: null,
    });
    const eq = jest.fn().mockReturnValue({ maybeSingle });
    const select = jest.fn().mockReturnValue({ eq });
    const service = new CustomerAccountService({
      from: jest.fn(() => ({ select })),
    } as never);

    await expect(service.getStatus('customer-a')).resolves.toEqual({
      status: 'deactivated',
      deactivatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(eq).toHaveBeenCalledWith('profile_id', 'customer-a');
  });

  it('creates a deactivation state only for the authenticated profile', async () => {
    const upsert = jest.fn().mockResolvedValue({ error: null });
    const query = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
      upsert,
    };
    const service = new CustomerAccountService({
      from: jest.fn(() => query),
    } as never);

    await expect(
      service.setStatus('customer-a', 'deactivate'),
    ).resolves.toMatchObject({
      status: 'deactivated',
      deactivatedAt: expect.any(String),
    });
    expect(upsert).toHaveBeenCalledWith(
      {
        profile_id: 'customer-a',
        deactivated_at: expect.any(String),
      },
      { onConflict: 'profile_id' },
    );
  });

  it('fails explicitly when deactivation persistence fails', async () => {
    const upsert = jest.fn().mockResolvedValue({
      error: { message: 'write failed' },
    });
    const query = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
      upsert,
    };
    const service = new CustomerAccountService({
      from: jest.fn(() => query),
    } as never);

    await expect(
      service.setStatus('customer-a', 'deactivate'),
    ).rejects.toThrow('Unable to update Customer account status.');
  });
});
