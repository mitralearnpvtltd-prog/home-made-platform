import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SmsModule } from '../sms/sms.module';
import { AdminGuard } from './admin.guard';
import { AdminOnlyGuard } from './admin-only.guard';
import { AdminPermissionGuard } from './admin-permission.guard';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthSessionService } from './auth-session.service';
import { CustomerPermissionGuard } from './customer-permission.guard';
import { OptionalAuthGuard } from './optional-auth.guard';
import { CustomerOnboardingPermissionService } from './customer-onboarding-permission.service';
import { CustomerTermsService } from './customer-terms.service';
import { CustomerAccountService } from './customer-account.service';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';

@Module({
  imports: [SmsModule, AuditModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthSessionService,
    AuthGuard,
    AdminGuard,
    AdminOnlyGuard,
    AdminPermissionGuard,
    CustomerPermissionGuard,
    OptionalAuthGuard,
    CustomerOnboardingPermissionService,
    CustomerTermsService,
    CustomerAccountService,
    OtpService,
  ],
  exports: [
    AuthService,
    AuthGuard,
    AdminGuard,
    AdminOnlyGuard,
    AdminPermissionGuard,
    CustomerPermissionGuard,
    OptionalAuthGuard,
  ],
})
export class AuthModule {}

