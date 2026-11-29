import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const migration = readFileSync(
  join(
    __dirname,
    '../../database/migrations/20261174000000_customer_permissions_backend_support.sql',
  ),
  'utf8',
);

describe('Customer permission backend migration contract', () => {
  it('keeps new address rows inaccessible to direct application writes', () => {
    expect(migration).toMatch(
      /REVOKE ALL PRIVILEGES ON TABLE public\.customer_delivery_addresses\s+FROM PUBLIC, anon, authenticated, service_role/i,
    );
    expect(migration).toMatch(
      /GRANT SELECT ON TABLE public\.customer_delivery_addresses TO service_role/i,
    );
    expect(migration).toMatch(
      /WHERE a\.id = p_address_id\s+AND a\.profile_id = p_profile_id/i,
    );
  });

  it('restricts database mutation RPCs to the trusted service role', () => {
    expect(migration).toMatch(
      /REVOKE ALL ON FUNCTION public\.customer_delete_delivery_address\(UUID, UUID\)\s+FROM PUBLIC, anon, authenticated, service_role/i,
    );
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.customer_delete_delivery_address\(UUID, UUID\)\s+TO service_role/i,
    );
    expect(migration).toMatch(
      /o\.id = p_order_id\s+AND o\.user_id = p_customer_profile_id/i,
    );
  });

  it('enforces the existing kitchen time window for reorder only', () => {
    expect(migration).toMatch(
      /SELECT k\.is_active,\s*k\.availability_start,\s*k\.availability_end\s+INTO v_kitchen_active, v_availability_start, v_availability_end/i,
    );
    expect(migration).toMatch(
      /\(statement_timestamp\(\) AT TIME ZONE 'Asia\/Kolkata'\)::time >= v_availability_start\s+AND \(statement_timestamp\(\) AT TIME ZONE 'Asia\/Kolkata'\)::time < v_availability_end/i,
    );
    expect(migration).not.toContain('LOCALTIME');
    expect(migration).toContain(
      'The original kitchen is outside its availability window',
    );
  });

  it('stores reversible account status separately without changing profile privileges', () => {
    expect(migration).toMatch(
      /CREATE TABLE public\.customer_account_deactivations\s*\(\s*profile_id UUID PRIMARY KEY REFERENCES public\.profiles \(id\) ON DELETE CASCADE,\s*deactivated_at TIMESTAMPTZ NOT NULL DEFAULT now\(\)/i,
    );
    expect(migration).toMatch(
      /ALTER TABLE public\.customer_account_deactivations ENABLE ROW LEVEL SECURITY/i,
    );
    expect(migration).toMatch(
      /REVOKE ALL PRIVILEGES ON TABLE public\.customer_account_deactivations\s+FROM PUBLIC, anon, authenticated, service_role/i,
    );
    expect(migration).toMatch(
      /GRANT SELECT, INSERT, UPDATE, DELETE\s+ON TABLE public\.customer_account_deactivations TO service_role/i,
    );
    expect(migration).not.toMatch(
      /(?:ALTER TABLE public\.profiles|REVOKE|GRANT)[\s\S]{0,100}(?:customer_deactivated_at|UPDATE ON TABLE public\.profiles|INSERT ON TABLE public\.profiles)/i,
    );
    expect(migration).not.toContain('customer_deactivated_at');
  });

  it('does not assign Customer roles or grant permissions', () => {
    expect(migration).not.toMatch(/INSERT\s+INTO\s+public\.user_roles/i);
    expect(migration).not.toMatch(
      /INSERT\s+INTO\s+public\.admin_role_permissions/i,
    );
  });
});
