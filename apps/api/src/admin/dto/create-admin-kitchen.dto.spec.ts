import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateAdminKitchenDto } from './create-admin-kitchen.dto';

async function validateDto(input: Record<string, unknown>) {
  const dto = plainToInstance(CreateAdminKitchenDto, input);
  return validate(dto);
}

/** MOCKED / UNIT TESTS ONLY - validation only, no live DB/Storage. */
describe('CreateAdminKitchenDto', () => {
  it('accepts a valid payload without photo or price', async () => {
    const errors = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
    });
    expect(errors).toHaveLength(0);
  });

  it('rejects client-supplied photoUrl', async () => {
    const errors = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      photoUrl:
        'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/admin-uploads/test.jpg',
    });
    expect(errors.some((e) => e.property === 'photoUrl')).toBe(true);
  });

  it('accepts a valid photoUploadToken', async () => {
    const errors = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      photoUploadToken: 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789_-',
    });
    expect(errors.find((e) => e.property === 'photoUploadToken')).toBeUndefined();
  });

  it('rejects negative fromPrice', async () => {
    const errors = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      fromPrice: -1,
    });
    expect(errors.some((e) => e.property === 'fromPrice')).toBe(true);
  });

  it('does not declare isVerified on the create DTO', () => {
    const dto = new CreateAdminKitchenDto() as unknown as Record<string, unknown>;
    expect('isVerified' in dto).toBe(false);
  });
});
