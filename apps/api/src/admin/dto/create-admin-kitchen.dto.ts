import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
  type ValidationArguments,
} from 'class-validator';

export const ADMIN_COOK_OFFER_TYPES = ['meals-snacks', 'snacks'] as const;
export type AdminCookOfferType = (typeof ADMIN_COOK_OFFER_TYPES)[number];

/** Approved public Supabase Storage hosts/paths for cook photos. */
export function isApprovedAdminCookPhotoUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (!url.hostname.toLowerCase().endsWith('.supabase.co')) return false;
  const path = url.pathname.toLowerCase();
  return (
    path.includes('/storage/v1/object/public/kitchen-photos/') ||
    path.includes('/storage/v1/object/public/food-images/')
  );
}

@ValidatorConstraint({ name: 'adminCookPhotoUrl', async: false })
export class AdminCookPhotoUrlConstraint
  implements ValidatorConstraintInterface
{
  validate(value: unknown): boolean {
    if (value === undefined || value === null || value === '') return true;
    if (typeof value !== 'string') return false;
    return isApprovedAdminCookPhotoUrl(value);
  }

  defaultMessage(_args: ValidationArguments): string {
    return 'photoUrl must be an https URL on an approved Supabase storage host (kitchen-photos or food-images).';
  }
}

function trimString({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  return value.trim();
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

export class CreateAdminKitchenDto {
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  kitchenName!: string;

  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  chefName!: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(160)
  tagline?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(400)
  blurb?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(80)
  offerLabel?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(ADMIN_COOK_OFFER_TYPES, {
    message: `offerType must be one of: ${ADMIN_COOK_OFFER_TYPES.join(', ')}`,
  })
  offerType?: AdminCookOfferType;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  fromPrice?: number;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(500)
  @Validate(AdminCookPhotoUrlConstraint)
  photoUrl?: string;

  @IsOptional()
  @IsBoolean()
  isVegetarian?: boolean | null;
}
