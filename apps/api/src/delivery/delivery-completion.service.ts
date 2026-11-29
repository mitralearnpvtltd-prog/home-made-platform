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

export type DeliveryCompletionResult = {
  orderId: string;
  assignmentId: string;
  status: 'completed';
  completedAt: string | null;
  completedBy: string | null;
  alreadyCompleted: boolean;
};

@Injectable()
export class DeliveryCompletionService {
  private readonly logger = new Logger(DeliveryCompletionService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async completeDelivery(
    orderId: string,
    actorProfileId: string,
  ): Promise<DeliveryCompletionResult> {
    if (!this.adminClient) {
      throw new ServiceUnavailableException('Delivery completion is unavailable.');
    }

    const { data, error } = await this.adminClient.rpc(
      'dt_complete_delivery_for_order',
      {
        p_order_id: orderId,
        p_actor_profile_id: actorProfileId,
      },
    );

    if (error) {
      if (error.code === 'P0002') {
        throw new NotFoundException('No active delivery assignment found.');
      }
      if (error.code === '42501') {
        throw new ForbiddenException('This delivery is not assigned to you.');
      }
      if (error.code === '23514' || error.code === '40001') {
        throw new ConflictException(error.message);
      }
      this.logger.error(`Rider delivery completion failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to complete this delivery.');
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      this.logger.error('Delivery completion RPC returned an invalid response.');
      throw new ServiceUnavailableException('Unable to complete this delivery.');
    }

    const result = data as Record<string, unknown>;
    if (
      result.order_id !== orderId ||
      typeof result.assignment_id !== 'string' ||
      result.status !== 'completed' ||
      typeof result.already_completed !== 'boolean' ||
      (result.completed_at !== null && typeof result.completed_at !== 'string') ||
      (result.completed_by !== null && typeof result.completed_by !== 'string')
    ) {
      this.logger.error('Delivery completion RPC returned an invalid response.');
      throw new ServiceUnavailableException('Unable to complete this delivery.');
    }

    return {
      orderId,
      assignmentId: result.assignment_id,
      status: 'completed',
      completedAt: result.completed_at,
      completedBy: result.completed_by,
      alreadyCompleted: result.already_completed,
    };
  }
}
