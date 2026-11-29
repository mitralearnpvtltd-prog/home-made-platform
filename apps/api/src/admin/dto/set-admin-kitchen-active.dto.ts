import { IsBoolean } from 'class-validator';

export class SetAdminKitchenActiveDto {
  @IsBoolean()
  isActive!: boolean;
}
