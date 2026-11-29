import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Static SQL contracts only. These tests do not connect to PostgreSQL or
 * verify effective privileges and policies in a deployed database.
 */
describe('public available dish media migration 590 (SQL contract)', () => {
  const migration = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261159000000_public_available_dish_media_select.sql',
    ),
    'utf8',
  );
  const normalizedMigration = migration.toLowerCase().replace(/\s+/g, ' ');
  const coreSchema = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261111000000_init_core_schema.sql',
    ),
    'utf8',
  ).toLowerCase();
  const dishSeed = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261116000000_seed_catalogue_dishes.sql',
    ),
    'utf8',
  ).toLowerCase();
  const kitchenWorkflow = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261156000000_admin_home_chef_workflow_completion.sql',
    ),
    'utf8',
  ).toLowerCase();

  const policyBody = (policyName: string): string => {
    const match = migration.match(
      new RegExp(
        `CREATE POLICY ${policyName}[\\s\\S]*?USING\\s*\\(([\\s\\S]*?)\\);`,
        'i',
      ),
    );
    if (!match) throw new Error(`${policyName} policy body not found`);
    return match[1].toLowerCase().replace(/\s+/g, ' ').trim();
  };

  it('uses the existing dish foreign keys, indexes, and RLS-enabled tables', () => {
    for (const table of ['dish_images', 'dish_tags']) {
      expect(coreSchema).toMatch(
        new RegExp(
          `create table public\\.${table} \\([\\s\\S]*?dish_id uuid not null references public\\.dishes \\(id\\) on delete cascade`,
        ),
      );
      expect(coreSchema).toContain(
        `create index ${table}_dish_id_idx on public.${table} (dish_id)`,
      );
      expect(coreSchema).toContain(
        `alter table public.${table} enable row level security`,
      );
    }

    expect(coreSchema).toContain(
      'kitchen_id uuid not null references public.kitchens (id) on delete cascade',
    );
    expect(coreSchema).toContain('create index dishes_kitchen_id_idx on public.dishes (kitchen_id)');
    expect(dishSeed).toContain('using (is_available = true)');
    expect(kitchenWorkflow).toContain('add column if not exists is_active boolean not null default true');
  });

  it('grants only SELECT on the two dish media tables to public client roles', () => {
    const grants = (
      migration.match(/\bGRANT\s+[^;]+;/gi) ?? []
    ).map((grant) => grant.toLowerCase().replace(/\s+/g, ' ').trim());

    expect(grants).toEqual([
      'grant select on table public.dish_images to anon, authenticated;',
      'grant select on table public.dish_tags to anon, authenticated;',
    ]);
  });

  it.each([
    ['dish_images', 'dish_images_select_available_listed_kitchens'],
    ['dish_tags', 'dish_tags_select_available_listed_kitchens'],
  ])('limits %s reads to available dishes in active kitchens', (table, policy) => {
    expect(normalizedMigration).toContain(
      `create policy ${policy} on public.${table} for select to anon, authenticated using ( exists ( select 1 from public.dishes as d inner join public.kitchens as k on k.id = d.kitchen_id where d.id = ${table}.dish_id and d.is_available is true and k.is_active is true ) );`,
    );
    const body = policyBody(policy);
    expect(body).toContain(`d.id = ${table}.dish_id`);
    expect(body).toContain('d.is_available is true');
    expect(body).toContain('k.is_active is true');
    expect(body).toContain('inner join public.kitchens as k on k.id = d.kitchen_id');
  });

  it('does not change other tables or grant write privileges', () => {
    expect(migration).not.toMatch(/\b(?:CREATE|DROP|ALTER)\s+TABLE\b/i);
    expect(migration).not.toMatch(
      /\bGRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\b/i,
    );
    expect(migration).not.toMatch(/\bREVOKE\b/i);
  });
});
