import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('admin kitchen and meal availability migration (contract)', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261175000000_admin_kitchen_menu_availability_controls.sql',
    ),
    'utf8',
  ).toLowerCase();

  it('limits kitchen status changes to active, rejects archived kitchens, and checks Admin role', () => {
    expect(sql).toContain('create or replace function public.admin_set_kitchen_active(');
    expect(sql).toContain("r.code = 'admin'");
    expect(sql).toContain('set is_active = p_is_active');
    expect(sql).toContain('k.archived_at is null');
    expect(sql).toContain('archived kitchen cannot be enabled or disabled');
    expect(sql).toMatch(
      /grant execute on function public\.admin_set_kitchen_active\(uuid, uuid, boolean\)\s+to service_role/,
    );
    expect(sql).not.toContain('set is_verified');
    expect(sql).not.toContain('set archived_at');
  });

  it('blocks unavailable meals and inactive kitchens in carts and new orders', () => {
    expect(sql).toContain('before insert or update on public.cart_items');
    expect(sql).toContain('not coalesce(v_kitchen_active, false)');
    expect(sql).toContain('not coalesce(v_dish_available, false)');
    expect(sql).toContain('before insert on public.orders');
    expect(sql).toContain("raise exception 'kitchen is unavailable'");
  });
});
