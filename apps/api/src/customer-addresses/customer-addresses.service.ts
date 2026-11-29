import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type { CustomerAddressDto } from './dto/customer-address.dto';

export type CustomerDeliveryAddress = {
  id: string;
  addressLabel: string;
  recipientName: string;
  recipientPhone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string;
  state: string;
  postalCode: string;
  deliveryInstructions: string | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
};

type AddressRow = {
  id: string;
  address_label: string;
  recipient_name: string;
  recipient_phone: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  state: string;
  postal_code: string;
  delivery_instructions: string | null;
  is_default: boolean;
  created_at: string;
  updated_at: string;
};

@Injectable()
export class CustomerAddressesService {
  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly admin: SupabaseClient | null,
  ) {}

  async list(profileId: string): Promise<CustomerDeliveryAddress[]> {
    const { data, error } = await this.requireAdmin()
      .from('customer_delivery_addresses')
      .select(
        'id, address_label, recipient_name, recipient_phone, address_line1, address_line2, city, state, postal_code, delivery_instructions, is_default, created_at, updated_at',
      )
      .eq('profile_id', profileId)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: false });
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load delivery addresses.',
      );
    }
    return ((data ?? []) as AddressRow[]).map((row) => this.toDto(row));
  }

  async create(
    profileId: string,
    dto: CustomerAddressDto,
  ): Promise<CustomerDeliveryAddress> {
    return this.save(profileId, null, dto);
  }

  async update(
    profileId: string,
    addressId: string,
    dto: CustomerAddressDto,
  ): Promise<CustomerDeliveryAddress> {
    return this.save(profileId, addressId, dto);
  }

  async delete(profileId: string, addressId: string): Promise<void> {
    const { data, error } = await this.requireAdmin().rpc(
      'customer_delete_delivery_address',
      { p_profile_id: profileId, p_address_id: addressId },
    );
    if (error) this.throwRpcError(error);
    if (data !== true) throw new NotFoundException('Delivery address not found.');
  }

  private async save(
    profileId: string,
    addressId: string | null,
    dto: CustomerAddressDto,
  ): Promise<CustomerDeliveryAddress> {
    const { data, error } = await this.requireAdmin().rpc(
      'customer_save_delivery_address',
      {
        p_profile_id: profileId,
        p_address_id: addressId,
        p_address_label: dto.addressLabel?.trim() || 'Home',
        p_recipient_name: dto.recipientName.trim(),
        p_recipient_phone: dto.recipientPhone.trim(),
        p_address_line1: dto.addressLine1.trim(),
        p_address_line2: dto.addressLine2?.trim() || null,
        p_city: dto.city.trim(),
        p_state: dto.state.trim(),
        p_postal_code: dto.postalCode.trim(),
        p_delivery_instructions: dto.deliveryInstructions?.trim() || null,
        p_is_default: dto.isDefault ?? false,
      },
    );
    if (error) this.throwRpcError(error);
    if (!data || typeof data !== 'object') {
      throw new InternalServerErrorException(
        'Delivery address save returned no result.',
      );
    }
    return this.toDto(data as AddressRow);
  }

  private toDto(row: AddressRow): CustomerDeliveryAddress {
    return {
      id: row.id,
      addressLabel: row.address_label,
      recipientName: row.recipient_name,
      recipientPhone: row.recipient_phone,
      addressLine1: row.address_line1,
      addressLine2: row.address_line2,
      city: row.city,
      state: row.state,
      postalCode: row.postal_code,
      deliveryInstructions: row.delivery_instructions,
      isDefault: row.is_default,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private requireAdmin(): SupabaseClient {
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Delivery address persistence is unavailable.',
      );
    }
    return this.admin;
  }

  private throwRpcError(error: { code?: string; message: string }): never {
    if (error.code === 'P0002') {
      throw new NotFoundException('Delivery address not found.');
    }
    if (error.code === '22023' || error.code === '23514') {
      throw new BadRequestException('Delivery address is invalid.');
    }
    if (
      /does not exist|function .*customer_(save|delete)_delivery_address/i.test(
        error.message,
      )
    ) {
      throw new ServiceUnavailableException(
        'Customer delivery address storage is not ready.',
      );
    }
    throw new ServiceUnavailableException(
      'Unable to save delivery address.',
    );
  }
}
