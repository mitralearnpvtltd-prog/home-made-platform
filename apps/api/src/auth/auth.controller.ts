import {
  Body,
  Controller,
  Get,
  Logger,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard, type AuthedRequest } from './auth.guard';
import {
  CustomerPermissionGuard,
  RequireCustomerPermission,
} from './customer-permission.guard';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { SendAdminOtpDto } from './dto/send-admin-otp.dto';
import { SendOtpDto } from './dto/send-otp.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { CustomerAccountActionDto } from './dto/customer-account-action.dto';
import { CustomerAccountService } from './customer-account.service';
import { CustomerTermsService } from './customer-terms.service';
import { RefreshSessionDto } from './dto/refresh-session.dto';

const CUSTOMER_ACCOUNT_PERMISSION = {
  requireCustomerRole: true,
  requireRolloutEnabled: true,
} as const;

function getRequestIp(request: Request): string | null {
  const forwarded = request.headers['x-forwarded-for'];
  const forwardedIp =
    typeof forwarded === 'string'
      ? forwarded.split(',')[0]?.trim()
      : Array.isArray(forwarded)
        ? forwarded[0]
        : undefined;
  return forwardedIp || request.ip || request.socket.remoteAddress || null;
}

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly customerAccount: CustomerAccountService,
    private readonly customerTerms: CustomerTermsService,
  ) {}

  @Post('otp/send')
  sendOtp(@Body() body: SendOtpDto, @Req() request: Request) {
    const phoneTail = String(body.phone ?? '').replace(/\D/g, '').slice(-4);
    this.logger.log(
      `POST /auth/otp/send hit purpose=${body.purpose ?? 'unknown'} phoneTail=${phoneTail || 'n/a'}`,
    );
    return this.authService.sendOtp(body, getRequestIp(request));
  }

  @Post('admin/otp/send')
  sendAdminOtp(@Body() body: SendAdminOtpDto, @Req() request: Request) {
    const phoneTail = String(body.phone ?? '').replace(/\D/g, '').slice(-4);
    this.logger.log(
      `POST /auth/admin/otp/send hit phoneTail=${phoneTail || 'n/a'}`,
    );
    return this.authService.sendAdminOtp(body, getRequestIp(request));
  }

  @Post('register')
  register(@Body() body: RegisterDto) {
    return this.authService.register(body);
  }

  @Get('customer-terms-version')
  getCustomerTermsVersion() {
    return this.authService.getCustomerTermsVersion();
  }

  @Post('login')
  login(@Body() body: LoginDto) {
    return this.authService.login(body);
  }

  @Post('admin/login')
  loginAdmin(@Body() body: LoginDto) {
    return this.authService.loginAdmin(body);
  }

  @Post('refresh')
  refresh(@Body() body: RefreshSessionDto) {
    return this.authService.refreshSession(body.refreshToken);
  }

  @Post('logout')
  @UseGuards(AuthGuard)
  async logout(@Req() request: AuthedRequest): Promise<{ ok: true }> {
    await this.authService.logout(
      request.authUser!.accessToken,
      request.authUser!.id,
    );
    // Explicit JSON body: empty Nest POST responses have no Content-Type and
    // break the web client's JSON response parser ("Expected JSON... unknown").
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_profile_management.view_own_profile')
  me(@Req() request: AuthedRequest) {
    return this.authService.getProfile(request.authUser!.accessToken);
  }

  @Patch('me')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_profile_management.edit_own_profile')
  updateMe(@Req() request: AuthedRequest, @Body() body: UpdateProfileDto) {
    return this.authService.updateProfile(request.authUser!.accessToken, body);
  }

  @Get('me/account')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission(
    'customer_profile_management.manage_account',
    CUSTOMER_ACCOUNT_PERMISSION,
  )
  getCustomerAccount(@Req() request: AuthedRequest) {
    return this.customerAccount.getStatus(request.authUser!.id);
  }

  @Patch('me/account')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission(
    'customer_profile_management.manage_account',
    CUSTOMER_ACCOUNT_PERMISSION,
  )
  updateCustomerAccount(
    @Req() request: AuthedRequest,
    @Body() body: CustomerAccountActionDto,
  ) {
    return this.customerAccount.setStatus(request.authUser!.id, body.action);
  }

  @Get('me/terms-acceptances')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission(
    'customer_onboarding.accept_terms',
    CUSTOMER_ACCOUNT_PERMISSION,
  )
  listCustomerTermsAcceptances(@Req() request: AuthedRequest) {
    return this.customerTerms.listAcceptances(request.authUser!.id);
  }
}
