import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListAdminAuditLogsQueryDto } from './list-admin-audit-logs.query.dto';

describe('ListAdminAuditLogsQueryDto', () => {
  it('accepts supported filters and transforms bounded pagination', async () => {
    const dto = plainToInstance(ListAdminAuditLogsQueryDto, {
      category: 'order_activities',
      adminName: '  Admin  ',
      activity: '  order.completed  ',
      module: 'order_management',
      status: 'failed',
      from: '2026-11-01',
      to: '2026-11-27',
      page: '2',
      pageSize: '25',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto).toMatchObject({
      adminName: 'Admin',
      activity: 'order.completed',
      page: 2,
      pageSize: 25,
    });
  });

  it.each([
    { status: 'pending' },
    { category: 'private' },
    { module: 'not_a_module' },
    { page: '0' },
    { pageSize: '101' },
    { activity: 'bad,filter' },
  ])('rejects unsupported filters: %o', async (input) => {
    const dto = plainToInstance(ListAdminAuditLogsQueryDto, input);
    expect(await validate(dto)).not.toHaveLength(0);
  });
});
