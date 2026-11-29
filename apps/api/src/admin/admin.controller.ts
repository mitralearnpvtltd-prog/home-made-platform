import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { AdminGuard } from '../auth/admin.guard';
import { AdminOnlyGuard } from '../auth/admin-only.guard';
import { AdminPermissionGuard } from '../auth/admin-permission.guard';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import { AdminAuditAction } from '../audit/admin-audit-action.decorator';
import { AdminAuditInterceptor } from '../audit/admin-audit.interceptor';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminBusRoutesService } from './admin-bus-routes.service';
import { AdminFinanceService } from './admin-finance.service';
import { AdminFoodMenuService } from './admin-food-menu.service';
import { AdminPromotionsService } from './admin-promotions.service';
import { AdminSupportService } from './admin-support.service';
import { AdminService } from './admin.service';
import { AdminAnalyticsRangeQueryDto } from './dto/list-admin-analytics.query.dto';
import { ListAdminBusRoutesQueryDto } from './dto/list-admin-bus-routes.query.dto';
import { ListAdminCustomersQueryDto } from './dto/list-admin-customers.query.dto';
import { ListAdminDeliveryPartnersQueryDto } from './dto/list-admin-delivery-partners.query.dto';
import {
  AdminFinanceMonthQueryDto,
  ListAdminFinanceTransactionsQueryDto,
} from './dto/list-admin-finance.query.dto';
import { ListAdminFoodMenuQueryDto } from './dto/list-admin-food-menu.query.dto';
import { CreateAdminDeliveryPartnerDto } from './dto/create-admin-delivery-partner.dto';
import { CreateAdminKitchenDto } from './dto/create-admin-kitchen.dto';
import { ListAdminKitchensQueryDto } from './dto/list-admin-kitchens.query.dto';
import { SetAdminKitchenActiveDto } from './dto/set-admin-kitchen-active.dto';
import { ListAdminOrdersQueryDto } from './dto/list-admin-orders.query.dto';
import {
  CreateAdminPromotionDto,
  ListAdminPromotionsQueryDto,
  UpdateAdminPromotionDto,
} from './dto/admin-promotions.dto';
import {
  ListAdminSupportAdminsQueryDto,
  ListAdminSupportLocationsQueryDto,
  ListAdminSupportTicketsQueryDto,
  ListAdminSupportUsersQueryDto,
} from './dto/list-admin-support.query.dto';
import { ListAdminTripsQueryDto } from './dto/list-admin-trips.query.dto';
import { UpdateAdminFoodItemDto } from './dto/update-admin-food-item.dto';
import { UpdateAdminKitchenDto } from './dto/update-admin-kitchen.dto';
import {
  CreateAdminBusRouteDto,
  UpdateAdminBusRouteDto,
} from './dto/upsert-admin-bus-route.dto';
import {
  CreateAdminSupportMessageDto,
  CreateAdminSupportTicketDto,
  UpdateAdminSupportTicketDto,
} from './dto/upsert-admin-support.dto';

