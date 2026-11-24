import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateAdminKitchenDto,
  isApprovedAdminCookPhotoUrl,
} from './create-admin-kitchen.dto';

async function validateDto(input: Record<string, unknown>) {
  const dto = plainToInstance(CreateAdminKitchenDto, input);
  return validate(dto);
}

describe('isApprovedAdminCookPhotoUrl (DTO helper — mocked/unit, not live DB)', () => {
  it('accepts https supabase kitchen-photos URLs', () => {
    expect(
      isApprovedAdminCookPhotoUrl(
        'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/Asha/Asha.jpeg',
      ),
    ).toBe(true);
  });

  it('accepts https supabase food-images URLs', () => {
    expect(
      isApprovedAdminCookPhotoUrl(
        'https://abc.supabase.co/storage/v1/object/public/food-images/Asha/meals/x.jpeg',
      ),
    ).toBe(true);
  });

  it('rejects http, wrong hosts, and unsupported paths', () => {
    expect(
      isApprovedAdminCookPhotoUrl(
        'http://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/a.jpeg',
      ),
    ).toBe(false);
    expect(
      isApprovedAdminCookPhotoUrl(
        'https://evil.example/storage/v1/object/public/kitchen-photos/a.jpeg',
      ),
    ).toBe(false);
    expect(
      isApprovedAdminCookPhotoUrl(
        'https://abc.supabase.co/storage/v1/object/public/other-bucket/a.jpeg',
      ),
    ).toBe(false);
    expect(isApprovedAdminCookPhotoUrl('not-a-url')).toBe(false);
  });

  it('treats empty string as invalid for helper but DTO optional allows omit', () => {
    expect(isApprovedAdminCookPhotoUrl('')).toBe(false);
  });
});

describe('CreateAdminKitchenDto', () => {
  it('accepts a valid payload without photo or price', async () => {
    const errors = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
    });
    expect(errors).toHaveLength(0);
  });

  it('accepts null and empty photoUrl (DTO — mocked/unit)', async () => {
    const omitted = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      photoUrl: '',
    });
    expect(omitted).toHaveLength(0);
    const withNull = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      photoUrl: null,
    });
    expect(withNull).toHaveLength(0);
  });

  it('rejects invalid photo URLs', async () => {
    const errors = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      photoUrl: 'https://cdn.example/photo.jpg',
    });
    expect(errors.some((e) => e.property === 'photoUrl')).toBe(true);
  });

  it('accepts approved photo URLs', async () => {
    const errors = await validateDto({
      kitchenName: "Asha's Kitchen",
      chefName: 'Asha',
      photoUrl:
        'https://fdbdlwwangidgwydhhcq.supabase.co/storage/v1/object/public/kitchen-photos/Asha/Asha.jpeg',
    });
    expect(errors).toHaveLength(0);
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
    expect('isVerified' in new CreateAdminKitchenDto()).toBe(false);
  });
});
