import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import {
  CustomerPermissionGuard,
  RequireCustomerPermission,
} from '../auth/customer-permission.guard';
import { CreateOrderDto } from './dto/create-order.dto';
import { OrdersService } from './orders.service';

const CUSTOMER_ORDER_HISTORY_PERMISSION = {
  requireCustomerRole: true,
  requireRolloutEnabled: true,
} as const;

@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.place_orders')
  createOrder(@Req() request: AuthedRequest, @Body() body: CreateOrderDto) {
    return this.ordersService.createOrder(request.authUser!.id, body);
  }

  @Get()
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.view_own_orders')
  listOrders(@Req() request: AuthedRequest) {
    return this.ordersService.listOrders(request.authUser!.id);
  }

  @Get('history')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission(
    'customer_orders.view_order_history',
    CUSTOMER_ORDER_HISTORY_PERMISSION,
  )
  listOrderHistory(@Req() request: AuthedRequest) {
    return this.ordersService.listOrderHistory(request.authUser!.id);
  }

  @Post(':orderId/reorder')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission(
    'customer_orders.reorder',
    CUSTOMER_ORDER_HISTORY_PERMISSION,
  )
  reorder(
    @Req() request: AuthedRequest,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.ordersService.reorder(request.authUser!.id, orderId);
  }

  /** Live partner GPS for the customer's own order (active session + fresh fix only). */
  @Get(':orderId/delivery-location')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.track_own_orders')
  getDeliveryLocation(
    @Req() request: AuthedRequest,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.ordersService.getDeliveryLocation(
      request.authUser!.id,
      orderId,
    );
  }

  @Get(':orderId')
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.view_own_orders')
  getOrder(
    @Req() request: AuthedRequest,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.ordersService.getOrder(request.authUser!.id, orderId);
  }

  @Delete(':orderId')
  @HttpCode(200)
  @UseGuards(AuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.cancel_own_orders')
  deleteOrder(
    @Req() request: AuthedRequest,
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ) {
    return this.ordersService.deleteOrder(request.authUser!.id, orderId);
  }
}
