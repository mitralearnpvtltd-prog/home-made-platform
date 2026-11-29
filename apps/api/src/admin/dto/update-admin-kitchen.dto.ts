import { Transform } from 'class-transformer';
import {
  Equals,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class UpdateAdminKitchenDto {
  @Transform(({ value }) => {
    if (value === '' || value === null) return null;
    return typeof value === 'string' ? Number(value) : value;
  })
  @ValidateIf((_object, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(5)
  adminRating!: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  photoUploadToken?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== undefined)
  @Equals(undefined, {
    message: 'photoUrl is not accepted; upload the replacement through the admin upload endpoint',
  })
  photoUrl?: undefined;
}
