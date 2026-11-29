import {
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CustomerAddressDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  addressLabel?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  recipientName!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(24)
  recipientPhone!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(240)
  addressLine1!: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  addressLine2?: string | null;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  city!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  state!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(16)
  postalCode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  deliveryInstructions?: string | null;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
