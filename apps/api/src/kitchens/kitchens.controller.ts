import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  CustomerPermissionGuard,
  RequireCustomerPermission,
} from '../auth/customer-permission.guard';
import { OptionalAuthGuard } from '../auth/optional-auth.guard';
import { KitchensService } from './kitchens.service';

@Controller('kitchens')
export class KitchensController {
  constructor(private readonly kitchensService: KitchensService) {}

  @Get()
  @UseGuards(OptionalAuthGuard, CustomerPermissionGuard)
  @RequireCustomerPermission('customer_orders.browse_kitchens', {
    accessMode: 'public',
  })
  list() {
    return this.kitchensService.list();
  }
}
