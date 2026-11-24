import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('delivery tracking foundation migration contract (static)', () => {
  const migration = readFileSync(
    resolve(
      __dirname,
      '../../database/migrations/20261143000000_delivery_tracking_foundation.sql',
    ),
    'utf8',
  );

  it('documents global lock order including orders first', () => {
    expect(migration).toContain('GLOBAL LOCK ORDER');
    expect(migration).toMatch(
      /1\)\s*public\.orders[\s\S]*2\)\s*public\.delivery_partners[\s\S]*3\)\s*public\.order_delivery_assignments[\s\S]*4\)\s*public\.delivery_tracking_sessions[\s\S]*5\)\s*public\.delivery_location_latest/,
    );
  });

  it('provides dt_internal_lock_order and uses it before partner locks on order-referencing mutations', () => {
    expect(migration).toContain('dt_internal_lock_order');
    expect(migration).toContain('PERFORM public.dt_internal_lock_order(p_order_id)');
    expect(migration).toContain('PERFORM public.dt_internal_lock_order(v_order_id)');
    // GPS / assign / open / activate / close / complete / purge
    const lockOrderCalls = migration.match(
      /PERFORM public\.dt_internal_lock_order\(/g,
    );
    expect((lockOrderCalls ?? []).length).toBeGreaterThanOrEqual(6);
  });

  it('locks order before partners in assign and GPS paths', () => {
    const assignIdx = migration.indexOf(
      'CREATE OR REPLACE FUNCTION public.dt_assign_delivery_partner',
    );
    const assignBody = migration.slice(
      assignIdx,
      migration.indexOf(
        'CREATE OR REPLACE FUNCTION public.dt_complete_delivery_assignment',
      ),
    );
    expect(assignBody.indexOf('dt_internal_lock_order')).toBeLessThan(
      assignBody.indexOf('FOR UPDATE OF dp'),
    );

    const gpsIdx = migration.indexOf(
      'CREATE OR REPLACE FUNCTION public.dt_upsert_delivery_location',
    );
    const gpsBody = migration.slice(
      gpsIdx,
      migration.indexOf(
        'COMMENT ON FUNCTION public.dt_upsert_delivery_location',
      ),
    );
    expect(gpsBody.indexOf('dt_internal_lock_order')).toBeLessThan(
      gpsBody.indexOf('FOR UPDATE OF dp'),
    );
  });

  it('uses ON DELETE RESTRICT to orders with purge trigger', () => {
    expect(migration).toContain('REFERENCES public.orders (id) ON DELETE RESTRICT');
    expect(migration).not.toMatch(
      /REFERENCES public\.orders \(id\) ON DELETE CASCADE/,
    );
    expect(migration).toContain('dt_purge_order_tracking');
    expect(migration).toContain('BEFORE DELETE ON public.orders');
  });

  it('exposes lifecycle RPCs including complete-assignment', () => {
    expect(migration).toContain('dt_complete_delivery_assignment');
    expect(migration).toContain('dt_assign_delivery_partner');
    expect(migration).toContain('dt_upsert_delivery_location');
  });

  it('requires unassigned_at on terminal assignments', () => {
    expect(migration).toContain('AND unassigned_at IS NOT NULL');
  });

  it('restricts customer partner visibility to current assignment/session', () => {
    expect(migration).toContain("a.status = 'active'");
    expect(migration).toContain("s.status IN ('pending', 'active')");
  });

  it('revokes service_role DML and grants SELECT + RPC execute', () => {
    expect(migration).toContain(
      'GRANT SELECT ON TABLE public.delivery_partners TO service_role',
    );
    expect(migration).not.toMatch(
      /GRANT (INSERT|UPDATE|DELETE).*ON TABLE public\.delivery_partners TO service_role/,
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.dt_assign_delivery_partner(UUID, UUID, UUID, TEXT) TO service_role',
    );
  });
});
