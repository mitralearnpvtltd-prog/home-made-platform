import 'reflect-metadata';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  ADMIN_DELIVERY_PARTNER_STATUSES,
  type AdminDeliveryPartnerStatus,
} from './list-admin-delivery-partners.query.dto';

function trimString({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  return value.trim();
}

export class CreateAdminDeliveryPartnerDto {
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName!: string;

  /** Existing registered profile phone (10-digit Indian / +91…). */
  @Transform(trimString)
  @IsString()
  @MinLength(10)
  @MaxLength(20)
  phone!: string;

  /** Defaults to active in the service when omitted. */
  @IsOptional()
  @IsIn(ADMIN_DELIVERY_PARTNER_STATUSES, {
    message: `status must be one of: ${ADMIN_DELIVERY_PARTNER_STATUSES.join(', ')}`,
  })
  status?: AdminDeliveryPartnerStatus;
}
