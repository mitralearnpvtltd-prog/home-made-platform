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
import type {
  AdminFoodCategoryDto,
  AdminFoodItemDetailDto,
  AdminFoodItemListItemDto,
  AdminFoodItemListResponseDto,
  AdminFoodMenuMetricsDto,
} from './admin-food-menu.types';
import type { ListAdminFoodMenuQueryDto } from './dto/list-admin-food-menu.query.dto';
import type { UpdateAdminFoodItemDto } from './dto/update-admin-food-item.dto';

type CategoryEmbed = {
  id: string;
  code: string;
  name: string;
  sort_order: number;
};

type CookEmbed = {
  id: string;
  display_name: string;
};

type KitchenEmbed = {
  id: string;
  name: string;
  cook?: CookEmbed | CookEmbed[] | null;
};

type DishImageEmbed = {
  id?: string;
  url: string;
  image_kind: string;
  label?: string | null;
  sort_order: number;
};

type DishRow = {
  id: string;
  code: string | null;
  name: string;
  description: string | null;
  price: number | string;
  spice_level: string | null;
  is_available: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
  kitchen_id: string;
  category_id: string;
  category?: CategoryEmbed | CategoryEmbed[] | null;
  kitchen?: KitchenEmbed | KitchenEmbed[] | null;
  images?: DishImageEmbed[] | null;
  allergens?: Array<{ label: string }> | null;
  tags?: Array<{ label: string; sort_order?: number }> | null;
  ingredients?: Array<{ name: string; sort_order?: number }> | null;
};

const LIST_SELECT = `
  id,
  code,
  name,
  description,
  price,
  spice_level,
  is_available,
  sort_order,
  created_at,
  updated_at,
  kitchen_id,
  category_id,
  category:food_categories (
    id, code, name, sort_order
  ),
  kitchen:kitchens!inner (
    id,
    name,
    cook:cooks!inner (
      id,
      display_name
    )
  ),
  images:dish_images (
    url,
    image_kind,
    sort_order
  )
`;

const DETAIL_SELECT = `
  id,
  code,
  name,
  description,
  price,
  spice_level,
  is_available,
  sort_order,
  created_at,
  updated_at,
  kitchen_id,
  category_id,
  category:food_categories (
    id, code, name, sort_order
  ),
  kitchen:kitchens!inner (
    id,
    name,
    cook:cooks!inner (
      id,
      display_name
    )
  ),
  images:dish_images (
    id,
    url,
    image_kind,
    label,
    sort_order
  ),
  allergens:dish_allergens (
    label
  ),
  tags:dish_tags (
    label,
    sort_order
  ),
  ingredients:dish_ingredients (
    name,
    sort_order
  )
`;

const PENDING_APPROVAL_NOTE =
  'Food item moderation (approve / reject) is not implemented yet. Availability is separate from approval — do not treat out-of-stock as rejected.';

@Injectable()
export class AdminFoodMenuService {
  private readonly logger = new Logger(AdminFoodMenuService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async getMetrics(): Promise<AdminFoodMenuMetricsDto> {
    const client = this.requireAdmin();
    // Sequential counts keep PostgREST filter state unambiguous under mocks
    // and avoid racing shared query builders.
    const totalFoodItems = await this.countDishes(client);
    const availableItems = await this.countDishes(client, true);
    const outOfStock = await this.countDishes(client, false);
    return {
      totalFoodItems,
      availableItems,
      outOfStock,
      pendingApproval: null,
      pendingApprovalNote: PENDING_APPROVAL_NOTE,
    };
  }

  async listCategories(): Promise<AdminFoodCategoryDto[]> {
    const client = this.requireAdmin();
    const { data, error } = await client
      .from('food_categories')
      .select('id, code, name, sort_order')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });

    if (error) {
      this.logger.error(`Admin food categories failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load food categories.',
      );
    }

    return ((data ?? []) as CategoryEmbed[]).map((row) =>
      this.mapCategory(row),
    );
  }

  async listItems(
    raw: ListAdminFoodMenuQueryDto,
  ): Promise<AdminFoodItemListResponseDto> {
    const client = this.requireAdmin();
    const page = raw.page ?? 1;
    const pageSize = raw.pageSize ?? 20;
    const sort = raw.sort ?? 'created_at';
    const order = raw.order ?? 'desc';
    const rangeFrom = (page - 1) * pageSize;
    const rangeTo = rangeFrom + pageSize - 1;

    let builder = client
      .from('dishes')
      .select(LIST_SELECT, { count: 'exact' });

    if (raw.kitchenId) {
      builder = builder.eq('kitchen_id', raw.kitchenId);
    }
    if (raw.available !== undefined) {
      builder = builder.eq('is_available', raw.available);
    }
    if (raw.categoryCode) {
      const categoryId = await this.resolveCategoryIdByCode(
        client,
        raw.categoryCode,
      );
      builder = builder.eq('category_id', categoryId);
    }
    if (raw.q?.trim()) {
      await this.applySearchFilter(client, builder, raw.q.trim());
    }

    const { data, error, count } = await builder
      .order(sort, { ascending: order === 'asc' })
      .order('id', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(`Admin food menu list failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load food menu items.',
      );
    }

