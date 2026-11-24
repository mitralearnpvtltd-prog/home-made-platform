import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ADMIN_FOOD_MENU_SORT_FIELDS = [
  'created_at',
  'name',
  'price',
] as const;
export type AdminFoodMenuSortField =
  (typeof ADMIN_FOOD_MENU_SORT_FIELDS)[number];

export const ADMIN_FOOD_MENU_SORT_ORDERS = ['asc', 'desc'] as const;
export type AdminFoodMenuSortOrder =
  (typeof ADMIN_FOOD_MENU_SORT_ORDERS)[number];

/** Known catalogue category codes (meals / breakfast / snacks). */
export const ADMIN_FOOD_CATEGORY_CODES = [
  'meals',
  'breakfast',
  'snacks',
] as const;
export type AdminFoodCategoryCode =
  (typeof ADMIN_FOOD_CATEGORY_CODES)[number];

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return value;
}

function toOptionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return value;
}

export class ListAdminFoodMenuQueryDto {
  /** Partial match on dish name, kitchen name, or cook display name. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  q?: string;

  /** Filter by kitchen UUID (Home Chef). */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsUUID('4')
  kitchenId?: string;

  /** Filter by food_categories.code (tab). */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_FOOD_CATEGORY_CODES, {
    message: `categoryCode must be one of: ${ADMIN_FOOD_CATEGORY_CODES.join(', ')}`,
  })
  categoryCode?: AdminFoodCategoryCode;

  /** Filter by dishes.is_available. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  available?: boolean;

  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_FOOD_MENU_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_FOOD_MENU_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminFoodMenuSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_FOOD_MENU_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminFoodMenuSortOrder;
}
