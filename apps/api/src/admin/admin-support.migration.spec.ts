import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('admin support migrations (static privilege/RPC contract)', () => {
  const stage1 = readFileSync(
    resolve(
      __dirname,
      '../../database/migrations/20261148000000_admin_support_tickets.sql',
    ),
    'utf8',
  );

  const corrections = readFileSync(
    resolve(
      __dirname,
      '../../database/migrations/20261149000000_admin_support_atomicity_and_search.sql',
    ),
    'utf8',
  );

  it('stage1 enables RLS and revokes client table privileges', () => {
    expect(stage1).toContain(
      'ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY',
    );
    expect(stage1).toContain(
      'ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY',
    );
    expect(stage1).toContain(
      'ALTER TABLE public.support_ticket_status_events ENABLE ROW LEVEL SECURITY',
    );
    expect(stage1).toMatch(
      /REVOKE ALL PRIVILEGES ON TABLE[\s\S]*support_tickets[\s\S]*FROM PUBLIC, anon, authenticated/,
    );
    expect(stage1).not.toMatch(
      /GRANT\s+(INSERT|UPDATE|DELETE).*support_tickets.*TO\s+(anon|authenticated)/i,
    );
  });

  it('corrections revoke sequence from clients and grant service_role only', () => {
    expect(corrections).toContain(
      'REVOKE ALL ON SEQUENCE public.support_ticket_public_id_seq',
    );
    expect(corrections).toContain(
      'FROM PUBLIC, anon, authenticated',
    );
    expect(corrections).toMatch(
      /GRANT USAGE, SELECT ON SEQUENCE public\.support_ticket_public_id_seq[\s\S]*TO service_role/,
    );
  });

  it('defines atomic message and update RPCs with search_path and execute lockdown', () => {
    expect(corrections).toContain(
      'CREATE OR REPLACE FUNCTION public.admin_support_add_message',
    );
    expect(corrections).toContain(
      'CREATE OR REPLACE FUNCTION public.admin_support_update_ticket',
    );
    expect(corrections).toContain('SET search_path = public');
    expect(corrections).toContain(
      'REVOKE ALL ON FUNCTION public.admin_support_add_message',
    );
    expect(corrections).toContain(
      'REVOKE ALL ON FUNCTION public.admin_support_update_ticket',
    );
    expect(corrections).toContain(
      'GRANT EXECUTE ON FUNCTION public.admin_support_add_message',
    );
    expect(corrections).toContain(
      'GRANT EXECUTE ON FUNCTION public.admin_support_update_ticket',
    );
    expect(corrections).toContain('TO service_role');
  });

  it('search RPCs avoid loading all customer ids in application code', () => {
    expect(corrections).toContain(
      'CREATE OR REPLACE FUNCTION public.admin_support_search_users',
    );
    expect(corrections).toContain(
      'CREATE OR REPLACE FUNCTION public.admin_support_search_admins',
    );
    expect(corrections).toContain("r.code = 'customer'");
    expect(corrections).toContain('FROM public.cooks c');
    expect(corrections).toContain('FROM public.delivery_partners dp');
  });
});
