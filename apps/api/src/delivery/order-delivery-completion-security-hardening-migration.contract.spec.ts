import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('order and delivery completion security hardening migration', () => {
  const migration = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261165000000_order_delivery_completion_security_hardening.sql',
    ),
    'utf8',
  )
    .toLowerCase()
    .replace(/\s+/g, ' ');

  function functionBody(name: string): string {
    const start = migration.indexOf(`create or replace function public.${name}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    const end = migration.indexOf('$$;', start);
    expect(end).toBeGreaterThan(start);
    return migration.slice(start, end);
  }

  function completedRetryBranch(adminCompletion = functionBody('admin_complete_order')): string {
    const start = adminCompletion.indexOf(
      "if v_order.status = 'completed' then",
    );
    const successMarker = adminCompletion.indexOf(
      "'already_completed', true",
      start,
    );
    const end = adminCompletion.indexOf(');', successMarker);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(successMarker).toBeGreaterThan(start);
    expect(end).toBeGreaterThan(successMarker);
    return adminCompletion.slice(start, end + 2);
  }

  function completedDeliveryRetryBranch(
    riderCompletion = functionBody('dt_complete_delivery_for_order'),
  ): string {
    const start = riderCompletion.indexOf('if v_completed_count = 1 then');
    const successMarker = riderCompletion.indexOf(
      "'already_completed', true",
      start,
    );
    const end = riderCompletion.indexOf(');', successMarker);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(successMarker).toBeGreaterThan(start);
    expect(end).toBeGreaterThan(successMarker);
    return riderCompletion.slice(start, end + 2);
  }

  it('requires confirmed payment and COD collection audit before Admin completion', () => {
    const adminCompletion = functionBody('admin_complete_order');

    expect(adminCompletion).toContain(
      "v_order.payment_status is distinct from 'paid'",
    );
    expect(adminCompletion).toContain("coalesce(v_order.payment_method, '') = 'cash_on_delivery'");
    expect(adminCompletion).toContain('v_order.payment_collected_at is null');
    expect(adminCompletion).toContain('v_order.payment_collected_by is null');
    expect(adminCompletion).toContain('v_order.payment_collection_source is null');
    expect(adminCompletion).toContain('v_order.cashfree_order_id is null');
    expect(adminCompletion).toContain('v_order.payment_verified_at is null');
    expect(adminCompletion).toContain(
      "v_order.status not in ('ready_for_pickup', 'completed')",
    );
    expect(adminCompletion).toContain("v_order.status = 'cancelled'");
  });

  it('rejects pending, failed, refunded, and unknown payments before retry success or cleanup', () => {
    const adminCompletion = functionBody('admin_complete_order');
    const paymentGate = adminCompletion.indexOf(
      "v_order.payment_status is distinct from 'paid'",
    );
    const completedBranch = adminCompletion.indexOf(
      "if v_order.status = 'completed' then",
    );
    const retryBranch = completedRetryBranch(adminCompletion);

    expect(paymentGate).toBeGreaterThanOrEqual(0);
    expect(completedBranch).toBeGreaterThan(paymentGate);
    expect(retryBranch).not.toContain(
      'admin_reconcile_completed_order_delivery',
    );
    expect(retryBranch).not.toContain('update public.orders');
    expect(retryBranch).toContain("'already_completed', true");
  });

  it('rejects completed COD orders with missing collection audit before retry success', () => {
    const adminCompletion = functionBody('admin_complete_order');
    const completedBranch = adminCompletion.indexOf(
      "if v_order.status = 'completed' then",
    );
    const preRetryValidation = adminCompletion.slice(0, completedBranch);
    const retryBranch = completedRetryBranch(adminCompletion);

    expect(preRetryValidation).toContain(
      "coalesce(v_order.payment_method, '') = 'cash_on_delivery'",
    );
    expect(preRetryValidation).toContain('v_order.payment_collected_at is null');
    expect(preRetryValidation).toContain('v_order.payment_collected_by is null');
    expect(preRetryValidation).toContain(
      'v_order.payment_collection_source is null',
    );
    expect(retryBranch).not.toContain(
      'admin_reconcile_completed_order_delivery',
    );
  });

  it('rejects completed online orders without Cashfree verification before retry success', () => {
    const adminCompletion = functionBody('admin_complete_order');
    const completedBranch = adminCompletion.indexOf(
      "if v_order.status = 'completed' then",
    );
    const preRetryValidation = adminCompletion.slice(0, completedBranch);

    expect(preRetryValidation).toContain('v_order.cashfree_order_id is null');
    expect(preRetryValidation).toContain('v_order.payment_verified_at is null');
    expect(preRetryValidation).toContain(
      'successful cashfree payment must be verified before order completion',
    );
  });

  it('rejects legacy completed orders without attribution without changing delivery history', () => {
    const adminCompletion = functionBody('admin_complete_order');
    const retryBranch = completedRetryBranch(adminCompletion);

    expect(retryBranch).toContain(
      'v_order.completed_at is null or v_order.completed_by is null',
    );
    expect(retryBranch).toContain(
      'manual audit and reconciliation are required',
    );
    expect(retryBranch).not.toContain(
      'admin_reconcile_completed_order_delivery',
    );
    expect(retryBranch).not.toContain('update public.orders');
    expect(retryBranch).toContain("'completed_at', v_order.completed_at");
    expect(retryBranch).toContain("'completed_by', v_order.completed_by");
  });

  it('returns valid retries without replacing attribution or repeating delivery cleanup', () => {
    const adminCompletion = functionBody('admin_complete_order');
    const completedBranch = adminCompletion.indexOf(
      "if v_order.status = 'completed' then",
    );
    const retryBranch = completedRetryBranch(adminCompletion);
    const branchEnd = adminCompletion.indexOf(
      "'already_completed', true",
      completedBranch,
    );
    const firstCompletionPath = adminCompletion.slice(branchEnd);

    expect(retryBranch).toContain('v_order.completed_at is null');
    expect(retryBranch).toContain('v_order.completed_by is null');
    expect(retryBranch).toContain("'completed_at', v_order.completed_at");
    expect(retryBranch).toContain("'completed_by', v_order.completed_by");
    expect(retryBranch).toContain("'already_completed', true");
    expect(retryBranch).not.toContain(
      'admin_reconcile_completed_order_delivery',
    );
    expect(retryBranch).not.toContain('update public.orders');
    expect(firstCompletionPath).toContain("status = 'completed'");
    expect(firstCompletionPath).toContain('completed_at = v_now');
    expect(firstCompletionPath).toContain('completed_by = p_actor_profile_id');
    expect(firstCompletionPath).toContain(
      'admin_reconcile_completed_order_delivery',
    );
    expect(firstCompletionPath).toContain("'already_completed', false");
    expect(firstCompletionPath).toContain('insert into public.order_status_events');
  });

  it('requires paid COD audit or verified Cashfree payment before rider completion', () => {
    const riderCompletion = functionBody('dt_complete_delivery_for_order');
    const retryStart = riderCompletion.indexOf(
      'if v_completed_count = 1 then',
    );

    expect(riderCompletion).toContain("v_payment_status is distinct from 'paid'");
    expect(riderCompletion).toContain("coalesce(v_payment_method, '') = 'cash_on_delivery'");
    expect(riderCompletion).toContain('v_payment_collected_at is null');
    expect(riderCompletion).toContain('v_payment_collected_by is null');
    expect(riderCompletion).toContain('v_payment_collection_source is null');
    expect(riderCompletion).toContain('v_cashfree_order_id is null');
    expect(riderCompletion).toContain('v_payment_verified_at is null');
    expect(riderCompletion).toContain("v_order_status <> 'ready_for_pickup'");
    expect(riderCompletion).toContain("v_order_status = 'cancelled'");
    expect(riderCompletion).toContain('v_partner_status is distinct from');
    expect(riderCompletion).toContain("v_partner_status is distinct from 'active'");
    expect(riderCompletion).toContain('v_partner_profile_id is distinct from p_actor_profile_id');
    expect(riderCompletion).toContain('for update of dp');
    expect(riderCompletion).toContain('for update of a');
    expect(riderCompletion.indexOf("v_order_status not in ('ready_for_pickup', 'completed')")).toBeLessThan(retryStart);
    expect(riderCompletion.indexOf("v_payment_status is distinct from 'paid'")).toBeLessThan(retryStart);
    expect(riderCompletion.indexOf("coalesce(v_payment_method, '') = 'cash_on_delivery'")).toBeLessThan(retryStart);
    expect(riderCompletion.indexOf('v_cashfree_order_id is null')).toBeLessThan(retryStart);
    expect(riderCompletion.indexOf('v_payment_verified_at is null')).toBeLessThan(retryStart);
  });

  it('rejects pending, failed, refunded, and unknown rider retry payments before database updates', () => {
    const riderCompletion = functionBody('dt_complete_delivery_for_order');
    const paymentGate = riderCompletion.indexOf(
      "v_payment_status is distinct from 'paid'",
    );
    const retryStart = riderCompletion.indexOf(
      'if v_completed_count = 1 then',
    );
    const retryBranch = completedDeliveryRetryBranch(riderCompletion);
    const firstMutation = riderCompletion.indexOf(
      'update public.delivery_tracking_sessions',
    );

    expect(paymentGate).toBeGreaterThanOrEqual(0);
    expect(paymentGate).toBeLessThan(retryStart);
    expect(firstMutation).toBeGreaterThan(retryStart);
    expect(retryBranch).not.toContain('update public.');
    expect(retryBranch).not.toContain('insert into public.');
    expect(retryBranch).not.toContain('delete from public.');
  });

  it.each(['pending', 'failed', 'refunded', 'unknown'])(
    'uses the paid-only gate before retry for %s payment',
    (paymentStatus) => {
      const riderCompletion = functionBody('dt_complete_delivery_for_order');
      const paymentGate = riderCompletion.indexOf(
        "v_payment_status is distinct from 'paid'",
      );
      const retryStart = riderCompletion.indexOf(
        'if v_completed_count = 1 then',
      );

      expect(paymentStatus).not.toBe('paid');
      expect(paymentGate).toBeGreaterThanOrEqual(0);
      expect(paymentGate).toBeLessThan(retryStart);
    },
  );

  it('rejects rider retries with missing COD audit or Cashfree verification before updates', () => {
    const riderCompletion = functionBody('dt_complete_delivery_for_order');
    const retryStart = riderCompletion.indexOf(
      'if v_completed_count = 1 then',
    );
    const beforeRetry = riderCompletion.slice(0, retryStart);
    const firstMutation = riderCompletion.indexOf(
      'update public.delivery_tracking_sessions',
    );

    expect(beforeRetry).toContain('v_payment_collected_at is null');
    expect(beforeRetry).toContain('v_payment_collected_by is null');
    expect(beforeRetry).toContain('v_payment_collection_source is null');
    expect(beforeRetry).toContain('v_cashfree_order_id is null');
    expect(beforeRetry).toContain('v_payment_verified_at is null');
    expect(firstMutation).toBeGreaterThan(retryStart);
  });

  it('rejects invalid and cancelled rider retry order states before database updates', () => {
    const riderCompletion = functionBody('dt_complete_delivery_for_order');
    const retryStart = riderCompletion.indexOf(
      'if v_completed_count = 1 then',
    );
    const cancelledGate = riderCompletion.indexOf(
      "v_order_status = 'cancelled'",
    );
    const validStateGate = riderCompletion.indexOf(
      "v_order_status not in ('ready_for_pickup', 'completed')",
    );

    expect(cancelledGate).toBeGreaterThanOrEqual(0);
    expect(validStateGate).toBeGreaterThanOrEqual(0);
    expect(cancelledGate).toBeLessThan(retryStart);
    expect(validStateGate).toBeLessThan(retryStart);
  });

  it('verifies retry rider ownership and active partner under locks without mutating completed history', () => {
    const riderCompletion = functionBody('dt_complete_delivery_for_order');
    const retryBranch = completedDeliveryRetryBranch(riderCompletion);

    expect(retryBranch).toContain('for update of dp');
    expect(retryBranch).toContain('for update of a');
    expect(retryBranch).toContain(
      'v_partner_profile_id is distinct from p_actor_profile_id',
    );
    expect(retryBranch).toContain("v_partner_status is distinct from 'active'");
    expect(retryBranch).toContain('only the rider who completed this delivery may retry completion');
    expect(retryBranch).toContain("'completed_at', v_assignment.completed_at");
    expect(retryBranch).toContain("'completed_by', v_assignment.completed_by");
    expect(retryBranch).toContain("'already_completed', true");
    expect(retryBranch).not.toContain('update public.');
    expect(retryBranch).not.toContain('insert into public.');
    expect(retryBranch).not.toContain('delete from public.');
  });

  it('keeps first-time eligible rider completion and records its actor/time', () => {
    const riderCompletion = functionBody('dt_complete_delivery_for_order');
    const retryStart = riderCompletion.indexOf(
      'if v_completed_count = 1 then',
    );
    const retryBranch = completedDeliveryRetryBranch(riderCompletion);
    const firstCompletionPath = riderCompletion.slice(
      retryStart + retryBranch.length,
    );

    expect(firstCompletionPath).toContain("a.status = 'active'");
    expect(firstCompletionPath).toContain('update public.delivery_tracking_sessions');
    expect(firstCompletionPath).toContain('update public.order_delivery_assignments');
    expect(firstCompletionPath).toContain("status = 'completed'");
    expect(firstCompletionPath).toContain('completed_at = v_now');
    expect(firstCompletionPath).toContain('completed_by = p_actor_profile_id');
    expect(firstCompletionPath).toContain("'already_completed', false");
  });

  it('rejects assignments on terminal orders and prevents completed assignments from reopening', () => {
    const assignmentGuard = functionBody('dt_prevent_assignment_after_completion');
    const assignmentRpc = functionBody('dt_assign_delivery_partner');

    expect(migration).toContain(
      'before insert or update on public.order_delivery_assignments',
    );
    expect(assignmentGuard).toContain("v_order_status in ('completed', 'cancelled')");
    expect(assignmentGuard).toContain("old.status = 'completed'");
    expect(assignmentGuard).toContain('completed delivery assignments are immutable');
    expect(assignmentGuard).toContain("new.status not in ('reassigned', 'cancelled', 'completed')");
    expect(assignmentRpc).toContain('perform public.dt_internal_lock_order(p_order_id)');
    expect(assignmentRpc).toContain("v_order_status in ('completed', 'cancelled')");
  });

  it('completes active assignments and tracking sessions with Admin attribution without deleting history', () => {
    const reconciliation = functionBody('admin_reconcile_completed_order_delivery');
    const adminCompletion = functionBody('admin_complete_order');

    expect(reconciliation).toContain('for update of dp');
    expect(reconciliation).toContain('for update of a');
    expect(reconciliation).toContain("status = 'completed'");
    expect(reconciliation).toContain('completed_by = coalesce(a.completed_by, p_actor_profile_id)');
    expect(reconciliation).toContain('completed_at = coalesce(a.completed_at, p_completed_at)');
    expect(reconciliation).toContain("status = 'completed'");
    expect(reconciliation).toContain('ended_at = coalesce(s.ended_at, p_completed_at)');
    expect(adminCompletion).toContain(
      'admin_reconcile_completed_order_delivery( p_order_id, p_actor_profile_id, v_now )',
    );
    expect(migration).not.toContain('delete from public.order_delivery_assignments');
    expect(migration).not.toContain('delete from public.delivery_tracking_sessions');
  });

  it('retains restricted SECURITY DEFINER execution on replaced RPCs', () => {
    for (const name of [
      'dt_assign_delivery_partner',
      'admin_complete_order',
      'dt_complete_delivery_for_order',
      'dt_complete_delivery_assignment',
    ]) {
      expect(functionBody(name)).toContain('security definer');
      expect(functionBody(name)).toContain("set search_path = ''");
    }

    expect(migration).toContain(
      'alter function public.dt_assign_delivery_partner(uuid, uuid, uuid, text) owner to postgres',
    );
    expect(migration).toContain(
      'grant execute on function public.dt_assign_delivery_partner(uuid, uuid, uuid, text) to service_role',
    );
    expect(migration).toContain(
      'grant execute on function public.admin_complete_order(uuid, uuid) to service_role',
    );
    expect(migration).toContain(
      'grant execute on function public.dt_complete_delivery_for_order(uuid, uuid) to service_role',
    );
    expect(migration).toContain(
      'grant execute on function public.dt_complete_delivery_assignment(uuid) to service_role',
    );
  });
});
