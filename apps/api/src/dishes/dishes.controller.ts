import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import {
  CustomerPermissionGuard,
  RequireCustomerPermission,
} from '../auth/customer-permission.guard';
import { OptionalAuthGuard } from '../auth/optional-auth.guard';
import { DishesService } from './dishes.service';

@Controller('kitchens/:kitchenId/dishes')
export class DishesController {
  constructor(private readonly dishesService: DishesService) {}

  @Get()
  @UseGuards(OptionalAuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.view_food_menu', {
    accessMode: 'public',
  })
  list(@Param('kitchenId', ParseUUIDPipe) kitchenId: string) {
    return this.dishesService.listByKitchen(kitchenId);
  }

  @Get(':code')
  @UseGuards(OptionalAuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.view_food_menu', {
    accessMode: 'public',
  })
  getOne(
    @Param('kitchenId', ParseUUIDPipe) kitchenId: string,
    @Param('code') code: string,
  ) {
    return this.dishesService.getByKitchenAndCode(kitchenId, code);
  }
}
