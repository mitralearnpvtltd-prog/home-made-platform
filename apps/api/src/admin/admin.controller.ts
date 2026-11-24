import {
  BadRequestException,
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
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import { AdminAnalyticsService } from './admin-analytics.service';
import { AdminBusRoutesService } from './admin-bus-routes.service';
import { AdminFinanceService } from './admin-finance.service';
import { AdminFoodMenuService } from './admin-food-menu.service';
import { AdminSupportService } from './admin-support.service';
import { AdminService } from './admin.service';
import { KITCHEN_PHOTO_MAX_BYTES } from './admin-kitchen-photos.constants';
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
import { ListAdminOrdersQueryDto } from './dto/list-admin-orders.query.dto';
import {
  ListAdminSupportAdminsQueryDto,
  ListAdminSupportLocationsQueryDto,
  ListAdminSupportTicketsQueryDto,
  ListAdminSupportUsersQueryDto,
} from './dto/list-admin-support.query.dto';
import { ListAdminTripsQueryDto } from './dto/list-admin-trips.query.dto';
import { UpdateAdminFoodItemDto } from './dto/update-admin-food-item.dto';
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
@UseGuards(AuthGuard, AdminGuard)
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly busRoutesService: AdminBusRoutesService,
    private readonly financeService: AdminFinanceService,
    private readonly foodMenuService: AdminFoodMenuService,
    private readonly analyticsService: AdminAnalyticsService,
    private readonly supportService: AdminSupportService,
  ) {}

  @Get('session')
  session(@Req() request: AuthedRequest) {
    return this.adminService.getSession(
      request.authUser!.id,
      request.authUser!.accessToken,
    );
  }

  @Get('dashboard')
  dashboard() {
    return this.adminService.getDashboard();
  }

  /** Read-only paginated registered kitchens/chefs for administrators. */
  @Get('kitchens')
  listKitchens(@Query() query: ListAdminKitchensQueryDto) {
    return this.adminService.listKitchens(query);
  }

  /**
   * Upload a kitchen/cook photo to the existing public kitchen-photos bucket.
   * Multipart field name: file. AuthGuard + AdminGuard (controller-level).
   */
  @Post('kitchens/upload-photo')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: KITCHEN_PHOTO_MAX_BYTES, files: 1 },
      fileFilter: (_req, file, callback) => {
        const mime = file.mimetype?.toLowerCase() ?? '';
        if (
          mime !== 'image/jpeg' &&
          mime !== 'image/png' &&
          mime !== 'image/webp'
        ) {
          callback(
            new BadRequestException(
              'Unsupported image type. Upload a JPEG, PNG, or WebP file.',
            ),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  uploadKitchenPhoto(@UploadedFile() file?: Express.Multer.File) {
    return this.adminService.uploadKitchenPhoto(file);
  }

  /**
   * Create a catalogue home chef (cook + kitchen). Appears on public GET /kitchens.
   * Does not create an auth login; account_id stays null until linked later.
   */
  @Post('kitchens')
  createKitchen(@Body() body: CreateAdminKitchenDto) {
    return this.adminService.createKitchen(body);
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
  createBusRoute(@Body() body: CreateAdminBusRouteDto) {
    return this.busRoutesService.createRoute(body);
  }

  @Patch('bus-routes/:id')
  updateBusRoute(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateAdminBusRouteDto,
  ) {
    return this.busRoutesService.updateRoute(id, body);
  }

  @Post('bus-routes/:id/activate')
  activateBusRoute(@Param('id', ParseUUIDPipe) id: string) {
    return this.busRoutesService.setRouteStatus(id, 'active');
  }

  @Post('bus-routes/:id/deactivate')
  deactivateBusRoute(@Param('id', ParseUUIDPipe) id: string) {
    return this.busRoutesService.setRouteStatus(id, 'inactive');
  }

  @Delete('bus-routes/:id')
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
  updateFoodItem(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateAdminFoodItemDto,
  ) {
    return this.foodMenuService.updateItem(id, body);
  }

  @Post('food-menu/items/:id/out-of-stock')
  markFoodOutOfStock(@Param('id', ParseUUIDPipe) id: string) {
    return this.foodMenuService.setAvailability(id, false);
  }

  @Post('food-menu/items/:id/restore')
  restoreFoodAvailability(@Param('id', ParseUUIDPipe) id: string) {
    return this.foodMenuService.setAvailability(id, true);
  }

  @Delete('food-menu/items/:id')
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
  createSupportTicket(
    @Req() request: AuthedRequest,
    @Body() body: CreateAdminSupportTicketDto,
  ) {
    return this.supportService.createTicket(request.authUser!.id, body);
  }

  @Post('support/tickets/:id/messages')
  addSupportMessage(
    @Req() request: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CreateAdminSupportMessageDto,
  ) {
    return this.supportService.addMessage(request.authUser!.id, id, body);
  }

  @Patch('support/tickets/:id')
  updateSupportTicket(
    @Req() request: AuthedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateAdminSupportTicketDto,
  ) {
    return this.supportService.updateTicket(request.authUser!.id, id, body);
  }
}