    const total = count ?? 0;
    return {
      items: ((data ?? []) as DishRow[]).map((row) => this.toListItem(row)),
      total,
      page,
      pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    };
  }

  async getItem(id: string): Promise<AdminFoodItemDetailDto> {
    const client = this.requireAdmin();
    const { data, error } = await client
      .from('dishes')
      .select(DETAIL_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      this.logger.error(`Admin food item detail failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load food item details.',
      );
    }
    if (!data) {
      throw new NotFoundException('Food item was not found.');
    }
    return this.toDetail(data as DishRow);
  }

  async updateItem(
    id: string,
    body: UpdateAdminFoodItemDto,
  ): Promise<AdminFoodItemDetailDto> {
    const client = this.requireAdmin();
    await this.assertDishExists(client, id);

    const patch: Record<string, unknown> = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.description !== undefined) patch.description = body.description;
    if (body.price !== undefined) patch.price = body.price;
    if (body.spiceLevel !== undefined) patch.spice_level = body.spiceLevel;
    if (body.categoryId !== undefined) {
      await this.assertCategoryExists(client, body.categoryId);
      patch.category_id = body.categoryId;
    }

    if (Object.keys(patch).length === 0) {
      throw new BadRequestException('No food item fields to update.');
    }

    const { error } = await client.from('dishes').update(patch).eq('id', id);
    if (error) {
      this.logger.error(`Admin food item update failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to update food item.');
    }
    return this.getItem(id);
  }

  async setAvailability(
    id: string,
    isAvailable: boolean,
  ): Promise<AdminFoodItemDetailDto> {
    const client = this.requireAdmin();
    await this.assertDishExists(client, id);

    const { error } = await client
      .from('dishes')
      .update({ is_available: isAvailable })
      .eq('id', id);

    if (error) {
      this.logger.error(
        `Admin food availability update failed: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to update food item availability.',
      );
    }
    return this.getItem(id);
  }

  async deleteItem(id: string): Promise<{ id: string; deleted: true }> {
    const client = this.requireAdmin();
    await this.assertDishExists(client, id);

    const { error } = await client.from('dishes').delete().eq('id', id);
    if (error) {
      this.logger.error(`Admin food item delete failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to delete food item.');
    }
    return { id, deleted: true };
  }

  private async countDishes(
    client: SupabaseClient,
    available?: boolean,
  ): Promise<number> {
    let builder = client
      .from('dishes')
      .select('id', { count: 'exact', head: true });
    if (available !== undefined) {
      builder = builder.eq('is_available', available);
    }
    const { count, error } = await builder;
    if (error) {
      this.logger.error(`Admin food metrics count failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load food menu metrics.',
      );
    }
    return count ?? 0;
  }

  private async resolveCategoryIdByCode(
    client: SupabaseClient,
    code: string,
  ): Promise<string> {
    const { data, error } = await client
      .from('food_categories')
      .select('id')
      .eq('code', code)
      .maybeSingle();
    if (error) {
      this.logger.error(
        `Admin food category lookup failed: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load food menu items.',
      );
    }
    if (!data?.id) {
      throw new BadRequestException(
        `Unknown food category code: ${code}`,
      );
    }
    return data.id as string;
  }

  private async assertCategoryExists(
    client: SupabaseClient,
    categoryId: string,
  ): Promise<void> {
    const { data, error } = await client
      .from('food_categories')
      .select('id')
      .eq('id', categoryId)
      .maybeSingle();
    if (error) {
      this.logger.error(
        `Admin food category assert failed: ${error.message}`,
      );
      throw new ServiceUnavailableException('Unable to update food item.');
    }
    if (!data) {
      throw new BadRequestException('categoryId does not exist.');
    }
  }

  private async assertDishExists(
    client: SupabaseClient,
    id: string,
  ): Promise<void> {
    const { data, error } = await client
      .from('dishes')
      .select('id')
      .eq('id', id)
      .maybeSingle();
    if (error) {
      this.logger.error(`Admin food item assert failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to load food item.');
    }
    if (!data) {
      throw new NotFoundException('Food item was not found.');
    }
  }

  /**
   * Match dish name, kitchen name, or cook display name.
   * Kitchen/cook matches resolve to kitchen_id IN (...).
   */
  private async applySearchFilter(
    client: SupabaseClient,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    builder: any,
    q: string,
  ): Promise<void> {
    const pattern = `%${this.escapeIlikePattern(q)}%`;
    const kitchenIds = await this.findKitchenIdsForSearch(client, pattern);

    if (kitchenIds.length > 0) {
      const idList = kitchenIds.join(',');
      builder.or(`name.ilike.${pattern},kitchen_id.in.(${idList})`);
      return;
    }
    builder.ilike('name', pattern);
  }

  private async findKitchenIdsForSearch(
    client: SupabaseClient,
    pattern: string,
  ): Promise<string[]> {
    const [byKitchenName, byCookName] = await Promise.all([
      client.from('kitchens').select('id').ilike('name', pattern),
      client.from('cooks').select('id').ilike('display_name', pattern),
    ]);

    if (byKitchenName.error) {
      this.logger.error(
        `Admin food menu kitchen-name search failed: ${byKitchenName.error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load food menu items.',
      );
    }
    if (byCookName.error) {
      this.logger.error(
        `Admin food menu cook-name search failed: ${byCookName.error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load food menu items.',
      );
    }

    const kitchenIds = new Set<string>(
      ((byKitchenName.data ?? []) as Array<{ id: string }>)
        .map((row) => row.id)
        .filter(Boolean),
    );

    const cookIds = ((byCookName.data ?? []) as Array<{ id: string }>)
      .map((row) => row.id)
      .filter(Boolean);

    if (cookIds.length > 0) {
      const { data: kitchensByCook, error: kitchensByCookError } = await client
        .from('kitchens')
        .select('id')
        .in('cook_id', cookIds);

      if (kitchensByCookError) {
        this.logger.error(
          `Admin food menu cook-kitchen lookup failed: ${kitchensByCookError.message}`,
        );
        throw new ServiceUnavailableException(
          'Unable to load food menu items.',
        );
      }

      for (const row of (kitchensByCook ?? []) as Array<{ id: string }>) {
        if (row.id) kitchenIds.add(row.id);
      }
    }

    return [...kitchenIds];
  }

  private toListItem(row: DishRow): AdminFoodItemListItemDto {
    const category = this.one(row.category);
    const kitchen = this.one(row.kitchen);
    const cook = kitchen ? this.one(kitchen.cook) : null;
    if (!kitchen || !cook) {
      throw new ServiceUnavailableException(
        'Food item is missing kitchen or chef relationship.',
      );
    }
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      price: this.toNumber(row.price),
      spiceLevel: row.spice_level,
      isAvailable: Boolean(row.is_available),
      sortOrder: Number(row.sort_order ?? 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      category: category ? this.mapCategory(category) : null,
      kitchenId: kitchen.id,
      kitchenName: kitchen.name,
      cookId: cook.id,
      chefName: cook.display_name,
      imageUrl: this.pickImageUrl(row.images),
    };
  }

  private toDetail(row: DishRow): AdminFoodItemDetailDto {
    const base = this.toListItem(row);
    const images = [...(row.images ?? [])]
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((img) => ({
        id: img.id ?? '',
        url: img.url,
        imageKind: img.image_kind,
        label: img.label ?? null,
        sortOrder: Number(img.sort_order ?? 0),
      }));
    const allergens = (row.allergens ?? [])
      .map((a) => a.label.trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    const tags = [...(row.tags ?? [])]
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((t) => t.label.trim())
      .filter(Boolean);
    const ingredients = [...(row.ingredients ?? [])]
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((i) => i.name.trim())
      .filter(Boolean);

    return {
      ...base,
      allergens,
      tags,
      ingredients,
      images,
    };
  }

  private mapCategory(row: CategoryEmbed): AdminFoodCategoryDto {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      sortOrder: Number(row.sort_order ?? 0),
    };
  }

  private pickImageUrl(
    images: DishImageEmbed[] | null | undefined,
  ): string | null {
    if (!images?.length) return null;
    const sorted = [...images].sort(
      (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
    );
    const gallery = sorted.find(
      (img) => img.image_kind === 'gallery' && img.url?.trim(),
    );
    const any = sorted.find((img) => img.url?.trim());
    const url = (gallery ?? any)?.url?.trim() ?? '';
    return url || null;
  }

  private one<T>(value: T | T[] | null | undefined): T | null {
    if (!value) return null;
    return Array.isArray(value) ? (value[0] ?? null) : value;
  }

  private toNumber(value: number | string): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  private escapeIlikePattern(value: string): string {
    return value.replace(/[%_,]/g, '');
  }

  private requireAdmin(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin food menu is unavailable because Supabase service role is not configured.',
      );
    }
    return this.adminClient;
  }
}
