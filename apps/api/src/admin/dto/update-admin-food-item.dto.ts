import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export const ADMIN_FOOD_SPICE_LEVELS = ['Mild', 'Medium', 'Hot'] as const;
export type AdminFoodSpiceLevel = (typeof ADMIN_FOOD_SPICE_LEVELS)[number];

function trimString({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  return value.trim();
}

function emptyStringToNull({ value }: { value: unknown }): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdateAdminFoodItemDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name?: string;

  /** Pass null to clear description. */
  @IsOptional()
  @Transform(emptyStringToNull)
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(1_000_000)
  price?: number;

  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  /** Pass null to clear spice level. */
  @IsOptional()
  @Transform(emptyStringToNull)
  @ValidateIf((_, value) => value !== null)
  @IsIn(ADMIN_FOOD_SPICE_LEVELS, {
    message: `spiceLevel must be one of: ${ADMIN_FOOD_SPICE_LEVELS.join(', ')}`,
  })
  spiceLevel?: AdminFoodSpiceLevel | null;
}
