import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AdminSettingsService } from './admin-settings.service';

type MockResult = {
  data: unknown;
  error: { code?: string } | null;
};

function createService(results: MockResult[]) {
  const calls: Array<{
    table: string;
    operation: string;
    args: unknown[];
  }> = [];
  const from = jest.fn((table: string) => {
    const builder: Record<string, jest.Mock> = {};
    for (const operation of ['select', 'eq', 'update', 'insert']) {
      builder[operation] = jest.fn((...args: unknown[]) => {
        calls.push({ table, operation, args });
        return builder;
      });
    }
    builder.maybeSingle = jest.fn(async () => results.shift()!);
    builder.single = jest.fn(async () => results.shift()!);
    return builder;
  });
  const service = new AdminSettingsService(
    { from } as unknown as SupabaseClient,
  );
  return { service, calls, from };
}

describe('AdminSettingsService', () => {
  it('loads general settings from the singleton row', async () => {
    const { service, calls, from } = createService([
      {
        data: {
          id: 1,
          website_name: 'Aahaa',
          business_email: 'hello@example.com',
          contact_number: '+919876543210',
          business_address: 'Main Street',
          updated_at: '2026-11-28T10:00:00.000Z',
        },
        error: null,
      },
    ]);

    await expect(service.getGeneralSettings()).resolves.toMatchObject({
      websiteName: 'Aahaa',
      businessEmail: 'hello@example.com',
      contactNumber: '+919876543210',
      businessAddress: 'Main Street',
    });
    expect(from).toHaveBeenCalledWith('admin_business_settings');
    expect(calls).toContainEqual({
      table: 'admin_business_settings',
      operation: 'eq',
      args: ['id', 1],
    });
  });

  it('updates only supplied general settings on the singleton row', async () => {
    const { service, calls } = createService([
      {
        data: {
          id: 1,
          website_name: 'New Name',
          business_email: null,
          contact_number: null,
          business_address: null,
          updated_at: null,
        },
        error: null,
      },
    ]);

    await service.updateGeneralSettings('admin-id', {
      websiteName: 'New Name',
    });

    expect(calls).toContainEqual({
      table: 'admin_business_settings',
      operation: 'update',
      args: [{ website_name: 'New Name', updated_by: 'admin-id' }],
    });
    expect(calls).toContainEqual({
      table: 'admin_business_settings',
      operation: 'eq',
      args: ['id', 1],
    });
    expect(calls.some((call) => call.operation === 'insert')).toBe(false);
  });

  it('initializes the singleton row when the migration seed row is absent', async () => {
    const { service, calls } = createService([
      { data: null, error: null },
      {
        data: {
          id: 1,
          website_name: 'New Name',
          business_email: null,
          contact_number: null,
          business_address: null,
        },
        error: null,
      },
    ]);

    await service.updateGeneralSettings('admin-id', {
      websiteName: 'New Name',
    });
    expect(calls).toContainEqual({
      table: 'admin_business_settings',
      operation: 'insert',
      args: [{ id: 1, website_name: 'New Name', updated_by: 'admin-id' }],
    });
  });

  it('saves preference defaults when creating an Admin preference row', async () => {
    const { service, calls, from } = createService([
      { data: null, error: null },
      {
        data: {
          user_id: 'admin-id',
          new_order_notifications: false,
          home_chef_updates: false,
          delivery_partner_updates: false,
          payment_updates: false,
          customer_updates: false,
          complaints_support: false,
          promotions: true,
          system_updates: false,
          updated_at: null,
        },
        error: null,
      },
    ]);

    await expect(
      service.updateNotificationPreferences('admin-id', { promotions: true }),
    ).resolves.toMatchObject({ promotions: true });

    expect(from).toHaveBeenCalledWith('admin_notification_preferences');
    expect(calls).toContainEqual({
      table: 'admin_notification_preferences',
      operation: 'insert',
      args: [
        {
          user_id: 'admin-id',
          new_order_notifications: false,
          home_chef_updates: false,
          delivery_partner_updates: false,
          payment_updates: false,
          customer_updates: false,
          complaints_support: false,
          promotions: true,
          system_updates: false,
        },
      ],
    });
  });

  it('maps database failures to a safe service-unavailable error', async () => {
    const { service } = createService([
      { data: null, error: { code: 'XX000' } },
    ]);

    await expect(service.getGeneralSettings()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('does not insert or update when the request contains no settings', async () => {
    const { service, calls } = createService([]);

    await expect(
      service.updateGeneralSettings('admin-id', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.updateDeliveryPreferences('admin-id', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).toHaveLength(0);
  });

  it('returns not found when the authenticated Admin profile is missing', async () => {
    const { service } = createService([{ data: null, error: null }]);

    await expect(service.getAccountSettings('admin-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
