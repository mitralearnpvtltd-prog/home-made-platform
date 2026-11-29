import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Static migration contract tests only; they do not execute SQL or verify a
 * deployed database's effective privileges.
 */
describe('admin Home Chef photo and rating update migration (SQL contract)', () => {
  const migration = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261160000000_admin_home_chef_photo_rating_update.sql',
    ),
    'utf8',
  );
  const normalized = migration.toLowerCase().replace(/\s+/g, ' ');
  const retryBindingMigration = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261161000000_admin_home_chef_photo_rating_retry_binding.sql',
    ),
    'utf8',
  );
  const normalizedRetryBinding = retryBindingMigration
    .toLowerCase()
    .replace(/\s+/g, ' ');

  it('adds an optional, range-constrained admin rating separate from customer rating', () => {
    expect(normalized).toContain(
      'add column if not exists admin_rating numeric(2, 1)',
    );
    expect(normalized).toContain(
      'check (admin_rating is null or (admin_rating >= 0 and admin_rating <= 5))',
    );
    expect(normalized).toContain("'adminrating', c.admin_rating");
    expect(normalized).toContain("'rating', c.rating");
    expect(normalized).toContain("'reviewcount', coalesce(c.review_count, 0)");
    expect(normalized).toContain(
      'grant select (admin_rating) on table public.cooks to anon, authenticated;',
    );
    expect(normalized).not.toContain('update public.reviews');
  });

  it('defines the backend RPC signature and atomically consumes a photo claim', () => {
    expect(normalized).toMatch(
      /create or replace function public\.admin_update_home_chef_photo_and_rating\(\s*p_kitchen_id uuid,\s*p_admin_id uuid,\s*p_admin_rating numeric,\s*p_token_hash text default null,\s*p_claim_id uuid default null\s*\)/,
    );
    expect(normalized).toContain('for update');
    expect(normalized).toContain("v_upload.status = 'consumed'");
    expect(normalized).toContain("v_upload.status = 'active'");
    expect(normalized).toContain('v_upload.admin_id <> p_admin_id');
    expect(normalized).toContain("v_upload.bucket <> 'kitchen-photos'");
    expect(normalized).toContain("v_upload.storage_path not like 'admin-uploads/%'");
    expect(normalized).toContain('v_upload.claim_expires_at <= now()');
    expect(normalized).toContain('v_upload.expires_at <= now()');
    expect(normalized).toContain('v_upload.claim_id is distinct from p_claim_id');
    expect(normalized).toContain("set status = 'consumed'");
    expect(normalized).toContain('consumed_by_kitchen_id = p_kitchen_id');
    expect(normalized).toContain("(v_upload.status = 'active' and status = 'active')");
    expect(normalized).toContain('photo_url = case');
    expect(normalized).toContain('else photo_url');
  });

  it('runs with a trusted owner and exposes the function only to service_role', () => {
    expect(normalized).toContain(
      'security definer set search_path = pg_catalog, public',
    );
    expect(normalized).toContain(
      'alter function public.admin_update_home_chef_photo_and_rating(uuid, uuid, numeric, text, uuid) owner to postgres;',
    );
    expect(normalized).toContain(
      'revoke all on function public.admin_update_home_chef_photo_and_rating(uuid, uuid, numeric, text, uuid) from public, anon, authenticated;',
    );
    expect(normalized).toContain(
      'grant execute on function public.admin_update_home_chef_photo_and_rating(uuid, uuid, numeric, text, uuid) to service_role;',
    );
    expect(migration).not.toMatch(
      /GRANT\s+(?:UPDATE|INSERT|DELETE)\s+ON\s+(?:TABLE\s+)?public\.cooks\s+TO\s+(?:PUBLIC|anon|authenticated|service_role)/i,
    );
  });

  it('does not overwrite customer ratings or grant broad cook-table writes', () => {
    expect(migration).toMatch(/SET admin_rating\s*=/i);
    expect(migration).not.toMatch(/SET\s+rating\s*=/i);
    expect(migration).not.toMatch(/SET\s+review_count\s*=/i);
    expect(migration).not.toMatch(
      /GRANT\s+UPDATE\s+ON\s+(?:TABLE\s+)?public\.cooks\s+TO\s+service_role/i,
    );
    expect(migration).not.toMatch(
      /(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+public\.(?:kitchens|orders|reviews|dishes)\b/i,
    );
    expect(migration).not.toMatch(
      /ALTER\s+TABLE\s+public\.cooks\s+(?:ENABLE|DISABLE)\s+ROW\s+LEVEL\s+SECURITY/i,
    );
  });

  it('binds consumed photo claims to the original rating and preserves RPC permissions', () => {
    expect(normalizedRetryBinding).toContain(
      'add column if not exists consumed_admin_rating numeric(2, 1)',
    );
    expect(normalizedRetryBinding).toContain(
      'add column if not exists consumed_admin_rating_recorded boolean not null default false',
    );
    expect(normalizedRetryBinding).toContain(
      'v_upload.consumed_admin_rating is distinct from p_admin_rating',
    );
    expect(normalizedRetryBinding).toContain(
      'consumed_admin_rating = p_admin_rating',
    );
    expect(normalizedRetryBinding).toContain(
      'consumed_admin_rating_recorded = true',
    );
    expect(normalizedRetryBinding).toContain(
      'photo update retry payload mismatch; retry the original save before changing the rating',
    );
    expect(normalizedRetryBinding).toContain(
      'security definer set search_path = pg_catalog, public',
    );
    expect(normalizedRetryBinding).toContain(
      'revoke all on function public.admin_update_home_chef_photo_and_rating(uuid, uuid, numeric, text, uuid) from public, anon, authenticated;',
    );
    expect(normalizedRetryBinding).toContain(
      'grant execute on function public.admin_update_home_chef_photo_and_rating(uuid, uuid, numeric, text, uuid) to service_role;',
    );
    expect(retryBindingMigration).not.toMatch(
      /GRANT\s+(?:UPDATE|INSERT|DELETE)\s+ON\s+(?:TABLE\s+)?public\.cooks\s+TO\s+(?:PUBLIC|anon|authenticated|service_role)/i,
    );
  });

  it('rejects legacy consumed claims whose original rating cannot be verified', () => {
    expect(normalizedRetryBinding).toContain(
      'if not v_upload.consumed_admin_rating_recorded then',
    );
    expect(normalizedRetryBinding).toContain(
      'legacy consumed photo claim cannot validate the original rating; refresh kitchen details',
    );
    expect(normalizedRetryBinding).toContain('using errcode = \'p0007\'');
    expect(normalizedRetryBinding).not.toMatch(
      /SET\s+consumed_admin_rating\s*=\s*c\.admin_rating/i,
    );
  });
});
