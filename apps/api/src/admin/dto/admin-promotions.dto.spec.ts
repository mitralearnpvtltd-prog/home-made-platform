import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CreateAdminPromotionDto,
  ListAdminPromotionsQueryDto,
  UpdateAdminPromotionDto,
} from './admin-promotions.dto';

const validCreate = {
  name: ' Welcome ',
  description: 'First order',
  promotionType: 'coupon',
  couponCode: ' welcome-10 ',
  discountType: 'percentage',
  discountValue: '10.25',
  maximumDiscountCap: '75.50',
  targetAudience: 'new',
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2027-01-01T00:00:00.000Z',
  isEnabled: true,
  overallUsageLimit: '100',
  perCustomerUsageLimit: '1',
};

describe('Admin Promotions DTOs', () => {
  it('trims names, canonicalizes coupon codes, and converts numeric inputs', () => {
    const dto = plainToInstance(CreateAdminPromotionDto, validCreate);
    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.name).toBe('Welcome');
    expect(dto.couponCode).toBe('WELCOME-10');
    expect(dto.discountValue).toBe(10.25);
    expect(dto.maximumDiscountCap).toBe(75.5);
    expect(dto.overallUsageLimit).toBe(100);
    expect(dto.perCustomerUsageLimit).toBe(1);
  });

  it('rejects malformed coupon codes and non-integer usage limits', () => {
    const dto = plainToInstance(CreateAdminPromotionDto, {
      ...validCreate,
      couponCode: 'bad code',
      overallUsageLimit: '2.5',
    });
    const errors = validateSync(dto);
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['couponCode', 'overallUsageLimit']),
    );
  });

  it('permits optional limits and caps to be cleared on edits', () => {
    const dto = plainToInstance(UpdateAdminPromotionDto, {
      maximumDiscountCap: null,
      overallUsageLimit: null,
      perCustomerUsageLimit: null,
    });
    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.maximumDiscountCap).toBeNull();
    expect(dto.overallUsageLimit).toBeNull();
  });

  it('validates pagination, status, audience, and includeArchived query fields', () => {
    const dto = plainToInstance(ListAdminPromotionsQueryDto, {
      page: '2',
      pageSize: '50',
      status: 'scheduled',
      targetAudience: 'existing',
      includeArchived: 'true',
    });
    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.page).toBe(2);
    expect(dto.pageSize).toBe(50);
    expect(dto.includeArchived).toBe(true);

    const invalid = plainToInstance(ListAdminPromotionsQueryDto, {
      page: '0',
      status: 'unknown',
    });
    expect(validateSync(invalid).map((error) => error.property)).toEqual(
      expect.arrayContaining(['page', 'status']),
    );
  });
});