@Controller('admin')
@UseGuards(AuthGuard, AdminGuard, AdminPermissionGuard)
@UseInterceptors(AdminAuditInterceptor)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly busRoutesService: AdminBusRoutesService,
    private readonly financeService: AdminFinanceService,
    private readonly foodMenuService: AdminFoodMenuService,
    private readonly analyticsService: AdminAnalyticsService,
    private readonly supportService: AdminSupportService,
    private readonly promotionsService: AdminPromotionsService,
  ) {}

  @Get('session')
  async session(@Req() request: AuthedRequest) {
    if (!request.adminRoleAssignments || !request.adminPermissionCodes) {
      throw new ServiceUnavailableException(
        'Unable to verify Admin-console access.',
      );
    }
    const session = await this.adminService.getSession(
      request.authUser!.id,
      request.authUser!.accessToken,
    );
    return {
      ...session,
      roleCodes: request.adminRoleAssignments.map((role) => role.code),
      permissions: request.adminPermissionCodes,
    };
  }

  @Get('dashboard')
  dashboard() {
    return this.adminService.getDashboard();
  }

  @Get('promotions/metrics')
  promotionMetrics() {
    return this.promotionsService.getMetrics();
  }

  @Get('promotions')
  listPromotions(
    @Req() request: AuthedRequest,
    @Query() query: ListAdminPromotionsQueryDto,
  ) {
    return this.promotionsService.listPromotions(
      request.authUser!.id,
      query,
    );
  }

  @Get('promotions/:promotionId')
  getPromotion(
    @Param('promotionId', new ParseUUIDPipe({ version: '4' }))
    promotionId: string,
  ) {
    return this.promotionsService.getPromotion(promotionId);
  }

  @Post('promotions')
  @AdminAuditAction({
    actionCode: 'promotion.created',
    category: 'other',
    moduleCode: 'promotions_coupons',
    summary: 'Promotion created',
    targetType: 'promotion',
    targetResultKey: 'id',
  })
  createPromotion(
    @Req() request: AuthedRequest,
    @Body() body: CreateAdminPromotionDto,
  ) {
    return this.promotionsService.createPromotion(
      request.authUser!.id,
      body,
    );
  }

  @Patch('promotions/:promotionId')
  @AdminAuditAction({
    actionCode: 'promotion.updated',
    category: 'other',
    moduleCode: 'promotions_coupons',
    summary: 'Promotion updated',
    targetType: 'promotion',
    targetParam: 'promotionId',
  })
  updatePromotion(
    @Req() request: AuthedRequest,
    @Param('promotionId', new ParseUUIDPipe({ version: '4' }))
    promotionId: string,
    @Body() body: UpdateAdminPromotionDto,
  ) {
    return this.promotionsService.updatePromotion(
      request.authUser!.id,
      promotionId,
      body,
    );
  }

  @Post('promotions/:promotionId/enable')
  @AdminAuditAction({
    actionCode: 'promotion.enabled',
    category: 'other',
    moduleCode: 'promotions_coupons',
    summary: 'Promotion enabled',
    targetType: 'promotion',
    targetParam: 'promotionId',
  })
  enablePromotion(
    @Req() request: AuthedRequest,
    @Param('promotionId', new ParseUUIDPipe({ version: '4' }))
    promotionId: string,
  ) {
    return this.promotionsService.enablePromotion(
      request.authUser!.id,
      promotionId,
    );
  }

  @Post('promotions/:promotionId/disable')
  @AdminAuditAction({
    actionCode: 'promotion.disabled',
    category: 'other',
    moduleCode: 'promotions_coupons',
    summary: 'Promotion disabled',
    targetType: 'promotion',
    targetParam: 'promotionId',
  })
  disablePromotion(
    @Req() request: AuthedRequest,
    @Param('promotionId', new ParseUUIDPipe({ version: '4' }))
    promotionId: string,
  ) {
    return this.promotionsService.disablePromotion(
      request.authUser!.id,
      promotionId,
    );
  }

  @Post('promotions/:promotionId/archive')
  @AdminAuditAction({
    actionCode: 'promotion.archived',
    category: 'other',
    moduleCode: 'promotions_coupons',
    summary: 'Promotion archived',
    targetType: 'promotion',
    targetParam: 'promotionId',
  })
  archivePromotion(
    @Req() request: AuthedRequest,
    @Param('promotionId', new ParseUUIDPipe({ version: '4' }))
    promotionId: string,
  ) {
    return this.promotionsService.archivePromotion(
      request.authUser!.id,
      promotionId,
    );
  }

  /** Read-only paginated registered kitchens/chefs for administrators. */
  @Get('kitchens')
  listKitchens(@Query() query: ListAdminKitchensQueryDto) {
    return this.adminService.listKitchens(query);
  }

  /** Upload a kitchen photo to Supabase Storage via authenticated backend. */
  @Post('kitchens/upload-photo')
  @UseInterceptors(FileInterceptor('file'))
  @AdminAuditAction({
    actionCode: 'kitchen.photo_uploaded',
    category: 'other',
    moduleCode: 'home_chef_management',
    summary: 'Kitchen photo uploaded',
    targetType: 'kitchen_photo',
  })
  uploadKitchenPhoto(
    @Req() request: AuthedRequest,
    @UploadedFile() file: { buffer: Buffer; size: number; mimetype: string; originalname?: string } | undefined,
  ) {
    return this.adminService.uploadKitchenPhoto(file, request.authUser!.id);
  }

  /** Clean up an abandoned temporary kitchen photo upload owned by the admin. */
  @Post('kitchens/upload-photo/cleanup')
  @AdminAuditAction({
    actionCode: 'kitchen.photo_cleanup_requested',
    category: 'other',
    moduleCode: 'home_chef_management',
    summary: 'Kitchen photo cleanup requested',
    targetType: 'kitchen_photo',
  })
  cleanupKitchenPhoto(
    @Req() request: AuthedRequest,
    @Body() body: { uploadToken?: string },
  ) {
    return this.adminService.cleanupKitchenPhoto(body?.uploadToken, request.authUser!.id);
  }

  /** Protected retry for pending kitchen photo cleanup records. */
  @Post('kitchens/upload-photo/retry-pending-cleanup')
  @AdminAuditAction({
    actionCode: 'kitchen.photo_cleanup_retried',
    category: 'other',
    moduleCode: 'home_chef_management',
    summary: 'Pending kitchen photo cleanup retried',
    targetType: 'kitchen_photo',
  })
  retryPendingKitchenPhotoCleanup(@Req() request: AuthedRequest) {
    return this.adminService.retryPendingKitchenPhotoCleanups(request.authUser!.id);
  }

  /**
   * Create a catalogue home chef (cook + kitchen). Appears on public GET /kitchens.
   * Does not create an auth login; account_id stays null until linked later.
   */
  @Post('kitchens')
  @AdminAuditAction({
    actionCode: 'kitchen.created',
    category: 'other',
    moduleCode: 'home_chef_management',
    summary: 'Kitchen created',
    targetType: 'kitchen',
    targetResultKey: 'id',
  })
  createKitchen(
    @Req() request: AuthedRequest,
    @Body() body: CreateAdminKitchenDto,
  ) {
    return this.adminService.createKitchen(body, request.authUser!.id);
  }

  /** Update the separate admin rating and optionally replace the kitchen photo. */
  @Patch('kitchens/:kitchenId')
  @AdminAuditAction({
    actionCode: 'kitchen.updated',
    category: 'other',
    moduleCode: 'home_chef_management',
    summary: 'Kitchen updated',
    targetType: 'kitchen',
    targetParam: 'kitchenId',
  })
  updateKitchen(
    @Req() request: AuthedRequest,
    @Param('kitchenId', new ParseUUIDPipe({ version: '4' })) kitchenId: string,
    @Body() body: UpdateAdminKitchenDto,
  ) {
    return this.adminService.updateKitchen(
      kitchenId,
      body,
      request.authUser!.id,
    );
  }

  @Patch('kitchens/:kitchenId/status')
  @UseGuards(AdminOnlyGuard)
  @AdminAuditAction({
    actionCode: 'kitchen.status_changed',
    category: 'other',
    moduleCode: 'home_chef_management',
    summary: 'Kitchen availability changed',
    targetType: 'kitchen',
    targetParam: 'kitchenId',
  })
  setKitchenActive(
    @Req() request: AuthedRequest,
    @Param('kitchenId', new ParseUUIDPipe({ version: '4' })) kitchenId: string,
    @Body() body: SetAdminKitchenActiveDto,
  ) {
    return this.adminService.setKitchenActive(
      kitchenId,
      body.isActive,
      request.authUser!.id,
    );
  }

  /** Delete or archive a kitchen safely. Admin-only. */
  @Delete('kitchens/:kitchenId')
  @AdminAuditAction({
    actionCode: 'kitchen.deleted',
    category: 'other',
    moduleCode: 'home_chef_management',
    summary: 'Kitchen deleted or archived',
    targetType: 'kitchen',
    targetParam: 'kitchenId',
  })
  deleteKitchen(
    @Req() request: AuthedRequest,
    @Param('kitchenId', new ParseUUIDPipe({ version: '4' })) kitchenId: string,
  ) {
    return this.adminService.deleteKitchen(kitchenId, request.authUser!.id);
  }

  /** Read-only paginated registered delivery partners for administrators. */
  @Get('delivery-partners')
  listDeliveryPartners(@Query() query: ListAdminDeliveryPartnersQueryDto) {
    return this.adminService.listDeliveryPartners(query);
  }

  /**
   * Register a delivery partner for an existing signed-up profile (phone lookup).
   * Uses dt_upsert_delivery_partner; does not create auth accounts.
   */
  @Post('delivery-partners')
  @AdminAuditAction({
    actionCode: 'rider.created',
    category: 'user_management',
    moduleCode: 'rider_management',
    summary: 'Rider profile created',
    targetType: 'delivery_partner',
    targetResultKey: 'id',
  })
  createDeliveryPartner(@Body() body: CreateAdminDeliveryPartnerDto) {
    return this.adminService.createDeliveryPartner(body);
  }

  /** Read-only paginated customers (profiles with customer role). */
  @Get('customers')
  listCustomers(@Query() query: ListAdminCustomersQueryDto) {
    return this.adminService.listCustomers(query);
  }

  /** Read-only customer detail with order summary and recent orders. */
  @Get('customers/:id')
  getCustomer(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getCustomer(id);
  }

  /** Bus route KPI counts (routes + cancelled trips). */
  @Get('bus-routes/metrics')
  busRouteMetrics() {
    return this.busRoutesService.getMetrics();
  }

  /** Paginated bus routes for administrators. */
  @Get('bus-routes')
  listBusRoutes(@Query() query: ListAdminBusRoutesQueryDto) {
    return this.busRoutesService.listRoutes(query);
  }

  @Get('bus-routes/:id')
  getBusRoute(@Param('id', ParseUUIDPipe) id: string) {
    return this.busRoutesService.getRoute(id);
  }

  @Post('bus-routes')
  @AdminAuditAction({
    actionCode: 'route.created',
    category: 'other',
    moduleCode: 'delivery_location_tracking',
    summary: 'Bus route created',
    targetType: 'bus_route',
    targetResultKey: 'id',
  })
  createBusRoute(@Body() body: CreateAdminBusRouteDto) {
    return this.busRoutesService.createRoute(body);
  }

  @Patch('bus-routes/:id')
  @AdminAuditAction({
    actionCode: 'route.updated',
    category: 'other',
    moduleCode: 'delivery_location_tracking',
    summary: 'Bus route updated',
    targetType: 'bus_route',
    targetParam: 'id',
  })
  updateBusRoute(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateAdminBusRouteDto,
  ) {
    return this.busRoutesService.updateRoute(id, body);
  }

  @Post('bus-routes/:id/activate')
  @AdminAuditAction({
    actionCode: 'route.activated',
    category: 'other',
    moduleCode: 'delivery_location_tracking',
    summary: 'Bus route activated',
    targetType: 'bus_route',
    targetParam: 'id',
  })
  activateBusRoute(@Param('id', ParseUUIDPipe) id: string) {
    return this.busRoutesService.setRouteStatus(id, 'active');
  }

  @Post('bus-routes/:id/deactivate')
  @AdminAuditAction({
    actionCode: 'route.deactivated',
    category: 'other',
    moduleCode: 'delivery_location_tracking',
    summary: 'Bus route deactivated',
    targetType: 'bus_route',
    targetParam: 'id',
  })
  deactivateBusRoute(@Param('id', ParseUUIDPipe) id: string) {
    return this.busRoutesService.setRouteStatus(id, 'inactive');
  }

  @Delete('bus-routes/:id')
  @AdminAuditAction({
    actionCode: 'route.deleted',
    category: 'other',
    moduleCode: 'delivery_location_tracking',
    summary: 'Bus route deleted',
    targetType: 'bus_route',
    targetParam: 'id',
  })
  deleteBusRoute(@Param('id', ParseUUIDPipe) id: string) {
    return this.busRoutesService.deleteRoute(id);
  }

  /** Paginated trips (Completed / Cancelled tabs). */
  @Get('trips')
  listTrips(@Query() query: ListAdminTripsQueryDto) {
    return this.busRoutesService.listTrips(query);
  }

  /** Analytics — all-time KPIs (not filtered by chart date range). */
  @Get('analytics/metrics')
  analyticsMetrics() {
    return this.analyticsService.getMetrics();
  }

  @Get('analytics/overview')
  analyticsOverview(@Query() query: AdminAnalyticsRangeQueryDto) {
    return this.analyticsService.getOverview(query);
  }

  @Get('analytics/revenue')
  analyticsRevenue(@Query() query: AdminAnalyticsRangeQueryDto) {
    return this.analyticsService.getRevenue(query);
  }

  @Get('analytics/chefs')
  analyticsChefs(@Query() query: AdminAnalyticsRangeQueryDto) {
    return this.analyticsService.getChefs(query);
  }

  @Get('analytics/riders')
  analyticsRiders() {
    return this.analyticsService.getRiders();
  }

  @Get('analytics/customers')
  analyticsCustomers(@Query() query: AdminAnalyticsRangeQueryDto) {
    return this.analyticsService.getCustomers(query);
  }

  /** Food / Menu Phase 1 — KPI counts (availability only; no moderation). */
  @Get('food-menu/metrics')
  foodMenuMetrics() {
    return this.foodMenuService.getMetrics();
  }

  /** Food / Menu Phase 1 — food_categories taxonomy for tabs / edit. */
  @Get('food-menu/categories')
  listFoodCategories() {
    return this.foodMenuService.listCategories();
  }

  /** Food / Menu Phase 1 — paginated dishes with kitchen/cook joins. */
  @Get('food-menu/items')
  listFoodItems(@Query() query: ListAdminFoodMenuQueryDto) {
    return this.foodMenuService.listItems(query);
  }

  @Get('food-menu/items/:id')
  getFoodItem(@Param('id', ParseUUIDPipe) id: string) {
    return this.foodMenuService.getItem(id);
  }

  @Patch('food-menu/items/:id')
  @AdminAuditAction({
    actionCode: 'food_item.updated',
    category: 'other',
    moduleCode: 'food_menu_management',
    summary: 'Food menu item updated',
    targetType: 'food_item',
    targetParam: 'id',
  })
  updateFoodItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateAdminFoodItemDto,
  ) {
    return this.foodMenuService.updateItem(id, body);
  }

  @Post('food-menu/items/:id/out-of-stock')
  @AdminAuditAction({
    actionCode: 'food_item.marked_out_of_stock',
    category: 'other',
    moduleCode: 'food_menu_management',
    summary: 'Food item marked out of stock',
    targetType: 'food_item',
    targetParam: 'id',
  })
  markFoodOutOfStock(@Param('id', ParseUUIDPipe) id: string) {
    return this.foodMenuService.setAvailability(id, false);
  }

  @Post('food-menu/items/:id/restore')
  @AdminAuditAction({
    actionCode: 'food_item.availability_restored',
    category: 'other',
    moduleCode: 'food_menu_management',
    summary: 'Food item availability restored',
    targetType: 'food_item',
    targetParam: 'id',
  })
  restoreFoodAvailability(@Param('id', ParseUUIDPipe) id: string) {
    return this.foodMenuService.setAvailability(id, true);
  }

  @Delete('food-menu/items/:id')
  @AdminAuditAction({
    actionCode: 'food_item.deleted',
    category: 'other',
    moduleCode: 'food_menu_management',
    summary: 'Food menu item deleted',
    targetType: 'food_item',
    targetParam: 'id',
  })
  deleteFoodItem(@Param('id', ParseUUIDPipe) id: string) {
    return this.foodMenuService.deleteItem(id);
  }

  /** Finance Phase A — month KPIs (Paid GMV / paid / pending / failed). */
  @Get('finance/metrics')
  financeMetrics(@Query() query: AdminFinanceMonthQueryDto) {
    return this.financeService.getMetrics(query);
  }

  /** Finance Phase A — CSV export (month + filters; no session ids/secrets). */
  @Get('finance/transactions/export')
  async exportFinanceTransactions(
    @Query() query: ListAdminFinanceTransactionsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const file = await this.financeService.exportCsv(query);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    return new StreamableFile(Buffer.from(file.body, 'utf8'));
  }

  /** Finance Phase A — customer payment transactions for a month. */
  @Get('finance/transactions')
  listFinanceTransactions(
    @Query() query: ListAdminFinanceTransactionsQueryDto,
  ) {
    return this.financeService.listTransactions(query);
  }

  @Get('finance/transactions/:id')
  getFinanceTransaction(@Param('id', ParseUUIDPipe) id: string) {
    return this.financeService.getTransaction(id);
  }

  /** Read-only paginated order list for administrators. */
  @Get('orders')
  listOrders(@Query() query: ListAdminOrdersQueryDto) {
    return this.adminService.listOrders(query);
  }

  /** Read-only full order detail for administrators. */
  @Get('orders/:id')
  getOrder(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getOrder(id);
  }

  /**
   * Confirm cash collection for a COD order. Authorized admins only.
   * Audited in DB; idempotent for already-collected COD orders.
   */
  @Post('orders/:id/collect-cod')
  @AdminAuditAction({
    actionCode: 'order.cod_collected',
    category: 'order_activities',
    moduleCode: 'order_management',
    summary: 'COD collection confirmed',
    targetType: 'order',
    targetParam: 'id',
  })
  collectCodOrder(
    @Req() request: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adminService.confirmCodCollection(
      id,
      request.authUser!.id,
      'admin',
    );
  }

  /** Support & Complaints — KPI counts. */
  @Get('support/metrics')
  supportMetrics() {
    return this.supportService.getMetrics();
  }

  /** Support & Complaints — paginated user lookup for Create Ticket. */
  @Get('support/users')
  searchSupportUsers(@Query() query: ListAdminSupportUsersQueryDto) {
    return this.supportService.searchUsers(query);
  }

  /** Support & Complaints — eligible admins for ticket assignment. */
  @Get('support/admins')
  searchSupportAdmins(@Query() query: ListAdminSupportAdminsQueryDto) {
    return this.supportService.searchAdmins(query);
  }

  /** Support & Complaints — optional location catalogue search. */
  @Get('support/locations')
  searchSupportLocations(@Query() query: ListAdminSupportLocationsQueryDto) {
    return this.supportService.searchLocations(query);
  }

  /** Support & Complaints — paginated ticket list. */
  @Get('support/tickets')
  listSupportTickets(@Query() query: ListAdminSupportTicketsQueryDto) {
    return this.supportService.listTickets(query);
  }

  @Get('support/tickets/:id')
  getSupportTicket(@Param('id', ParseUUIDPipe) id: string) {
    return this.supportService.getTicket(id);
  }

  @Post('support/tickets')
  @AdminAuditAction({
    actionCode: 'support_ticket.created',
    category: 'other',
    moduleCode: 'customer_support',
    summary: 'Support ticket created',
    targetType: 'support_ticket',
    targetResultKey: 'id',
  })
  createSupportTicket(
    @Req() request: AuthedRequest,
    @Body() body: CreateAdminSupportTicketDto,
  ) {
    return this.supportService.createTicket(request.authUser!.id, body);
  }

  @Post('support/tickets/:id/messages')
  @AdminAuditAction({
    actionCode: 'support_ticket.message_added',
    category: 'other',
    moduleCode: 'customer_support',
    summary: 'Support ticket message added',
    targetType: 'support_ticket',
    targetParam: 'id',
  })
  addSupportMessage(
    @Req() request: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateAdminSupportMessageDto,
  ) {
    return this.supportService.addMessage(request.authUser!.id, id, body);
  }

  @Patch('support/tickets/:id')
  @AdminAuditAction({
    actionCode: 'support_ticket.updated',
    category: 'other',
    moduleCode: 'customer_support',
    summary: 'Support ticket updated',
    targetType: 'support_ticket',
    targetParam: 'id',
  })
  updateSupportTicket(
    @Req() request: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateAdminSupportTicketDto,
  ) {
    return this.supportService.updateTicket(request.authUser!.id, id, body);
  }
}
