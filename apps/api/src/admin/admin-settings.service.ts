import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import {
  UpdateAdminAccountNameDto,
  UpdateAdminBusinessSettingsDto,
  UpdateAdminDeliveryPreferencesDto,
  UpdateAdminNotificationPreferencesDto,
} from './dto/admin-settings.dto';

const BUSINESS_SETTINGS_COLUMNS =
  'id,website_name,business_email,contact_number,business_address,updated_at';
const ACCOUNT_SETTINGS_COLUMNS = 'id,full_name,email,phone';
const NOTIFICATION_PREFERENCE_COLUMNS =
  'user_id,new_order_notifications,home_chef_updates,delivery_partner_updates,payment_updates,customer_updates,complaints_support,promotions,system_updates,updated_at';
const DELIVERY_PREFERENCE_COLUMNS =
  'user_id,in_app_notifications,desktop_browser_notifications,mobile_push_notifications,email_notifications,updated_at';

const DEFAULT_NOTIFICATION_PREFERENCES = {
  new_order_notifications: false,
  home_chef_updates: false,
  delivery_partner_updates: false,
  payment_updates: false,
  customer_updates: false,
  complaints_support: false,
  promotions: false,
  system_updates: false,
} as const;

const DEFAULT_DELIVERY_PREFERENCES = {
  in_app_notifications: false,
  desktop_browser_notifications: false,
  mobile_push_notifications: false,
  email_notifications: false,
} as const;

type PreferenceTable =
  | 'admin_notification_preferences'
  | 'admin_delivery_preferences';

type PreferenceRow = Record<string, unknown>;

