import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * STATIC SQL contract tests only. These tests do not connect to PostgreSQL or
 * verify effective privileges on a deployed database.
 */
describe('admin Home Chef permissions migration 580 (SQL contract)', () => {
  const migration = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261158000000_admin_home_chef_service_role_permissions.sql',
    ),
    'utf8',
  );
  const normalizedMigration = migration.toLowerCase().replace(/\s+/g, ' ');
  const mealsMigration = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261157000000_admin_create_home_chef_with_meals.sql',
    ),
    'utf8',
  ).toLowerCase();
  const priorGrants = [
    '20261147000000_admin_food_menu_grants.sql',
    '20261150000000_admin_create_home_chef_grants.sql',
    '20261151000000_admin_create_home_chef_rpc.sql',
    '20261153000000_admin_kitchen_photo_uploads.sql',
  ]
    .map((file) =>
      readFileSync(join(process.cwd(), 'database/migrations', file), 'utf8'),
    )
    .join('\n')
    .toLowerCase();

  const deletionFunctionBody = (sql: string): string => {
    const match = sql.match(
      /CREATE OR REPLACE FUNCTION public\.admin_delete_or_archive_kitchen\([\s\S]*?\nAS \$\$([\s\S]*?)\$\$;/i,
    );
    if (!match) {
      throw new Error('admin_delete_or_archive_kitchen function body not found');
    }
    return match[1].toLowerCase().replace(/\s+/g, ' ').trim();
  };

  it('grants only meal-column INSERT and cooks.has_menu UPDATE needed by migration 570', () => {
    const tableGrants = (
      migration.match(
        /\bGRANT\s+[^;]+?\bON\s+TABLE\s+public\.\w+\s+TO\s+service_role\s*;/gi,
      ) ?? []
    ).map((grant) => grant.toLowerCase().replace(/\s+/g, ' ').trim());
    expect(tableGrants).toEqual([
      'grant insert (kitchen_id, category_id, code, name, price, description, is_available, sort_order) on table public.dishes to service_role;',
      'grant insert (dish_id, label, sort_order) on table public.dish_tags to service_role;',
      'grant insert (dish_id, url, image_kind, label, sort_order) on table public.dish_images to service_role;',
      'grant update (has_menu) on table public.cooks to service_role;',
    ]);

    expect(mealsMigration).toContain('insert into public.dishes (');
    expect(mealsMigration).toContain(
      'insert into public.dish_tags (dish_id, label, sort_order)',
    );
    expect(mealsMigration).toContain(
      'insert into public.dish_images (dish_id, url, image_kind, label, sort_order)',
    );
    expect(mealsMigration).toMatch(/update public\.cooks\s+set has_menu = true/);

    expect(priorGrants).toMatch(/grant select[^;]*public\.dishes to service_role;/);
    expect(priorGrants).toMatch(/grant select on table public\.dish_tags to service_role;/);
    expect(priorGrants).toMatch(/grant select on table public\.dish_images to service_role;/);
    expect(priorGrants).toMatch(/grant select[^;]*public\.cooks to service_role;/);
    expect(priorGrants).toMatch(/grant select[^;]*public\.food_categories to service_role;/);

    expect(migration).not.toMatch(
      /GRANT\s+UPDATE\s+ON\s+(?:TABLE\s+)?public\.cooks\s+TO\s+service_role/i,
    );
    expect(migration).not.toMatch(
      /GRANT\s+(?:INSERT|UPDATE|DELETE)\s+ON\s+(?:TABLE\s+)?public\.kitchens\s+TO\s+service_role/i,
    );
    expect(migration).not.toMatch(
      /GRANT\s+(?:UPDATE|DELETE)\s+ON\s+(?:TABLE\s+)?public\.(?:dishes|dish_tags|dish_images)\s+TO\s+service_role/i,
    );
    expect(migration).not.toMatch(
      /GRANT\s+DELETE\s+ON\s+(?:TABLE\s+)?public\.(?:cooks|kitchens)\s+TO\s+service_role/i,
    );
  });

  it('runs deletion as the trusted postgres owner with a pinned search path', () => {
    expect(migration).toMatch(
      /CREATE OR REPLACE FUNCTION public\.admin_delete_or_archive_kitchen\([\s\S]*?SECURITY DEFINER\s+SET search_path = pg_catalog, public\s+AS \$\$/i,
    );
    expect(normalizedMigration).toContain(
      'alter function public.admin_delete_or_archive_kitchen(uuid, uuid) owner to postgres;',
    );
  });

  it('restricts deletion RPC execution to service_role', () => {
    expect(normalizedMigration).toContain(
      'revoke all on function public.admin_delete_or_archive_kitchen(uuid, uuid) from public, anon, authenticated;',
    );
    expect(normalizedMigration).toContain(
      'grant execute on function public.admin_delete_or_archive_kitchen(uuid, uuid) to service_role;',
    );
  });

  it('preserves every existing archive-versus-hard-delete safety check', () => {
    const workflowMigration = readFileSync(
      join(
        process.cwd(),
        'database/migrations/20261156000000_admin_home_chef_workflow_completion.sql',
      ),
      'utf8',
    );
    expect(deletionFunctionBody(migration)).toBe(
      deletionFunctionBody(workflowMigration),
    );

    const body = deletionFunctionBody(migration);
    for (const reference of [
      'from public.orders',
      'from public.dishes',
      'from public.reviews',
      'from public.order_items',
      'from public.cook_pickup_stops',
      "set is_active = false",
      'delete from public.kitchens where id = p_kitchen_id',
      'delete from public.cooks where id = v_cook.id',
    ]) {
      expect(body).toContain(reference);
    }
    expect(body).toContain("'action', 'archived'");
    expect(body).toContain("'action', 'deleted'");
  });

  it('changes no unrelated tables or functions', () => {
    expect(migration).not.toMatch(/\b(?:CREATE|DROP|ALTER)\s+TABLE\b/i);
    expect(migration.match(/CREATE OR REPLACE FUNCTION/gi)).toHaveLength(1);
    expect(migration).not.toMatch(
      /REVOKE\s+DELETE\s+ON\s+(?:TABLE\s+)?public\.(?:cooks|kitchens)/i,
    );
  });
});
