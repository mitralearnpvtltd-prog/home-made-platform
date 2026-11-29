import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListAdminNotificationsQueryDto } from './list-admin-notifications.query.dto';

describe('ListAdminNotificationsQueryDto', () => {
  it('accepts supported filters and converts bounded pagination values', async () => {
    const dto = plainToInstance(ListAdminNotificationsQueryDto, {
      category: 'payment',
      readStatus: 'unread',
      priority: 'important',
      search: '  payment  ',
      from: '2026-11-01',
      to: '2026-11-27',
      page: '2',
      pageSize: '25',
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto).toMatchObject({
      category: 'payment',
      readStatus: 'unread',
      priority: 'important',
      search: 'payment',
      page: 2,
      pageSize: 25,
    });
  });

  it.each([
    { category: 'private' },
    { readStatus: 'pending' },
    { priority: 'urgent' },
    { search: 'bad,filter' },
    { search: 'bad"filter' },
    { page: '0' },
    { pageSize: '101' },
  ])('rejects unsupported filters: %o', async (input) => {
    const dto = plainToInstance(ListAdminNotificationsQueryDto, input);
    expect(await validate(dto)).not.toHaveLength(0);
  });
});
