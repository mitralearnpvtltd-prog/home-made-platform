import { NotFoundException } from '@nestjs/common';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import { CustomerAddressesService } from './customer-addresses.service';

const addressRow = {
  id: 'address-1',
  address_label: 'Home',
  recipient_name: 'Customer One',
  recipient_phone: '+919876543210',
  address_line1: '12 Main Road',
  address_line2: null,
  city: 'Chennai',
  state: 'Tamil Nadu',
  postal_code: '600001',
  delivery_instructions: null,
  is_default: true,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

const addressDto = {
  recipientName: 'Customer One',
  recipientPhone: '+919876543210',
  addressLine1: '12 Main Road',
  city: 'Chennai',
  state: 'Tamil Nadu',
  postalCode: '600001',
  isDefault: true,
};

describe('CustomerAddressesService', () => {
  it('scopes address reads to the authenticated profile', async () => {
    const calls: unknown[][] = [];
    const query: Record<string, jest.Mock> = {};
    query.select = jest.fn().mockReturnValue(query);
    query.eq = jest.fn((...args: unknown[]) => {
      calls.push(args);
      return query;
    });
    query.order = jest.fn().mockReturnValue(query);
    query.then = jest.fn((resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [addressRow], error: null }).then(resolve),
    );
    const admin = { from: jest.fn(() => query) };
    const service = new CustomerAddressesService(admin as never);

    await expect(service.list('customer-a')).resolves.toMatchObject([
      { id: 'address-1', addressLabel: 'Home' },
    ]);
    expect(admin.from).toHaveBeenCalledWith('customer_delivery_addresses');
    expect(calls).toContainEqual(['profile_id', 'customer-a']);
  });

  it('passes the verified owner id to the owner-checked save RPC', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: addressRow, error: null });
    const service = new CustomerAddressesService({ rpc } as never);

    await expect(service.update('customer-a', 'address-other', addressDto))
      .resolves.toMatchObject({ id: 'address-1' });
    expect(rpc).toHaveBeenCalledWith(
      'customer_save_delivery_address',
      expect.objectContaining({
        p_profile_id: 'customer-a',
        p_address_id: 'address-other',
      }),
    );
  });

  it('does not disclose or delete another profile address when the owner RPC returns false', async () => {
    const rpc = jest.fn().mockResolvedValue({ data: false, error: null });
    const service = new CustomerAddressesService({ rpc } as never);

    await expect(service.delete('customer-a', 'address-other')).rejects
      .toBeInstanceOf(NotFoundException);
    expect(rpc).toHaveBeenCalledWith('customer_delete_delivery_address', {
      p_profile_id: 'customer-a',
      p_address_id: 'address-other',
    });
  });
});
