import { IsIn } from 'class-validator';

export class CustomerAccountActionDto {
  @IsIn(['deactivate', 'reactivate'])
  action!: 'deactivate' | 'reactivate';
}
