import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('customer role assignment migration contract (static)', () => {
  const migration = readFileSync(
    resolve(
      __dirname,
      '../../database/migrations/20261145000000_customer_role_assignment.sql',
    ),
    'utf8',
  );

  const approvedProfileIds = [
    '2fd9cb36-3c21-4e85-8cd6-09d4459b84a0',
    '38532d14-21a5-40c2-9071-52f588e17aa6',
    '580c3a75-226f-4015-9e3b-6067b670b7f8',
    'b05cf59e-07f9-43d4-9332-6730080805f6',
    'd2c313a1-6d2d-4041-b090-797f9407436b',
    'd991b443-519f-40cd-a356-41a90bd4fd61',
  ];

  it('grants INSERT on user_roles to service_role without UPDATE/DELETE or client writes', () => {
    expect(migration).toMatch(
      /GRANT INSERT ON TABLE public\.user_roles TO service_role/,
    );
    expect(migration).not.toMatch(
      /GRANT\s+(UPDATE|DELETE|ALL)\b[\s\S]*user_roles[\s\S]*service_role/i,
    );
    expect(migration).not.toMatch(
      /GRANT INSERT ON TABLE public\.user_roles TO (anon|authenticated)/,
    );
  });

  it('backfills only the six approved profile UUIDs', () => {
    for (const id of approvedProfileIds) {
      expect(migration).toContain(id);
    }
    // Admin / delivery-partner audit account must not be backfilled.
    expect(migration).not.toContain('1c6bbfe5-a9a2-4277-9e5e-a135b480a6dd');
  });

  it('uses idempotent conflict handling and safety guards', () => {
    expect(migration).toContain('ON CONFLICT (profile_id, role_id) DO NOTHING');
    expect(migration).toContain("r.code = 'customer'");
    expect(migration).toContain('EXISTS');
    expect(migration).toContain('public.orders');
    expect(migration).toContain("ar.code = 'admin'");
  });

  it('does not embed personal phone numbers', () => {
    expect(migration).not.toMatch(/\+91\d{10}/);
    expect(migration).not.toMatch(/\b\d{10}\b/);
  });
});
