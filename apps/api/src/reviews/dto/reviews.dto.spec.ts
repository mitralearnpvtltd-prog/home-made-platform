import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  ListAdminReviewReportsQueryDto,
  ListAdminReviewsQueryDto,
} from './reviews.dto';

describe('ListAdminReviewReportsQueryDto', () => {
  it('accepts and transforms bounded pagination parameters', async () => {
    const query = plainToInstance(
      ListAdminReviewReportsQueryDto,
      {
        page: '3',
        pageSize: '75',
        status: 'open',
      },
      { enableImplicitConversion: true },
    );

    expect(query.page).toBe(3);
    expect(query.pageSize).toBe(75);
    await expect(validate(query)).resolves.toHaveLength(0);
  });

  describe('ListAdminReviewsQueryDto', () => {
    it('accepts a bounded page size and signed base64url cursor', async () => {
      const query = plainToInstance(ListAdminReviewsQueryDto, {
        pageSize: '100',
        cursor: 'eyJ2ZXJzaW9uIjoxfQ.signature_123',
      });

      expect(query.pageSize).toBe(100);
      expect(query.cursor).toBe('eyJ2ZXJzaW9uIjoxfQ.signature_123');
      await expect(validate(query)).resolves.toHaveLength(0);
    });

    it('rejects malformed cursor characters and oversized cursors', async () => {
      const invalidCharacter = plainToInstance(ListAdminReviewsQueryDto, {
        cursor: 'invalid=cursor',
      });
      const oversized = plainToInstance(ListAdminReviewsQueryDto, {
        cursor: 'a'.repeat(513),
      });

      expect(
        (await validate(invalidCharacter)).map((error) => error.property),
      ).toContain('cursor');
      expect((await validate(oversized)).map((error) => error.property)).toContain(
        'cursor',
      );
    });
  });

  it('rejects invalid page values and sizes above the API limit', async () => {
    const query = plainToInstance(
      ListAdminReviewReportsQueryDto,
      {
        page: '0',
        pageSize: '101',
      },
      { enableImplicitConversion: true },
    );

    expect((await validate(query)).map((error) => error.property)).toEqual(
      expect.arrayContaining(['page', 'pageSize']),
    );
  });
});
