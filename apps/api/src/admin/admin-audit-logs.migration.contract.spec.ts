import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../database/migrations/20261169000000_admin_audit_logs.sql',
  ),
  'utf8',
);

describe('Admin audit logs migration contract', () => {
  it('creates a constrained unified audit table and read-only service view', () => {
    expect(migration).toMatch(/CREATE TABLE public\.admin_audit_events/i);
    expect(migration).toContain(
      "CHECK (status IN ('started', 'success', 'failed'))",
    );
    expect(migration).toContain('started_event_id UUID REFERENCES public.admin_audit_events(id)');
    expect(migration).toContain('CREATE VIEW public.admin_audit_incomplete_actions');
    expect(migration).toContain("WHERE event.status <> 'started'");
    expect(migration).toContain("category IN (");
    expect(migration).toContain('admin_audit_metadata_is_safe(metadata)');
    expect(migration).toContain('CREATE VIEW public.admin_audit_events_read');
    expect(migration).toContain('GRANT SELECT ON public.admin_audit_events_read TO service_role');
  });

  it('protects new audit events from direct client access and mutation', () => {
    expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
    expect(migration).toMatch(
      /REVOKE ALL ON public\.admin_audit_events[\s\S]*?FROM PUBLIC, anon, authenticated, service_role/i,
    );
    expect(migration).toContain(
      'GRANT SELECT, INSERT ON public.admin_audit_events TO service_role',
    );
    expect(migration).toMatch(
      /BEFORE UPDATE OR DELETE ON public\.admin_audit_events[\s\S]*?admin_audit_events_immutable/i,
    );
  });

  it('mirrors and backfills only actual legacy role/permission history', () => {
    expect(migration).toContain(
      'AFTER INSERT ON public.admin_access_change_history',
    );
    expect(migration).toMatch(
      /FROM public\.admin_access_change_history AS history[\s\S]*?ON CONFLICT \(legacy_source_id\) DO NOTHING/i,
    );
    expect(migration).not.toMatch(
      /(?:DROP|TRUNCATE)\s+(?:TABLE\s+)?public\.(?:admin_access_change_history|admin_role_permissions|user_roles|roles)/i,
    );
    expect(migration).not.toMatch(
      /INSERT\s+INTO\s+public\.(?:admin_role_permissions|user_roles|roles)\b/i,
    );
  });

  it('does not insert or grant audit-log permissions to any role', () => {
    expect(migration).not.toMatch(
      /INSERT\s+INTO\s+public\.admin_role_permissions[\s\S]*?settings_security\.audit_logs/i,
    );
    expect(migration).not.toContain('settings_security.audit_logs');
  });

  it('correlates role and permission history only by an explicit started-event ID', () => {
    expect(migration).toContain(
      'p_audit_started_event_id UUID',
    );
    expect(migration).toMatch(
      /set_config\(\s*'aahaa\.audit_started_event_id'/,
    );
    expect(migration).toContain(
      "current_setting('aahaa.audit_started_event_id', true)",
    );
    expect(migration).toContain(
      'started.id = v_request_started_event_id',
    );
    expect(migration).toContain(
      "RAISE EXCEPTION 'Audit correlation does not match the history change'",
    );
    expect(migration).not.toContain('pg_advisory_xact_lock');
    expect(migration).not.toContain('ORDER BY started.occurred_at');
    expect(migration).toContain(
      'CREATE OR REPLACE FUNCTION public.admin_save_role_permissions(',
    );
    expect(migration).toContain(
      'CREATE OR REPLACE FUNCTION public.admin_assign_supported_role(',
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.admin_save_role_permissions(UUID, TEXT, TEXT[], UUID)',
    );
    expect(migration).toContain("'auditOutcomeRecorded', v_audit_outcome_recorded");
    expect(migration).toContain('CREATE VIEW public.admin_audit_incomplete_actions');
  });
});
