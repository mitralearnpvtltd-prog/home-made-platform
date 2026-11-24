import 'reflect-metadata';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ADMIN_BUS_ROUTE_STATUSES } from './list-admin-bus-routes.query.dto';

function trimString({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  return value.trim();
}

function normalizeBusNumber({ value }: { value: unknown }): unknown {
  if (typeof value !== 'string') return value;
  return value.trim().replace(/\s+/g, ' ');
}

export class CreateAdminBusRouteDto {
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @IsUUID('4')
  fromLocationId!: string;

  @IsUUID('4')
  toLocationId!: string;

  @Transform(normalizeBusNumber)
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  busNumber!: string;

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_BUS_ROUTE_STATUSES, {
    message: `status must be one of: ${ADMIN_BUS_ROUTE_STATUSES.join(', ')}`,
  })
  status?: (typeof ADMIN_BUS_ROUTE_STATUSES)[number];
}

export class UpdateAdminBusRouteDto {
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsUUID('4')
  fromLocationId?: string;

  @IsOptional()
  @IsUUID('4')
  toLocationId?: string;

  @IsOptional()
  @Transform(normalizeBusNumber)
  @IsString()
  @MinLength(2)
  @MaxLength(40)
  busNumber?: string;

  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_BUS_ROUTE_STATUSES, {
    message: `status must be one of: ${ADMIN_BUS_ROUTE_STATUSES.join(', ')}`,
  })
  status?: (typeof ADMIN_BUS_ROUTE_STATUSES)[number];
}
