import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import { DEFAULT_CUSTOMER_TERMS_VERSION } from '../config/configuration';

@Injectable()
export class CustomerTermsService {
  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
    private readonly configService: ConfigService,
  ) {}

  getCurrentVersion(): string {
    return (
      this.configService.get<string>('customerTermsVersion') ??
      DEFAULT_CUSTOMER_TERMS_VERSION
    );
  }

  validateConsent(accepted: unknown, submittedVersion: unknown): string {
    if (accepted !== true) {
      throw new BadRequestException(
        'Terms and Conditions acceptance is required.',
      );
    }

    const currentVersion = this.getCurrentVersion();
    if (submittedVersion !== currentVersion) {
      throw new BadRequestException(
        'The Terms and Conditions version is no longer current. Review and accept the current terms.',
      );
    }

    return currentVersion;
  }

  async recordAcceptance(profileId: string, version: string): Promise<void> {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Unable to save Terms and Conditions acceptance.',
      );
    }

    const { error } = await this.adminClient
      .from('customer_terms_acceptances')
      .insert({
        profile_id: profileId,
        terms_version: version,
        accepted_at: new Date().toISOString(),
      });

    if (error) {
      throw new ServiceUnavailableException(
        'Unable to save Terms and Conditions acceptance. Registration was not completed.',
      );
    }
  }

  async listAcceptances(profileId: string): Promise<
    Array<{ id: number; termsVersion: string; acceptedAt: string }>
  > {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Unable to load Terms and Conditions acceptance history.',
      );
    }
    const { data, error } = await this.adminClient
      .from('customer_terms_acceptances')
      .select('id, terms_version, accepted_at')
      .eq('profile_id', profileId)
      .order('accepted_at', { ascending: false });
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load Terms and Conditions acceptance history.',
      );
    }
    return (data ?? []).map((row) => ({
      id: Number(row.id),
      termsVersion: row.terms_version,
      acceptedAt: row.accepted_at,
    }));
  }
}
