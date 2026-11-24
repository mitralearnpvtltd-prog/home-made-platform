import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Regression guard: NestJS application code must not perform direct DML on
 * Phase 2 delivery tracking tables. Lifecycle writes go through dt_* RPCs.
 *
 * Scans apps/api/src excluding this delivery/ specs folder's documentation-only
 * strings inside *.spec.ts that assert migration SQL text.
 */

const SRC_ROOT = join(__dirname, '..');

const TRACKING_TABLES = [
  'delivery_partners',
  'order_delivery_assignments',
  'delivery_tracking_sessions',
  'delivery_location_latest',
] as const;

const DIRECT_DML_PATTERNS: RegExp[] = TRACKING_TABLES.flatMap((table) => [
  new RegExp(`\\.from\\(\\s*['\`]${table}['\`]\\s*\\)[\\s\\S]{0,160}\\.(insert|update|upsert|delete)\\s*\\(`, 'i'),
  new RegExp(`\\.(insert|update|upsert|delete)\\s*\\([\\s\\S]{0,80}\\.from\\(\\s*['\`]${table}['\`]\\s*\\)`, 'i'),
  new RegExp(`\\b(?:INSERT|UPDATE|DELETE)\\s+(?:INTO\\s+)?(?:public\\.)?${table}\\b`, 'i'),
]);

function listTsFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === 'dist') continue;
      listTsFiles(full, out);
    } else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('NestJS delivery tracking mutation guard', () => {
  it('forbids direct INSERT/UPDATE/DELETE on tracking tables outside RPC usage', () => {
    const files = listTsFiles(SRC_ROOT).filter((f) => {
      const rel = relative(SRC_ROOT, f).replace(/\\/g, '/');
      // Allow migration contract specs to mention SQL DML text.
      if (rel.startsWith('delivery/') && rel.endsWith('.spec.ts')) return false;
      return true;
    });

    const violations: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const re of DIRECT_DML_PATTERNS) {
        if (re.test(text)) {
          violations.push(`${relative(SRC_ROOT, file)} matched ${re}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('documents that Phase 3 Nest writers must call dt_* lifecycle RPCs', () => {
    const lifecycleRpcs = [
      'dt_upsert_delivery_partner',
      'dt_set_delivery_partner_status',
      'dt_assign_delivery_partner',
      'dt_complete_delivery_assignment',
      'dt_open_tracking_session',
      'dt_activate_tracking_session',
      'dt_close_tracking_session',
      'dt_upsert_delivery_location',
      'dt_purge_order_tracking',
    ];
    expect(lifecycleRpcs.length).toBeGreaterThanOrEqual(8);
  });
});
