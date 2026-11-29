import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('admin home chef workflow migration 560 (contract)', () => {
  const sql = readFileSync(
    join(process.cwd(), 'database/migrations/20261156000000_admin_home_chef_workflow_completion.sql'),
    'utf8',
  ).toLowerCase();

  it('adds workflow columns and constraints', () => {
    expect(sql).toContain('add column if not exists food_categories');
    expect(sql).toContain('add column if not exists availability_start');
    expect(sql).toContain('add column if not exists availability_end');
    expect(sql).toContain('add column if not exists is_active');
    expect(sql).toContain('add column if not exists archived_at');
    expect(sql).toContain('kitchens_availability_range_valid');
    expect(sql).toContain('(availability_start is null and availability_end is null)');
    expect(sql).toContain('availability_start is not null');
    expect(sql).toContain('availability_end is not null');
    expect(sql).toContain('and availability_end > availability_start');
  });

  it('defines workflow-aware create RPCs and compatibility wrappers', () => {
    expect(sql).toContain('create or replace function public.admin_create_home_chef(');
    expect(sql).toContain('p_food_categories text[]');
    expect(sql).toContain('p_availability_start time');
    expect(sql).toContain('create or replace function public.admin_create_home_chef_with_photo_claim(');
    expect(sql).toContain('grant execute on function public.admin_create_home_chef(');
    expect(sql).toContain('revoke all on function public.admin_create_home_chef(');
  });

  it('defines delete/archive RPC with historical dependency checks', () => {
    expect(sql).toContain('create or replace function public.admin_delete_or_archive_kitchen(');
    expect(sql).toContain('from public.orders');
    expect(sql).toContain('from public.dishes');
    expect(sql).toContain('from public.reviews');
    expect(sql).toContain('from public.order_items');
    expect(sql).toContain("'archived'");
    expect(sql).toContain("'deleted'");
    expect(sql).toContain(
      'grant execute on function public.admin_delete_or_archive_kitchen(uuid, uuid) to service_role',
    );
  });
});
