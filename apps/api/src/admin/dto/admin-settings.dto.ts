import 'reflect-metadata';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

function normalizeEmail({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

function normalizeContactNumber({ value }: { value: unknown }): unknown {
  return typeof value === 'string'
    ? value.trim().replace(/[\s()-]/g, '')
    : value;
}

function preserveRawBoolean({ obj, key }: { obj: unknown; key: string | symbol }) {
  if (typeof obj !== 'object' || obj === null) return undefined;
  return (obj as Record<string | symbol, unknown>)[key];
}

export class UpdateAdminBusinessSettingsDto {
  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  websiteName?: string;

  @Transform(normalizeEmail)
  @ValidateIf((_, value) => value !== undefined)
  @IsEmail()
  @MaxLength(254)
  businessEmail?: string;

  @Transform(normalizeContactNumber)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Matches(/^\+?[1-9]\d{7,14}$/)
  contactNumber?: string;

  @Transform(trimString)
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  businessAddress?: string;
}

export class UpdateAdminAccountNameDto {
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;
}

export class UpdateAdminNotificationPreferencesDto {
  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  newOrderNotifications?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  homeChefUpdates?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  deliveryPartnerUpdates?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  paymentUpdates?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  customerUpdates?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  complaintsSupport?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  promotions?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  systemUpdates?: boolean;
}

export class UpdateAdminDeliveryPreferencesDto {
  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  inAppNotifications?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  desktopBrowserNotifications?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  mobilePushNotifications?: boolean;

  @Transform(preserveRawBoolean)
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  emailNotifications?: boolean;
}
