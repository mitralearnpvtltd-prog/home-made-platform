import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard, type AuthedRequest } from '../auth/auth.guard';
import {
  CustomerPermissionGuard,
  RequireCustomerPermission,
} from '../auth/customer-permission.guard';
import { CustomerAddressDto } from './dto/customer-address.dto';
import { CustomerAddressesService } from './customer-addresses.service';

const CUSTOMER_ADDRESS_PERMISSION = {
  requireCustomerRole: true,
  requireRolloutEnabled: true,
} as const;

@Controller('customer/addresses')
@UseGuards(AuthGuard, CustomerPermissionGuard)
export class CustomerAddressesController {
  constructor(
    private readonly customerAddresses: CustomerAddressesService,
  ) {}

  @Get()
  @RequireCustomerPermission(
    'customer_profile_management.manage_delivery_addresses',
    CUSTOMER_ADDRESS_PERMISSION,
  )
  list(@Req() request: AuthedRequest) {
    return this.customerAddresses.list(request.authUser!.id);
  }

  @Post()
  @RequireCustomerPermission(
    'customer_profile_management.manage_delivery_addresses',
    CUSTOMER_ADDRESS_PERMISSION,
  )
  create(
    @Req() request: AuthedRequest,
    @Body() body: CustomerAddressDto,
  ) {
    return this.customerAddresses.create(request.authUser!.id, body);
  }

  @Put(':addressId')
  @RequireCustomerPermission(
    'customer_profile_management.manage_delivery_addresses',
    CUSTOMER_ADDRESS_PERMISSION,
  )
  update(
    @Req() request: AuthedRequest,
    @Param('addressId', ParseUUIDPipe) addressId: string,
    @Body() body: CustomerAddressDto,
  ) {
    return this.customerAddresses.update(
      request.authUser!.id,
      addressId,
      body,
    );
  }

  @Delete(':addressId')
  @RequireCustomerPermission(
    'customer_profile_management.manage_delivery_addresses',
    CUSTOMER_ADDRESS_PERMISSION,
  )
  delete(
    @Req() request: AuthedRequest,
    @Param('addressId', ParseUUIDPipe) addressId: string,
  ) {
    return this.customerAddresses.delete(request.authUser!.id, addressId);
  }
}
