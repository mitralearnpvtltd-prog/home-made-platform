import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateAdminKitchenDto } from './update-admin-kitchen.dto';

async function validateDto(input: Record<string, unknown>) {
  return validate(plainToInstance(UpdateAdminKitchenDto, input));
}

describe('UpdateAdminKitchenDto', () => {
  it.each([0, 4.7, 5])('accepts admin rating %s', async (adminRating) => {
    await expect(validateDto({ adminRating })).resolves.toHaveLength(0);
  });

  it('accepts an empty rating to clear the optional admin rating', async () => {
    await expect(validateDto({ adminRating: null })).resolves.toHaveLength(0);
  });

  it.each([-0.1, 5.1, 4.75])('rejects invalid admin rating %s', async (adminRating) => {
    const errors = await validateDto({ adminRating });
    expect(errors.some((error) => error.property === 'adminRating')).toBe(true);
  });

  it('rejects a client-supplied photo URL', async () => {
    const errors = await validateDto({
      adminRating: 4.5,
      photoUrl: 'https://example.test/untrusted.jpg',
    });
    expect(errors.some((error) => error.property === 'photoUrl')).toBe(true);
  });
});
