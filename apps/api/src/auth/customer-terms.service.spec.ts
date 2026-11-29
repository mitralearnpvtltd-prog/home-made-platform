import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { CustomerTermsService } from './customer-terms.service';

function createService(options: {
  configuredVersion?: string;
  insertError?: { message: string; code?: string };
  acceptanceRows?: Array<{
    id: number;
    terms_version: string;
    accepted_at: string;
  }>;
} = {}) {
  const insert = jest.fn().mockResolvedValue({ error: options.insertError ?? null });
  const order = jest.fn().mockResolvedValue({
    data: options.acceptanceRows ?? [],
    error: null,
  });
  const eq = jest.fn().mockReturnValue({ order });
  const select = jest.fn().mockReturnValue({ eq });
  const adminClient = {
    from: jest.fn(() => ({ insert, select })),
  };
  const configService = {
    get: jest.fn(() => options.configuredVersion),
  };

  return {
    service: new CustomerTermsService(
      adminClient as never,
      configService as never,
    ),
    insert,
    adminClient,
    eq,
  };
}

describe('CustomerTermsService', () => {
  it('requires explicit consent and rejects missing or invalid versions', () => {
    const { service } = createService();

    expect(() => service.validateConsent(false, 'customer_terms_v1'))
      .toThrow(BadRequestException);
    expect(() => service.validateConsent(undefined, 'customer_terms_v1'))
      .toThrow(BadRequestException);
    expect(() => service.validateConsent(true, 'customer_terms_v0'))
      .toThrow(BadRequestException);
  });

  it('accepts only the centrally configured current version', () => {
    const { service } = createService({ configuredVersion: 'customer_terms_v2' });

    expect(service.getCurrentVersion()).toBe('customer_terms_v2');
    expect(service.validateConsent(true, 'customer_terms_v2'))
      .toBe('customer_terms_v2');
    expect(() =>
      service.validateConsent(true, 'customer_terms_v1'),
    ).toThrow(BadRequestException);
  });

  it('persists the version and a server-generated timestamp for the new profile', async () => {
    const { service, insert } = createService();
    const before = Date.now();

    await service.recordAcceptance('profile-123', 'customer_terms_v1');

    const [row] = insert.mock.calls[0] as [{
      profile_id: string;
      terms_version: string;
      accepted_at: string;
    }];
    expect(row.profile_id).toBe('profile-123');
    expect(row.terms_version).toBe('customer_terms_v1');
    expect(Date.parse(row.accepted_at)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(row.accepted_at)).toBeLessThanOrEqual(Date.now());
  });

  it('fails registration persistence explicitly when the insert fails', async () => {
    const { service } = createService({
      insertError: { message: 'database unavailable', code: 'XX000' },
    });

    await expect(
      service.recordAcceptance('profile-123', 'customer_terms_v1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('loads Terms acceptance history only for the authenticated profile', async () => {
    const { service, eq } = createService({
      acceptanceRows: [
        {
          id: 1,
          terms_version: 'customer_terms_v1',
          accepted_at: '2026-01-02T00:00:00.000Z',
        },
      ],
    });

    await expect(service.listAcceptances('profile-own')).resolves.toEqual([
      {
        id: 1,
        termsVersion: 'customer_terms_v1',
        acceptedAt: '2026-01-02T00:00:00.000Z',
      },
    ]);
    expect(eq).toHaveBeenCalledWith('profile_id', 'profile-own');
  });
});
