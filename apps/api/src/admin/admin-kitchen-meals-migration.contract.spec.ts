import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * STATIC / MOCKED CONTRACT TESTS ONLY.
 * Reads migration SQL from disk. Does NOT connect to PostgreSQL, execute SQL,
 * or prove live grants/transaction behavior beyond SQL structure assertions.
 */
describe('admin home chef with meals migration 570 (SQL contract)', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261157000000_admin_create_home_chef_with_meals.sql',
    ),
    'utf8',
  );
  const lower = sql.toLowerCase();

  const mealCreateSignature =
    'create or replace function public.admin_create_home_chef_with_meals\\(\\s*' +
    'p_kitchen_name text,\\s*' +
    'p_chef_name text,\\s*' +
    'p_tagline text default null,\\s*' +
    'p_blurb text default null,\\s*' +
    'p_offer_label text default null,\\s*' +
    'p_offer_type text default null,\\s*' +
    'p_from_price numeric default null,\\s*' +
    'p_photo_url text default null,\\s*' +
    'p_is_vegetarian boolean default null,\\s*' +
    'p_food_categories text\\[\\] default null,\\s*' +
    'p_availability_start time default null,\\s*' +
    'p_availability_end time default null,\\s*' +
    'p_meals jsonb default \'\\[\\]\'::jsonb\\s*\\)';

  const kitchenPhotoWithMealsSignature =
    'create or replace function public.admin_create_home_chef_with_photo_claim_with_meals\\(\\s*' +
    'p_token_hash text,\\s*' +
    'p_admin_id uuid,\\s*' +
    'p_claim_id uuid,\\s*' +
    'p_kitchen_name text,\\s*' +
    'p_chef_name text,\\s*' +
    'p_tagline text default null,\\s*' +
    'p_blurb text default null,\\s*' +
    'p_offer_label text default null,\\s*' +
    'p_offer_type text default null,\\s*' +
    'p_from_price numeric default null,\\s*' +
    'p_photo_url text default null,\\s*' +
    'p_is_vegetarian boolean default null,\\s*' +
    'p_food_categories text\\[\\] default null,\\s*' +
    'p_availability_start time default null,\\s*' +
    'p_availability_end time default null,\\s*' +
    'p_meals jsonb default \'\\[\\]\'::jsonb\\s*\\)';

  const mealPhotoClaimsSignature =
    'create or replace function public.admin_create_home_chef_with_meal_photo_claims\\(\\s*' +
    'p_admin_id uuid,\\s*' +
    'p_kitchen_name text,\\s*' +
    'p_chef_name text,\\s*' +
    'p_tagline text default null,\\s*' +
    'p_blurb text default null,\\s*' +
    'p_offer_label text default null,\\s*' +
    'p_offer_type text default null,\\s*' +
    'p_from_price numeric default null,\\s*' +
    'p_is_vegetarian boolean default null,\\s*' +
    'p_food_categories text\\[\\] default null,\\s*' +
    'p_availability_start time default null,\\s*' +
    'p_availability_end time default null,\\s*' +
    'p_meals jsonb default \'\\[\\]\'::jsonb\\s*\\)';

  it('defines all three RPC functions', () => {
    expect(lower).toContain(
      'create or replace function public.admin_create_home_chef_with_meals(',
    );
    expect(lower).toContain(
      'create or replace function public.admin_create_home_chef_with_photo_claim_with_meals(',
    );
    expect(lower).toContain(
      'create or replace function public.admin_create_home_chef_with_meal_photo_claims(',
    );
  });

  it('matches backend service argument names, order, and types', () => {
    expect(lower).toMatch(new RegExp(mealCreateSignature));
    expect(lower).toMatch(new RegExp(kitchenPhotoWithMealsSignature));
    expect(lower).toMatch(new RegExp(mealPhotoClaimsSignature));
  });

  it('restricts execution permissions to service_role', () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.admin_create_home_chef_with_meals\([\s\S]*?\) FROM PUBLIC,\s*anon,\s*authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.admin_create_home_chef_with_meals\([\s\S]*?\) TO service_role;/,
    );
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.admin_create_home_chef_with_photo_claim_with_meals\([\s\S]*?\) FROM PUBLIC,\s*anon,\s*authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.admin_create_home_chef_with_photo_claim_with_meals\([\s\S]*?\) TO service_role;/,
    );
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.admin_create_home_chef_with_meal_photo_claims\([\s\S]*?\) FROM PUBLIC,\s*anon,\s*authenticated;/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.admin_create_home_chef_with_meal_photo_claims\([\s\S]*?\) TO service_role;/,
    );
  });

  it('inserts meals into dishes, veg/non-veg tags, and meal photos into dish_images', () => {
    expect(lower).toContain('insert into public.dishes (');
    expect(lower).toContain('insert into public.dish_tags (dish_id, label, sort_order)');
    expect(lower).toMatch(/case when v_meal_is_veg then 'veg' else 'non-veg' end/);
    expect(lower).toContain(
      "insert into public.dish_images (dish_id, url, image_kind, label, sort_order)",
    );
    expect(lower).toContain("'gallery'");
  });

  it('validates meal photo claims for admin ownership, status, expiry, and storage path', () => {
    expect(lower).toContain('v_meal_upload.admin_id <> p_admin_id');
    expect(lower).toContain("if v_meal_upload.status not in ('active', 'claimed') then");
    expect(lower).toContain('meal upload claim mismatch');
    expect(lower).toContain('v_meal_upload.claim_expires_at is null or v_meal_upload.claim_expires_at <= now()');
    expect(lower).toContain('meal upload token expired');
    expect(lower).toContain("v_meal_upload.bucket <> 'kitchen-photos'");
    expect(lower).toContain("v_meal_upload.storage_path not like 'admin-uploads/%'");
    expect(lower).toContain("position('..' in v_meal_upload.storage_path) > 0");
    expect(lower).toContain("position(e'\\\\' in v_meal_upload.storage_path) > 0");
  });

  it('consumes photo claims with kitchen and claim references', () => {
    expect(lower).toContain("set status = 'consumed'");
    expect(lower).toContain('consumed_by_kitchen_id = v_kitchen_id');
    expect(lower).toContain('consumed_claim_id = p_claim_id');
    expect(lower).toContain('consumed_claim_id = v_claimed_meal_claim_ids[v_idx]');
    expect(lower).toContain('where id = v_claimed_meal_upload_ids[v_idx]');
    expect(lower).toContain('where id = v_upload.id');
  });

  it('updates cooks.has_menu when meals are created', () => {
    expect(lower).toContain('update public.cooks');
    expect(lower).toContain('set has_menu = true');
    expect(lower).toContain("where id = nullif(btrim(coalesce(v_kitchen->>'cookid', '')), '')::uuid");
  });

  it('keeps kitchen/meals/tags/images/photo claim consumption in one SQL transaction body', () => {
    expect(lower).toContain('begin;');
    expect(lower).toContain('commit;');
    expect(lower).toContain('v_kitchen := public.admin_create_home_chef_with_meals(');
    expect(lower).toContain('meal upload consume state changed');
    expect(lower).not.toMatch(/\bcommit\b[\s\S]*\binsert into public\.dishes\b/);
  });
});
