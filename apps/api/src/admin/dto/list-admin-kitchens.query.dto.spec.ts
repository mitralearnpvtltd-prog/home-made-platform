import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListAdminKitchensQueryDto } from './list-admin-kitchens.query.dto';

async function validateQuery(input: Record<string, unknown>) {
  const dto = plainToInstance(ListAdminKitchensQueryDto, input);
  return validate(dto);
}

describe('ListAdminKitchensQueryDto', () => {
  it('accepts empty query with defaults left undefined', async () => {
    const errors = await validateQuery({});
    expect(errors).toHaveLength(0);
  });

  it('accepts chef name search and verified filter', async () => {
    const errors = await validateQuery({
      q: 'Swathi',
      verified: 'false',
      page: '1',
      pageSize: '20',
      sort: 'name',
      order: 'asc',
    });
    expect(errors).toHaveLength(0);
    const dto = plainToInstance(ListAdminKitchensQueryDto, {
      verified: 'false',
    });
    expect(dto.verified).toBe(false);
  });

  it('rejects invalid sort fields', async () => {
    const errors = await validateQuery({ sort: 'cuisine' });
    expect(errors.some((e) => e.property === 'sort')).toBe(true);
  });

  it('rejects pageSize above the safe maximum', async () => {
    const errors = await validateQuery({ pageSize: 500 });
    expect(errors.some((e) => e.property === 'pageSize')).toBe(true);
  });
});
