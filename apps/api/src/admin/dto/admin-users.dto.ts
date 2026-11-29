import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const ASSIGNABLE_ADMIN_ROLE_CODES = [
  'cook',
  'delivery_partner',
  'customer',
] as const;

export type AssignableAdminRoleCode =
  (typeof ASSIGNABLE_ADMIN_ROLE_CODES)[number];

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateAdminUserDto {
  @Transform(trimString)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @Transform(trimString)
  @Matches(/^[6-9]\d{9}$/, {
    message: 'phone must be a 10-digit Indian mobile number',
  })
  phone!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/, {
    message:
      'password must include uppercase, lowercase, numeric, and special characters',
  })
  password!: string;

  @Transform(trimString)
  @IsIn(ASSIGNABLE_ADMIN_ROLE_CODES, {
    message: `roleCode must be one of: ${ASSIGNABLE_ADMIN_ROLE_CODES.join(', ')}`,
  })
  roleCode!: AssignableAdminRoleCode;
}

export class AssignAdminUserRoleDto {
  @Transform(trimString)
  @IsIn(ASSIGNABLE_ADMIN_ROLE_CODES, {
    message: `roleCode must be one of: ${ASSIGNABLE_ADMIN_ROLE_CODES.join(', ')}`,
  })
  roleCode!: AssignableAdminRoleCode;
}

export class SaveAdminRolePermissionsDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  permissionCodes!: string[];
}

export class ListAdminUsersQueryDto {
  @Type(() => Number)
  @Min(1)
  @Max(10_000)
  @IsInt()
  page = 1;

  @Type(() => Number)
  @Min(1)
  @Max(100)
  @IsInt()
  pageSize = 25;
}
