import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('admin promotions migration 630 contract', () => {
  const sql = readFileSync(
    resolve(
      __dirname,
      '../../database/migrations/20261163000000_admin_promotions.sql',
    ),
    'utf8',
  ).toLowerCase();

  it('creates promotion, permanent coupon history, and private usage-history tables', () => {
    expect(sql).toContain('create table public.promotions');
    expect(sql).toContain('create table public.promotion_coupon_codes');
    expect(sql).toContain('create table public.promotion_order_usages');
    expect(sql).toContain('constraint promotion_coupon_codes_canonical_unique unique (canonical_code)');
    expect(sql).toContain('promotion_coupon_codes_one_current_per_promotion_uidx');
    expect(sql).toContain('constraint promotion_order_usages_order_unique unique (order_id)');
    expect(sql).toContain('promotion_order_usages_state_timestamps_valid');
    expect(sql).toContain('references public.orders (id) on delete set null');
    expect(sql).toContain('order_id_snapshot uuid not null');
  });

  it('enables RLS and limits table access to server-side reads', () => {
    expect(sql).toContain('alter table public.promotions enable row level security');
    expect(sql).toContain('alter table public.promotion_coupon_codes enable row level security');
    expect(sql).toContain('alter table public.promotion_order_usages enable row level security');
    expect(sql).toMatch(
      /revoke all privileges on table[\s\S]*from public, anon, authenticated, service_role/,
    );
    expect(sql).toMatch(
      /grant select on table[\s\S]*promotion_order_usages[\s\S]*to service_role/,
    );
    expect(sql).not.toMatch(
      /grant\s+(insert|update|delete|all)[\s\S]*to\s+(anon|authenticated)/,
    );
  });

  it('keeps coupon codes and usage snapshots append-only', () => {
    expect(sql).toContain('promotion_coupon_codes_canonical_unique unique (canonical_code)');
    expect(sql).toContain('coupon codes cannot be deleted');
    expect(sql).toContain('coupon retirement cannot be reversed');
    expect(sql).toContain('promotion usage history cannot be deleted');
    expect(sql).toContain('promotion usage snapshots are immutable');
  });

  it('rotates codes transactionally and blocks discount edits after redemption', () => {
    const updateStart = sql.indexOf(
      'create or replace function public.admin_promotions_update(',
    );
    const updateEnd = sql.indexOf(
      'create or replace function public.admin_promotions_enable(',
      updateStart,
    );
    const updateBody = sql.slice(updateStart, updateEnd);

    expect(updateBody).toContain('for update');
    expect(updateBody).toContain("u.state = 'redeemed'");
    expect(updateBody).toContain('v_promotion.discount_type <> p_discount_type');
    expect(updateBody).toContain('v_promotion.discount_value <> p_discount_value');
    expect(updateBody).toMatch(
      /v_promotion\.maximum_discount_cap\s+is distinct from p_maximum_discount_cap/,
    );
    expect(updateBody).toContain('v_promotion.target_audience <> p_target_audience');
    const redeemedGuardStart = updateBody.indexOf('if v_has_redeemed_usage');
    const redeemedGuardEnd = updateBody.indexOf('end if;', redeemedGuardStart);
    const redeemedGuard = updateBody.slice(redeemedGuardStart, redeemedGuardEnd);
    expect(redeemedGuard).not.toContain('p_name');
    expect(redeemedGuard).not.toContain('p_description');
    expect(updateBody.indexOf('update public.promotion_coupon_codes')).toBeLessThan(
      updateBody.indexOf('insert into public.promotion_coupon_codes'),
    );
    expect(updateBody).toContain('promotion changed since it was loaded');
  });

  it('makes archive permanent and exposes no order or payment integration RPC', () => {
    expect(sql).toContain('promotions cannot be deleted; archive them instead');
    expect(sql).toContain('archived promotions cannot be restored');
    expect(sql).toContain('archived promotions cannot be edited');
    expect(sql).toContain('archived promotions cannot be enabled');
    expect(sql).not.toContain('create or replace function public.order_create_from_cart');
    expect(sql).not.toContain('create or replace function public.order_apply_payment_result');
    expect(sql).not.toContain('alter table public.orders');
  });

  it('locks down mutation RPC execution to service_role', () => {
    for (const functionName of [
      'admin_promotions_create',
      'admin_promotions_update',
      'admin_promotions_enable',
      'admin_promotions_disable',
      'admin_promotions_archive',
    ]) {
      expect(sql).toContain(`revoke all on function public.${functionName}`);
      const grantStart = sql.indexOf(
        `grant execute on function public.${functionName}`,
      );
      expect(grantStart).toBeGreaterThanOrEqual(0);
      expect(sql.slice(grantStart)).toMatch(/to service_role;/);
    }
  });
});