function isRecord(value: unknown): value is PreferenceRow {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePreferenceRow(value: unknown): PreferenceRow {
  if (!isRecord(value)) {
    throw new ServiceUnavailableException(
      'Unable to load or save Admin Settings.',
    );
  }
  return value;
}

@Injectable()
export class AdminSettingsService {
  private readonly logger = new Logger(AdminSettingsService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async getGeneralSettings() {
    const client = this.requireAdminClient();
    const { data, error } = await client
      .from('admin_business_settings')
      .select(BUSINESS_SETTINGS_COLUMNS)
      .eq('id', 1)
      .maybeSingle();

    if (error) this.throwDatabaseError('load general settings', error);
    const row = data as Record<string, unknown> | null;
    return {
      websiteName: (row?.website_name as string | null | undefined) ?? null,
      businessEmail: (row?.business_email as string | null | undefined) ?? null,
      contactNumber: (row?.contact_number as string | null | undefined) ?? null,
      businessAddress:
        (row?.business_address as string | null | undefined) ?? null,
      updatedAt: (row?.updated_at as string | null | undefined) ?? null,
    };
  }

  async updateGeneralSettings(
    actorId: string,
    dto: UpdateAdminBusinessSettingsDto,
  ) {
    const patch: Record<string, string> = {};
    if (dto.websiteName !== undefined) patch.website_name = dto.websiteName;
    if (dto.businessEmail !== undefined) patch.business_email = dto.businessEmail;
    if (dto.contactNumber !== undefined) patch.contact_number = dto.contactNumber;
    if (dto.businessAddress !== undefined) {
      patch.business_address = dto.businessAddress;
    }
    this.assertNonEmptyPatch(patch);

    const client = this.requireAdminClient();
    const { data: updated, error: updateError } = await client
      .from('admin_business_settings')
      .update({ ...patch, updated_by: actorId })
      .eq('id', 1)
      .select(BUSINESS_SETTINGS_COLUMNS)
      .maybeSingle();

    if (updateError) {
      this.throwDatabaseError('update general settings', updateError);
    }
    if (updated) return this.mapBusinessSettings(updated);

    const { data: inserted, error: insertError } = await client
      .from('admin_business_settings')
      .insert({ id: 1, ...patch, updated_by: actorId })
      .select(BUSINESS_SETTINGS_COLUMNS)
      .single();
    if (insertError) {
      this.throwDatabaseError('initialize general settings', insertError);
    }
    return this.mapBusinessSettings(inserted);
  }

  async getAccountSettings(userId: string) {
    const client = this.requireAdminClient();
    const { data, error } = await client
      .from('profiles')
      .select(ACCOUNT_SETTINGS_COLUMNS)
      .eq('id', userId)
      .maybeSingle();

    if (error) this.throwDatabaseError('load Admin account settings', error);
    if (!data) throw new NotFoundException('Admin profile was not found.');
    return this.mapAccountSettings(data);
  }

  async updateAccountName(userId: string, dto: UpdateAdminAccountNameDto) {
    const client = this.requireAdminClient();
    const { data, error } = await client
      .from('profiles')
      .update({ full_name: dto.fullName })
      .eq('id', userId)
      .select(ACCOUNT_SETTINGS_COLUMNS)
      .maybeSingle();

    if (error) this.throwDatabaseError('update Admin account name', error);
    if (!data) throw new NotFoundException('Admin profile was not found.');
    return this.mapAccountSettings(data);
  }

  async getNotificationPreferences(userId: string) {
    const row = await this.getPreferenceRow(
      'admin_notification_preferences',
      userId,
      NOTIFICATION_PREFERENCE_COLUMNS,
    );
    return {
      newOrderNotifications:
        (row.new_order_notifications as boolean | undefined) ?? false,
      homeChefUpdates: (row.home_chef_updates as boolean | undefined) ?? false,
      deliveryPartnerUpdates:
        (row.delivery_partner_updates as boolean | undefined) ?? false,
      paymentUpdates: (row.payment_updates as boolean | undefined) ?? false,
      customerUpdates: (row.customer_updates as boolean | undefined) ?? false,
      complaintsSupport:
        (row.complaints_support as boolean | undefined) ?? false,
      promotions: (row.promotions as boolean | undefined) ?? false,
      systemUpdates: (row.system_updates as boolean | undefined) ?? false,
      updatedAt: row.updated_at ?? null,
    };
  }

  async updateNotificationPreferences(
    userId: string,
    dto: UpdateAdminNotificationPreferencesDto,
  ) {
    const patch: Record<string, boolean> = {};
    if (dto.newOrderNotifications !== undefined) {
      patch.new_order_notifications = dto.newOrderNotifications;
    }
    if (dto.homeChefUpdates !== undefined) {
      patch.home_chef_updates = dto.homeChefUpdates;
    }
    if (dto.deliveryPartnerUpdates !== undefined) {
      patch.delivery_partner_updates = dto.deliveryPartnerUpdates;
    }
    if (dto.paymentUpdates !== undefined) {
      patch.payment_updates = dto.paymentUpdates;
    }
    if (dto.customerUpdates !== undefined) {
      patch.customer_updates = dto.customerUpdates;
    }
    if (dto.complaintsSupport !== undefined) {
      patch.complaints_support = dto.complaintsSupport;
    }
    if (dto.promotions !== undefined) patch.promotions = dto.promotions;
    if (dto.systemUpdates !== undefined) {
      patch.system_updates = dto.systemUpdates;
    }
    this.assertNonEmptyPatch(patch);

    const row = await this.updatePreferenceRow(
      'admin_notification_preferences',
      userId,
      patch,
      DEFAULT_NOTIFICATION_PREFERENCES,
      NOTIFICATION_PREFERENCE_COLUMNS,
    );
    return this.mapNotificationPreferences(row);
  }

  async getDeliveryPreferences(userId: string) {
    const row = await this.getPreferenceRow(
      'admin_delivery_preferences',
      userId,
      DELIVERY_PREFERENCE_COLUMNS,
    );
    return this.mapDeliveryPreferences(row);
  }

  async updateDeliveryPreferences(
    userId: string,
    dto: UpdateAdminDeliveryPreferencesDto,
  ) {
    const patch: Record<string, boolean> = {};
    if (dto.inAppNotifications !== undefined) {
      patch.in_app_notifications = dto.inAppNotifications;
    }
    if (dto.desktopBrowserNotifications !== undefined) {
      patch.desktop_browser_notifications = dto.desktopBrowserNotifications;
    }
    if (dto.mobilePushNotifications !== undefined) {
      patch.mobile_push_notifications = dto.mobilePushNotifications;
    }
    if (dto.emailNotifications !== undefined) {
      patch.email_notifications = dto.emailNotifications;
    }
    this.assertNonEmptyPatch(patch);

    const row = await this.updatePreferenceRow(
      'admin_delivery_preferences',
      userId,
      patch,
      DEFAULT_DELIVERY_PREFERENCES,
      DELIVERY_PREFERENCE_COLUMNS,
    );
    return this.mapDeliveryPreferences(row);
  }

  private async getPreferenceRow(
    table: PreferenceTable,
    userId: string,
    columns: string,
  ): Promise<PreferenceRow> {
    const client = this.requireAdminClient();
    const { data, error } = await client
      .from(table)
      .select(columns)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) this.throwDatabaseError('load Admin preferences', error);
    return (data as PreferenceRow | null) ?? {};
  }

  private async updatePreferenceRow(
    table: PreferenceTable,
    userId: string,
    patch: Record<string, boolean>,
    defaults: Record<string, boolean>,
    columns: string,
  ): Promise<PreferenceRow> {
    const client = this.requireAdminClient();
    const updated = await client
      .from(table)
      .update(patch)
      .eq('user_id', userId)
      .select(columns)
      .maybeSingle();
    if (updated.error) {
      this.throwDatabaseError('update Admin preferences', updated.error);
    }
    if (updated.data) return parsePreferenceRow(updated.data);

    const inserted = await client
      .from(table)
      .insert({ user_id: userId, ...defaults, ...patch })
      .select(columns)
      .single();
    if (!inserted.error) return parsePreferenceRow(inserted.data);

    if (inserted.error.code === '23505') {
      const retried = await client
        .from(table)
        .update(patch)
        .eq('user_id', userId)
        .select(columns)
        .maybeSingle();
      if (retried.error) {
        this.throwDatabaseError('update Admin preferences', retried.error);
      }
      if (retried.data) return parsePreferenceRow(retried.data);
    }

    this.throwDatabaseError('save Admin preferences', inserted.error);
  }

  private mapBusinessSettings(value: unknown) {
    const row = value as Record<string, unknown>;
    return {
      websiteName: (row.website_name as string | null | undefined) ?? null,
      businessEmail: (row.business_email as string | null | undefined) ?? null,
      contactNumber: (row.contact_number as string | null | undefined) ?? null,
      businessAddress:
        (row.business_address as string | null | undefined) ?? null,
      updatedAt: (row.updated_at as string | null | undefined) ?? null,
    };
  }

  private mapAccountSettings(value: unknown) {
    const row = value as Record<string, unknown>;
    return {
      id: row.id as string,
      fullName: (row.full_name as string | null | undefined) ?? null,
      email: (row.email as string | null | undefined) ?? null,
      mobileNumber: (row.phone as string | null | undefined) ?? null,
    };
  }

  private mapNotificationPreferences(row: PreferenceRow) {
    return {
      newOrderNotifications:
        (row.new_order_notifications as boolean | undefined) ?? false,
      homeChefUpdates: (row.home_chef_updates as boolean | undefined) ?? false,
      deliveryPartnerUpdates:
        (row.delivery_partner_updates as boolean | undefined) ?? false,
      paymentUpdates: (row.payment_updates as boolean | undefined) ?? false,
      customerUpdates: (row.customer_updates as boolean | undefined) ?? false,
      complaintsSupport:
        (row.complaints_support as boolean | undefined) ?? false,
      promotions: (row.promotions as boolean | undefined) ?? false,
      systemUpdates: (row.system_updates as boolean | undefined) ?? false,
      updatedAt: (row.updated_at as string | null | undefined) ?? null,
    };
  }

  private mapDeliveryPreferences(row: PreferenceRow) {
    return {
      inAppNotifications: row.in_app_notifications as boolean | undefined ?? false,
      desktopBrowserNotifications:
        row.desktop_browser_notifications as boolean | undefined ?? false,
      mobilePushNotifications:
        row.mobile_push_notifications as boolean | undefined ?? false,
      emailNotifications: row.email_notifications as boolean | undefined ?? false,
      updatedAt: (row.updated_at as string | null | undefined) ?? null,
    };
  }

  private assertNonEmptyPatch(patch: Record<string, unknown>) {
    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('At least one setting must be provided.');
    }
  }

  private requireAdminClient(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin Settings storage is unavailable.',
      );
    }
    return this.adminClient;
  }

  private throwDatabaseError(
    operation: string,
    error: { code?: string },
  ): never {
    this.logger.error(
      `Admin Settings ${operation} failed code=${error.code ?? 'unknown'}`,
    );
    throw new ServiceUnavailableException(
      'Unable to save or load Admin Settings.',
    );
  }
}
