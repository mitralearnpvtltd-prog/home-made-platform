import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListAdminCustomersQueryDto } from './list-admin-customers.query.dto';

async function validateQuery(input: Record<string, unknown>) {
  const dto = plainToInstance(ListAdminCustomersQueryDto, input);
  return validate(dto);
}

describe('ListAdminCustomersQueryDto', () => {
  it('accepts empty query', async () => {
    const errors = await validateQuery({});
    expect(errors).toHaveLength(0);
  });

  it('accepts name, phone, date filters, and frequent threshold', async () => {
    const errors = await validateQuery({
      name: 'Mitra',
      phone: '9876',
      registeredFrom: '2026-11-01',
      registeredTo: '2026-11-24',
      lastOrderFrom: '2026-11-01',
      lastOrderTo: '2026-11-24',
      minCompletedOrders: '3',
      page: '1',
      pageSize: '20',
      sort: 'full_name',
      order: 'asc',
    });
    expect(errors).toHaveLength(0);
    const dto = plainToInstance(ListAdminCustomersQueryDto, {
      minCompletedOrders: '3',
    });
    expect(dto.minCompletedOrders).toBe(3);
  });

  it('rejects invalid sort fields', async () => {
    const errors = await validateQuery({ sort: 'location' });
    expect(errors.some((e) => e.property === 'sort')).toBe(true);
  });

  it('rejects pageSize above the safe maximum', async () => {
    const errors = await validateQuery({ pageSize: 500 });
    expect(errors.some((e) => e.property === 'pageSize')).toBe(true);
  });

  it('rejects malformed dates', async () => {
    const errors = await validateQuery({ registeredFrom: 'not-a-date' });
    expect(errors.some((e) => e.property === 'registeredFrom')).toBe(true);
  });
});
