import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminBusRoutesService } from './admin-bus-routes.service';
import { AdminFinanceService } from './admin-finance.service';
import { AdminFoodMenuService } from './admin-food-menu.service';
import { AdminSupportService } from './admin-support.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminController],
  providers: [
    AdminService,
    AdminBusRoutesService,
    AdminFinanceService,
    AdminFoodMenuService,
    AdminAnalyticsService,
    AdminSupportService,
  ],
})
export class AdminModule {}
