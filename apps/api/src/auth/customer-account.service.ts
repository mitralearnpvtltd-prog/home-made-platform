import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';

export type CustomerAccountStatus = {
  status: 'active' | 'deactivated';
  deactivatedAt: string | null;
};

@Injectable()
export class CustomerAccountService {
  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly admin: SupabaseClient | null,
  ) {}

  async getStatus(profileId: string): Promise<CustomerAccountStatus> {
    const { data, error } = await this.requireAdmin()
      .from('customer_account_deactivations')
      .select('deactivated_at')
      .eq('profile_id', profileId)
      .maybeSingle();
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load Customer account status.',
      );
    }
    const deactivatedAt =
      typeof data?.deactivated_at === 'string'
        ? data.deactivated_at
        : null;
    return {
      status: deactivatedAt ? 'deactivated' : 'active',
      deactivatedAt,
    };
  }

  async setStatus(
    profileId: string,
    action: 'deactivate' | 'reactivate',
  ): Promise<CustomerAccountStatus> {
    const current = await this.getStatus(profileId);
    if (action === 'deactivate' && current.deactivatedAt) return current;
    if (action === 'reactivate' && !current.deactivatedAt) return current;

    const client = this.requireAdmin();
    if (action === 'deactivate') {
      const deactivatedAt = new Date().toISOString();
      const { error } = await client
        .from('customer_account_deactivations')
        .upsert(
          { profile_id: profileId, deactivated_at: deactivatedAt },
          { onConflict: 'profile_id' },
        );
      if (error) {
        throw new ServiceUnavailableException(
          'Unable to update Customer account status.',
        );
      }
      return { status: 'deactivated', deactivatedAt };
    }

    const { error } = await client
      .from('customer_account_deactivations')
      .delete()
      .eq('profile_id', profileId);
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to update Customer account status.',
      );
    }
    return { status: 'active', deactivatedAt: null };
  }

  private requireAdmin(): SupabaseClient {
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Customer account management is unavailable.',
      );
    }
    return this.admin;
  }
}
