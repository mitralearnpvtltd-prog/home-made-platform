import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListAdminOrdersQueryDto } from './list-admin-orders.query.dto';

/**
 * Mocked / unit validation only — no live database.
 */
describe('ListAdminOrdersQueryDto', () => {
  async function validateQuery(plain: Record<string, unknown>) {
    const dto = plainToInstance(ListAdminOrdersQueryDto, plain);
    return validate(dto);
  }

  it('accepts a valid admin list query', async () => {
    const errors = await validateQuery({
      q: 'AHA-2026',
      status: 'placed',
      paymentStatus: 'paid',
      from: '2026-11-01',
      to: '2026-11-23',
      page: '1',
      pageSize: '20',
      sort: 'created_at',
      order: 'desc',
    });
    expect(errors).toHaveLength(0);
  });

  it('rejects an invalid order status', async () => {
    const errors = await validateQuery({ status: 'delayed' });
    expect(errors.some((e) => e.property === 'status')).toBe(true);
  });

  it('rejects an invalid payment status', async () => {
    const errors = await validateQuery({ paymentStatus: 'success' });
    expect(errors.some((e) => e.property === 'paymentStatus')).toBe(true);
  });

  it('rejects an invalid sort field', async () => {
    const errors = await validateQuery({ sort: 'collector_name' });
    expect(errors.some((e) => e.property === 'sort')).toBe(true);
  });

  it('accepts priority as a sort field', async () => {
    const errors = await validateQuery({ sort: 'priority', order: 'desc' });
    expect(errors).toHaveLength(0);
  });

  it('accepts priority_medium as a sort field', async () => {
    const errors = await validateQuery({
      sort: 'priority_medium',
      order: 'desc',
    });
    expect(errors).toHaveLength(0);
  });

  it('accepts unassigned boolean query flags', async () => {
    const errors = await validateQuery({ unassigned: 'true' });
    expect(errors).toHaveLength(0);
    const dto = plainToInstance(ListAdminOrdersQueryDto, {
      unassigned: 'true',
    });
    expect(dto.unassigned).toBe(true);
  });

  it('rejects pageSize above the safe maximum', async () => {
    const errors = await validateQuery({ pageSize: 500 });
    expect(errors.some((e) => e.property === 'pageSize')).toBe(true);
  });

  it('rejects a malformed from date', async () => {
    const errors = await validateQuery({ from: '23-11-2026' });
    expect(errors.some((e) => e.property === 'from')).toBe(true);
  });

  it('keeps only declared properties after transform for known fields', async () => {
    const dto = plainToInstance(ListAdminOrdersQueryDto, {
      status: 'placed',
      page: '2',
    });
    expect(dto.status).toBe('placed');
    expect(dto.page).toBe(2);
  });
});
