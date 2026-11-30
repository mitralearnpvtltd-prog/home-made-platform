import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const SUPPORTED_FOOD_CATEGORIES = [
  'Meals',
  'Snacks',
  'Breakfast',
  'Lunch',
  'Dinner',
  'Beverages',
] as const;

const SUPPORTED_MEAL_CATEGORIES = ['meals', 'breakfast', 'snacks'] as const;

function emptyOptionalStringToUndefined(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function optionalNumber(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  if (typeof value === 'number') {
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      return undefined;
    }

    return Number(trimmed);
  }

  return value;
}

function optionalBoolean(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }

  return value;
}

function optionalStringArray(value: unknown): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? item.trim() : item));
  }
  return value;
}

export class CreateAdminKitchenMealDto {
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @IsString()
  @MaxLength(2000)
  description?: string;

  @Transform(({ value }) => optionalNumber(value))
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  price!: number;

  @IsString()
  @IsIn(SUPPORTED_MEAL_CATEGORIES, {
    message: 'categoryCode must be one of: meals, breakfast, snacks',
  })
  categoryCode!: (typeof SUPPORTED_MEAL_CATEGORIES)[number];

  @Transform(({ value }) => optionalBoolean(value))
  @IsBoolean()
  isVegetarian!: boolean;

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @IsString()
  @MaxLength(512)
  photoUploadToken?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== undefined)
  @Equals(undefined, {
    message:
      'photoUrl is not accepted; upload the meal photo through the admin upload endpoint',
  })
  photoUrl?: undefined;
}

export class CreateAdminKitchenDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  kitchenName!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  chefName!: string;

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @IsString()
  @MaxLength(160)
  tagline?: string;

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @IsString()
  @MaxLength(500)
  description?: string;

  // Compatibility alias for older clients; description takes precedence.
  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @IsString()
  @MaxLength(500)
  blurb?: string;

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @IsString()
  @MaxLength(120)
  offerLabel?: string;

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @IsIn(['meals-snacks', 'snacks'])
  offerType?: 'meals-snacks' | 'snacks';

  @IsOptional()
  @Transform(({ value }) => optionalNumber(value))
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  fromPrice?: number;

  @IsOptional()
  @Transform(({ value }) => optionalNumber(value))
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(5)
  rating?: number;

  @IsOptional()
  @Transform(({ value }) => optionalNumber(value))
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  reviewCount?: number;

  @IsOptional()
  @Transform(({ value }) => optionalBoolean(value))
  @IsBoolean()
  isVegetarian?: boolean;

  @IsOptional()
  @Transform(({ value }) => optionalStringArray(value))
  @IsArray()
  @ArrayMaxSize(6)
  @ArrayUnique()
  @IsIn(SUPPORTED_FOOD_CATEGORIES, { each: true })
  foodCategories?: string[];

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/, {
    message: 'availabilityStart must be in HH:mm or HH:mm:ss format',
  })
  availabilityStart?: string;

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/, {
    message: 'availabilityEnd must be in HH:mm or HH:mm:ss format',
  })
  availabilityEnd?: string;

  @IsOptional()
  @Transform(({ value }) => emptyOptionalStringToUndefined(value))
  @IsString()
  @MaxLength(512)
  photoUploadToken?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== undefined)
  @Equals(undefined, {
    message:
      'photoUrl is not accepted; upload the kitchen photo through the admin upload endpoint',
  })
  photoUrl?: undefined;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateAdminKitchenMealDto)
  meals?: CreateAdminKitchenMealDto[];
}
