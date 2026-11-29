import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('Admin notification management migration contract', () => {
  const migration = readFileSync(
    resolve(
      __dirname,
      '../../database/migrations/20261171000000_admin_notification_management.sql',
    ),
    'utf8',
  );

  it('adds validated classification, priority, and reversible archive fields', () => {
    expect(migration).toContain('ADD COLUMN admin_category TEXT');
    expect(migration).toContain("priority TEXT NOT NULL DEFAULT 'normal'");
    expect(migration).toContain('archived_at TIMESTAMPTZ');
    expect(migration).toContain(
      'archived_by UUID REFERENCES public.profiles (id) ON DELETE SET NULL',
    );
    expect(migration).toContain('notifications_priority_check');
    expect(migration).toContain('notifications_admin_category_check');
    expect(migration).toContain('notifications_admin_created_idx');
  });

  it('conservatively backfills known categories and leaves promotions unclassified', () => {
    expect(migration).toContain(
      "WHEN source_event_key LIKE 'payment_confirmed:%' THEN 'payment'",
    );
    expect(migration).toContain("WHEN category = 'order_updates' THEN 'orders'");
    expect(migration).toContain(
      "WHEN category = 'nearby_home_cooks' THEN 'home_chefs'",
    );
    expect(migration).toContain("WHEN category = 'general_updates' THEN 'system_updates'");
    expect(migration).toContain('ELSE NULL');
    expect(migration).not.toMatch(/\bDELETE\s+FROM\s+public\.notifications\b/i);
  });
});
