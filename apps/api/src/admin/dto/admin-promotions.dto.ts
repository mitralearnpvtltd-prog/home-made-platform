import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  Matches,
} from 'class-validator';
import type {
  AdminPromotionAudience,
  AdminPromotionDiscountType,
  AdminPromotionType,
} from '../admin-promotions.types';

export const ADMIN_PROMOTION_TYPES = ['coupon', 'automatic'] as const;
export const ADMIN_PROMOTION_DISCOUNT_TYPES = [
  'percentage',
  'fixed_amount',
] as const;
export const ADMIN_PROMOTION_AUDIENCES = [
  'all',
  'new',
  'existing',
] as const;
export const ADMIN_PROMOTION_STATUSES = [
  'all',
  'active',
  'scheduled',
  'expired',
  'draft',
  'archived',
] as const;

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function normalizeCouponCode({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim().toUpperCase() : value;
}

function emptyToNull({ value }: { value: unknown }): unknown {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  return value;
}

function numericValue({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? Number(trimmed) : null;
  }
  return value;
}

function optionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return value;
}

export class CreateAdminPromotionDto {
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_TYPES)
  promotionType!: AdminPromotionType;

  @IsOptional()
  @Transform(normalizeCouponCode)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  @Matches(/^[A-Z0-9-]+$/)
  couponCode?: string | null;

  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_DISCOUNT_TYPES)
  discountType!: AdminPromotionDiscountType;

  @Transform(numericValue)
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0.01)
  discountValue!: number;

  @IsOptional()
  @Transform(numericValue)
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0.01)
  maximumDiscountCap?: number | null;

  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_AUDIENCES)
  targetAudience!: AdminPromotionAudience;

  @IsDateString()
  startsAt!: string;

  @IsDateString()
  endsAt!: string;

  @IsBoolean()
  isEnabled!: boolean;

  @IsOptional()
  @Transform(numericValue)
  @IsInt()
  @Min(1)
  overallUsageLimit?: number | null;

  @IsOptional()
  @Transform(numericValue)
  @IsInt()
  @Min(1)
  perCustomerUsageLimit?: number | null;
}

export class UpdateAdminPromotionDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_TYPES)
  promotionType?: AdminPromotionType;

  @IsOptional()
  @Transform(normalizeCouponCode)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  @Matches(/^[A-Z0-9-]+$/)
  couponCode?: string | null;

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_DISCOUNT_TYPES)
  discountType?: AdminPromotionDiscountType;

  @IsOptional()
  @Transform(numericValue)
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0.01)
  discountValue?: number;

  @IsOptional()
  @Transform(numericValue)
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0.01)
  maximumDiscountCap?: number | null;

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_AUDIENCES)
  targetAudience?: AdminPromotionAudience;

  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @IsOptional()
  @Transform(optionalBoolean)
  @IsBoolean()
  isEnabled?: boolean;

  @IsOptional()
  @Transform(numericValue)
  @IsInt()
  @Min(1)
  overallUsageLimit?: number | null;

  @IsOptional()
  @Transform(numericValue)
  @IsInt()
  @Min(1)
  perCustomerUsageLimit?: number | null;
}

export class ListAdminPromotionsQueryDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_STATUSES)
  status?: (typeof ADMIN_PROMOTION_STATUSES)[number];

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_TYPES)
  promotionType?: AdminPromotionType;

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_DISCOUNT_TYPES)
  discountType?: AdminPromotionDiscountType;

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_PROMOTION_AUDIENCES)
  targetAudience?: AdminPromotionAudience;

  @IsOptional()
  @Transform(optionalBoolean)
  @IsBoolean()
  includeArchived?: boolean;

  @IsOptional()
  @Transform(({ value }) => (value === '' ? undefined : value))
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @IsOptional()
  @Transform(({ value }) => (value === '' ? undefined : value))
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
