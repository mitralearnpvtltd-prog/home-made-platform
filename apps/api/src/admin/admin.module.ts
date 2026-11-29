import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { AdminAuditLogsController } from './admin-audit-logs.controller';
import { AdminAuditLogsService } from './admin-audit-logs.service';
import { AdminNotificationsController } from './admin-notifications.controller';
import { AdminNotificationsService } from './admin-notifications.service';
import { AdminSettingsController } from './admin-settings.controller';
import { AdminSettingsService } from './admin-settings.service';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminBusRoutesService } from './admin-bus-routes.service';
import { AdminFinanceService } from './admin-finance.service';
import { AdminFoodMenuService } from './admin-food-menu.service';
import { AdminPromotionsService } from './admin-promotions.service';
import { AdminSupportService } from './admin-support.service';
import { AdminOrderCompletionController } from './admin-order-completion.controller';
import { AdminOrderCompletionService } from './admin-order-completion.service';
import { AdminUsersController } from './admin-users.controller';
import { AdminUsersService } from './admin-users.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [AuthModule, AuditModule],
  controllers: [
    AdminController,
    AdminOrderCompletionController,
    AdminUsersController,
    AdminAuditLogsController,
    AdminNotificationsController,
    AdminSettingsController,
  ],
  providers: [
    AdminService,
    AdminAuditLogsService,
    AdminNotificationsService,
    AdminSettingsService,
    AdminUsersService,
    AdminOrderCompletionService,
    AdminBusRoutesService,
    AdminFinanceService,
    AdminFoodMenuService,
    AdminPromotionsService,
    AdminAnalyticsService,
    AdminSupportService,
  ],
})
export class AdminModule {}
