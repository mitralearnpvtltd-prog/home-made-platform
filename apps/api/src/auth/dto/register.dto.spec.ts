import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RegisterDto } from './register.dto';

const validRegistration = {
  fullName: 'Customer One',
  phone: '9876543210',
  email: 'customer@example.com',
  otp: '1234',
};

function errorsFor(input: Record<string, unknown>) {
  return validateSync(
    plainToInstance(RegisterDto, input, { enableImplicitConversion: true }),
  );
}

describe('RegisterDto terms acceptance', () => {
  it('requires explicit true consent and a version identifier', () => {
    expect(errorsFor(validRegistration).length).toBeGreaterThan(0);
    expect(
      errorsFor({
        ...validRegistration,
        termsAccepted: true,
        termsVersion: 'customer_terms_v1',
      }),
    ).toHaveLength(0);
  });

  it.each([undefined, false, null, 'true', 'yes', '1'])(
    'rejects invalid or missing consent value %p',
    (termsAccepted) => {
      expect(
        errorsFor({
          ...validRegistration,
          termsAccepted,
          termsVersion: 'customer_terms_v1',
        }).length,
      ).toBeGreaterThan(0);
    },
  );

  it.each([undefined, '', 'contains spaces', 'UPPER_CASE'])(
    'rejects invalid or missing version %p',
    (termsVersion) => {
      expect(
        errorsFor({
          ...validRegistration,
          termsAccepted: true,
          termsVersion,
        }).length,
      ).toBeGreaterThan(0);
    },
  );
});
