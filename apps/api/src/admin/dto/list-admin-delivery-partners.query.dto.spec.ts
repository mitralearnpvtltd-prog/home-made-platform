import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListAdminDeliveryPartnersQueryDto } from './list-admin-delivery-partners.query.dto';

async function validateQuery(input: Record<string, unknown>) {
  const dto = plainToInstance(ListAdminDeliveryPartnersQueryDto, input);
  return validate(dto);
}

describe('ListAdminDeliveryPartnersQueryDto', () => {
  it('accepts empty query', async () => {
    const errors = await validateQuery({});
    expect(errors).toHaveLength(0);
  });

  it('accepts name search, account status, and currentlyDelivering', async () => {
    const errors = await validateQuery({
      q: 'Ravi',
      status: 'active',
      currentlyDelivering: 'true',
      page: '1',
      pageSize: '20',
      sort: 'display_name',
      order: 'asc',
    });
    expect(errors).toHaveLength(0);
    const dto = plainToInstance(ListAdminDeliveryPartnersQueryDto, {
      currentlyDelivering: 'true',
    });
    expect(dto.currentlyDelivering).toBe(true);
  });

  it('rejects invented account statuses', async () => {
    const errors = await validateQuery({ status: 'online' });
    expect(errors.some((e) => e.property === 'status')).toBe(true);
  });

  it('rejects invalid sort fields', async () => {
    const errors = await validateQuery({ sort: 'vehicle_type' });
    expect(errors.some((e) => e.property === 'sort')).toBe(true);
  });

  it('rejects pageSize above the safe maximum', async () => {
    const errors = await validateQuery({ pageSize: 500 });
    expect(errors.some((e) => e.property === 'pageSize')).toBe(true);
  });
});
