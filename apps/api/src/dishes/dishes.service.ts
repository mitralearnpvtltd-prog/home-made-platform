import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_CLIENT } from '../supabase/supabase.constants';
import type { DishListItem, DishQueryRow, DishSpiceLevel } from './dishes.types';

const DISH_SELECT = `
  id,
  kitchen_id,
  code,
  name,
  price,
  description,
  spice_level,
  sort_order,
  is_available,
  allergens:dish_allergens (
    label
  ),
  category:food_categories (
    code
  ),
  images:dish_images (
    url,
    image_kind,
    sort_order
  ),
  tags:dish_tags (
    label,
    sort_order
  )
`;

const DISH_CODE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;

@Injectable()
export class DishesService {
  private readonly logger = new Logger(DishesService.name);

  constructor(
    @Inject(SUPABASE_CLIENT)
    private readonly supabase: SupabaseClient | null,
  ) {}

  async listByKitchen(kitchenId: string): Promise<DishListItem[]> {
    const client = this.requireClient();
    await this.assertKitchenExists(client, kitchenId);

    const { data, error } = await client
      .from('dishes')
      .select(DISH_SELECT)
      .eq('kitchen_id', kitchenId)
      .eq('is_available', true)
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });

    if (error) {
      this.throwReadError('Dish listing failed', error.message, 'Failed to list dishes');
    }

    return ((data ?? []) as DishQueryRow[])
      .filter((row) => row.kitchen_id === kitchenId && row.is_available)
      .map((row) => this.mapRow(row));
  }

  async getByKitchenAndCode(
    kitchenId: string,
    code: string,
  ): Promise<DishListItem> {
    const client = this.requireClient();
    await this.assertKitchenExists(client, kitchenId);
    const normalizedCode = this.normalizeDishCode(code);

    const { data, error } = await client
      .from('dishes')
      .select(DISH_SELECT)
      .eq('kitchen_id', kitchenId)
      .eq('code', normalizedCode)
      .eq('is_available', true)
      .maybeSingle();

    if (error) {
      this.throwReadError('Dish lookup failed', error.message, 'Failed to load dish');
    }

    if (!data) {
      // Unavailable dishes are filtered the same as missing — never expose as orderable.
      throw new NotFoundException(
        `Dish "${normalizedCode}" was not found for this kitchen`,
      );
    }

    const row = data as DishQueryRow;
    if (row.kitchen_id !== kitchenId || !row.is_available) {
      throw new NotFoundException(
        `Dish "${normalizedCode}" was not found for this kitchen`,
      );
    }

    return this.mapRow(row);
  }

  private async assertKitchenExists(
    client: SupabaseClient,
    kitchenId: string,
  ): Promise<void> {
    const primary = await client
      .from('kitchens')
      .select('id, is_active')
      .eq('id', kitchenId)
      .maybeSingle();

    if (primary.error) {
      const msg = String(primary.error.message ?? '').toLowerCase();
      const missingIsActive =
        String(primary.error.code ?? '') === '42703' ||
        String(primary.error.code ?? '') === 'PGRST204' ||
        (msg.includes('is_active') &&
          (msg.includes('does not exist') || msg.includes('schema cache')));
      if (!missingIsActive) {
        this.throwReadError(
          'Kitchen lookup failed',
          primary.error.message,
          'Failed to verify kitchen',
        );
      }
      const legacy = await client
        .from('kitchens')
        .select('id')
        .eq('id', kitchenId)
        .maybeSingle();
      if (legacy.error) {
        this.throwReadError(
          'Kitchen lookup failed',
          legacy.error.message,
          'Failed to verify kitchen',
        );
      }
      if (!legacy.data) {
        throw new NotFoundException('Kitchen was not found');
      }
      return;
    }

    const row = primary.data as { id: string; is_active?: boolean | null } | null;
    if (!row || row.is_active === false) {
      throw new NotFoundException('Kitchen was not found');
    }
  }

  private normalizeDishCode(code: string): string {
    const normalized = code.trim();
    if (!normalized) {
      throw new BadRequestException('Dish code is required');
    }
    if (normalized.length > 80) {
      throw new BadRequestException('Dish code must be at most 80 characters');
    }
    if (!DISH_CODE_PATTERN.test(normalized)) {
      throw new BadRequestException(
        'Dish code must be a slug (letters, numbers, and hyphens)',
      );
    }
    return normalized;
  }

  private requireClient(): SupabaseClient {
    if (!this.supabase) {
      throw new ServiceUnavailableException(
        'Dish catalogue is unavailable because Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY on the API.',
      );
    }
    return this.supabase;
  }

  private throwReadError(
    logMessage: string,
    errorMessage: string,
    fallback: string,
  ): never {
    this.logger.error(`${logMessage}: ${errorMessage}`);
    if (/permission denied|42501/i.test(errorMessage)) {
      throw new ServiceUnavailableException(
        'Menu catalogue is not readable. Ensure kitchens/dishes/allergen SELECT grants and available-dish RLS policies are applied.',
      );
    }
    throw new InternalServerErrorException(`${fallback}. Please try again.`);
  }

  private mapRow(row: DishQueryRow): DishListItem {
    const category = Array.isArray(row.category) ? row.category[0] : row.category;
    return {
      id: row.id,
      kitchenId: row.kitchen_id,
      code: row.code,
      name: row.name,
      price: Number(row.price),
      description: row.description,
      spiceLevel: this.mapSpiceLevel(row.spice_level),
      allergens: (row.allergens ?? [])
        .map((allergen) => allergen.label.trim())
        .filter((label) => label.length > 0)
        .sort((left, right) => left.localeCompare(right)),
      categoryCode: category?.code ?? null,
      sortOrder: Number(row.sort_order ?? 0),
      isAvailable: Boolean(row.is_available),
      photoUrl: this.mapPrimaryPhotoUrl(row.images),
      isVegetarian: this.mapIsVegetarian(row.tags),
    };
  }

  private mapPrimaryPhotoUrl(
    images: DishQueryRow['images'],
  ): string | null {
    const gallery = (images ?? [])
      .filter(
        (img) =>
          img &&
          typeof img.url === 'string' &&
          img.url.trim().length > 0 &&
          (img.image_kind ?? 'gallery') === 'gallery',
      )
      .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0));
    const url = gallery[0]?.url?.trim();
    return url ? url : null;
  }

  private mapIsVegetarian(tags: DishQueryRow['tags']): boolean | null {
    const labels = (tags ?? [])
      .map((t) => (typeof t?.label === 'string' ? t.label.trim().toLowerCase() : ''))
      .filter(Boolean);
    if (labels.includes('non-veg') || labels.includes('nonveg')) return false;
    if (labels.includes('veg')) return true;
    return null;
  }

  private mapSpiceLevel(value: string | null): DishSpiceLevel | null {
    if (value === 'Mild' || value === 'Medium' || value === 'Hot') {
      return value;
    }
    return null;
  }
}
