import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('order and delivery completion migration contract', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261164000000_admin_order_delivery_completion.sql',
    ),
    'utf8',
  )
    .toLowerCase()
    .replace(/\s+/g, ' ');

  it('adds order completion attribution and immutable status events', () => {
    expect(sql).toContain('add column if not exists completed_at timestamptz');
    expect(sql).toContain('add column if not exists completed_by uuid');
    expect(sql).toContain('create table if not exists public.order_status_events');
    expect(sql).toContain('order status events are append-only');
    expect(sql).toContain('order_id uuid not null references public.orders(id) on delete restrict');
    expect(sql).toContain('actor_profile_id uuid not null');
    expect(sql).toContain("v_status <> 'ready_for_pickup'");
    expect(sql).toContain("v_status = 'cancelled'");
    expect(sql).toContain('for update');
    expect(sql).toContain('public.admin_complete_order(uuid, uuid)');
    expect(sql).toContain('actor_profile_id');
    expect(sql).toContain('occurred_at');
  });

  it('secures Admin completion with a pinned search_path and restricted grants', () => {
    expect(sql).toContain('security definer');
    expect(sql).toContain("set search_path = ''");
    expect(sql).toContain(
      'alter function public.admin_complete_order(uuid, uuid) owner to postgres',
    );
    expect(sql).toContain(
      'grant execute on function public.admin_complete_order(uuid, uuid) to service_role',
    );
    expect(sql).toContain(
      'revoke all on function public.admin_complete_order(uuid, uuid)',
    );
  });

  it('records rider completion actor/time and preserves session closure behavior', () => {
    expect(sql).toContain('add column if not exists completed_by uuid');
    expect(sql).toContain('public.dt_complete_delivery_for_order(uuid, uuid)');
    expect(sql).toContain("a.status = 'active'");
    expect(sql).toContain("status = 'completed'");
    expect(sql).toContain('completed_at = v_now');
    expect(sql).toContain('completed_by = p_actor_profile_id');
    expect(sql).toContain('public.delivery_tracking_sessions');
    expect(sql).toContain("s.status in ('pending', 'active')");
  });

  it('prevents a new assignment after completion and retains old assignment rows', () => {
    expect(sql).toContain('dt_prevent_assignment_after_completion');
    expect(sql).toContain("a.status = 'completed'");
    expect(sql).toContain('before insert on public.order_delivery_assignments');
    expect(sql).toContain("a.status = 'active'");
    expect(sql).toContain('only the rider who completed this delivery may retry completion');
    expect(sql).not.toContain('delete from public.order_delivery_assignments');
    expect(sql).not.toContain('drop table');
  });
});
