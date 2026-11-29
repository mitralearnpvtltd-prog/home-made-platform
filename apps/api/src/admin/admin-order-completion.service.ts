import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';

export type AdminOrderCompletionResult = {
  orderId: string;
  status: 'completed';
  completedAt: string | null;
  completedBy: string | null;
  alreadyCompleted: boolean;
};

@Injectable()
export class AdminOrderCompletionService {
  private readonly logger = new Logger(AdminOrderCompletionService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async completeOrder(
    orderId: string,
    actorProfileId: string,
  ): Promise<AdminOrderCompletionResult> {
    if (!this.adminClient) {
      throw new ServiceUnavailableException('Admin order completion is unavailable.');
    }

    const { data, error } = await this.adminClient.rpc('admin_complete_order', {
      p_order_id: orderId,
      p_actor_profile_id: actorProfileId,
    });

    if (error) {
      if (error.code === 'P0002') {
        throw new NotFoundException('Order not found.');
      }
      if (error.code === '42501') {
        throw new ForbiddenException('Administrator authorization required.');
      }
      if (error.code === '23514') {
        throw new ConflictException(error.message);
      }
      this.logger.error(`Admin order completion failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to complete this order.');
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      this.logger.error('Admin order completion RPC returned an invalid response.');
      throw new ServiceUnavailableException('Unable to complete this order.');
    }

    const result = data as Record<string, unknown>;
    if (
      result.order_id !== orderId ||
      result.status !== 'completed' ||
      typeof result.already_completed !== 'boolean' ||
      (result.completed_at !== null && typeof result.completed_at !== 'string') ||
      (result.completed_by !== null && typeof result.completed_by !== 'string')
    ) {
      this.logger.error('Admin order completion RPC returned an invalid response.');
      throw new ServiceUnavailableException('Unable to complete this order.');
    }

    return {
      orderId,
      status: 'completed',
      completedAt: result.completed_at,
      completedBy: result.completed_by,
      alreadyCompleted: result.already_completed,
    };
  }
}
