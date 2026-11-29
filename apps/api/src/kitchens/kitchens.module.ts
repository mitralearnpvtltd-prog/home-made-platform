import { Module } from '@nestjs/common';
import { KitchensController } from './kitchens.controller';
import { KitchensService } from './kitchens.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [KitchensController],
  providers: [KitchensService],
})
export class KitchensModule {}
