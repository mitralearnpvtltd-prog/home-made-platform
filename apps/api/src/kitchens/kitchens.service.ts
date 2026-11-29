import {
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../supabase/supabase.constants';
import type { KitchenListItem, KitchenQueryRow } from './kitchens.types';

const KITCHEN_SELECT = `
  id,
  name,
  tagline,
  food_categories,
  availability_start,
  availability_end,
  is_active,
  cook:cooks!inner (
    id,
    blurb,
    offer_label,
    offer_type,
    from_price,
    photo_url,
    has_menu,
    is_verified,
    is_vegetarian,
    rating,
    admin_rating,
    review_count
  )
`;

const LEGACY_KITCHEN_SELECT = `
  id,
  name,
  tagline,
  cook:cooks!inner (
    id,
    blurb,
    offer_label,
    offer_type,
    from_price,
    photo_url,
    has_menu,
    is_verified,
    is_vegetarian,
    rating,
    review_count
  )
`;

const LEGACY_KITCHEN_WITH_ACTIVE_SELECT = `
  id,
  name,
  tagline,
  is_active,
  cook:cooks!inner (
    id,
    blurb,
    offer_label,
    offer_type,
    from_price,
    photo_url,
    has_menu,
    is_verified,
    is_vegetarian,
    rating,
    review_count
  )
`;

function isMissingKitchenWorkflowColumnError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  const message = String(error?.message ?? '').toLowerCase();
  return (
    (String(error?.code ?? '') === '42703' ||
      String(error?.code ?? '') === 'PGRST204' ||
      message.includes('does not exist') ||
      message.includes('schema cache')) &&
    [
      'food_categories',
      'availability_start',
      'availability_end',
      'is_active',
      'archived_at',
      'admin_rating',
    ].some(
      (col) => message.includes(col),
    )
  );
}

function isMissingKitchenActiveColumnError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  const message = String(error?.message ?? '').toLowerCase();
  return (
    isMissingKitchenWorkflowColumnError(error) &&
    message.includes('is_active')
  );
}

@Injectable()
export class KitchensService {
  private readonly logger = new Logger(KitchensService.name);

  constructor(
    @Inject(SUPABASE_CLIENT)
    private readonly supabase: SupabaseClient | null,
  ) {}

  async list(): Promise<KitchenListItem[]> {
    if (!this.supabase) {
      throw new ServiceUnavailableException(
        'Kitchen listing is unavailable because Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY on the API.',
      );
    }

    const primary = await this.supabase
      .from('kitchens')
      .select(KITCHEN_SELECT)
      .eq('is_active', true)
      .order('created_at', { ascending: true });

    if (!primary.error) {
      return ((primary.data ?? []) as unknown as KitchenQueryRow[]).map((row) => this.mapRow(row));
    }

    if (!isMissingKitchenWorkflowColumnError(primary.error)) {
      this.logger.error(`Kitchen listing failed: ${primary.error.message}`);
      if (/permission denied|42501/i.test(primary.error.message)) {
        throw new ServiceUnavailableException(
          'Kitchen catalogue is not readable. Ensure cooks/kitchens SELECT policies and grants are applied.',
        );
      }
      throw new InternalServerErrorException(
        'Failed to list kitchens. Please try again.',
      );
    }

    this.logger.warn(
      'Kitchens workflow columns missing; falling back to legacy public kitchen select.',
    );
    const legacyWithActive = await this.supabase
      .from('kitchens')
      .select(LEGACY_KITCHEN_WITH_ACTIVE_SELECT)
      .eq('is_active', true)
      .order('created_at', { ascending: true });

    let legacyData: unknown = legacyWithActive.data;
    if (legacyWithActive.error && isMissingKitchenActiveColumnError(legacyWithActive.error)) {
      this.logger.warn(
        'Kitchen active status column missing; using the pre-workflow public kitchen select.',
      );
      const preWorkflow = await this.supabase
        .from('kitchens')
        .select(LEGACY_KITCHEN_SELECT)
        .order('created_at', { ascending: true });

      if (preWorkflow.error) {
        this.logger.error(`Kitchen listing failed: ${preWorkflow.error.message}`);
        if (/permission denied|42501/i.test(preWorkflow.error.message)) {
          throw new ServiceUnavailableException(
            'Kitchen catalogue is not readable. Ensure cooks/kitchens SELECT policies and grants are applied.',
          );
        }
        throw new InternalServerErrorException(
          'Failed to list kitchens. Please try again.',
        );
      }
      legacyData = preWorkflow.data;
    } else if (legacyWithActive.error) {
      this.logger.error(`Kitchen listing failed: ${legacyWithActive.error.message}`);
      if (/permission denied|42501/i.test(legacyWithActive.error.message)) {
        throw new ServiceUnavailableException(
          'Kitchen catalogue is not readable. Ensure cooks/kitchens SELECT policies and grants are applied.',
        );
      }
      throw new InternalServerErrorException(
        'Failed to list kitchens. Please try again.',
      );
    }

    return ((legacyData ?? []) as unknown as KitchenQueryRow[]).map((row) =>
      this.mapRow(row),
    );
  }

  private mapRow(row: KitchenQueryRow): KitchenListItem {
    const cook = Array.isArray(row.cook) ? row.cook[0] : row.cook;
    if (!cook) {
      throw new InternalServerErrorException(
        'Kitchen listing returned a kitchen without a cook',
      );
    }

    return {
      id: row.id,
      cookId: cook.id,
      name: row.name,
      tagline: row.tagline ?? null,
      blurb: cook.blurb,
      offerLabel: cook.offer_label,
      offerType: cook.offer_type,
      fromPrice:
        cook.from_price === null || cook.from_price === undefined
          ? null
          : Number(cook.from_price),
      photoUrl: cook.photo_url,
      hasMenu: Boolean(cook.has_menu),
      isVerified: Boolean(cook.is_verified),
      isVegetarian:
        cook.is_vegetarian === null || cook.is_vegetarian === undefined
          ? null
          : Boolean(cook.is_vegetarian),
      rating:
        cook.rating === null || cook.rating === undefined
          ? null
          : Number(cook.rating),
      adminRating:
        cook.admin_rating === null || cook.admin_rating === undefined
          ? null
          : Number(cook.admin_rating),
      reviewCount: Number(cook.review_count ?? 0),
      foodCategories: Array.isArray(row.food_categories) ? row.food_categories : [],
      availabilityStart: row.availability_start ?? null,
      availabilityEnd: row.availability_end ?? null,
    };
  }
}
