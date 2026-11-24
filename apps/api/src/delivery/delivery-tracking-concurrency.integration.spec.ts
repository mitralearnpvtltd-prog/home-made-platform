import { execFileSync, spawn, spawnSync } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { resolve } from 'path';
import { URL } from 'url';

/**
 * LIVE PostgreSQL tests — ONLY against a runner-created temporary database on
 * loopback. Never against an arbitrary supplied application database URL.
 *
 * Opt-in:
 *   AAHAA_PG_INTEGRATION=1
 *   AAHAA_PG_ADMIN_URL=postgres://USER:PASS@127.0.0.1:5432/postgres
 *
 * Prerequisites: local PostgreSQL + `psql` on PATH; admin role can CREATE/DROP DATABASE.
 * If prerequisites are missing, opt-in fails closed (does not silently skip).
 */

const wantLive = process.env.AAHAA_PG_INTEGRATION === '1';
const adminUrl = process.env.AAHAA_PG_ADMIN_URL ?? '';

const sqlHarness = resolve(
  __dirname,
  '../../database/tests/delivery_tracking_concurrency.sql',
);
const bootstrapSql = resolve(
  __dirname,
  '../../database/tests/delivery_tracking_temp_bootstrap.sql',
);
const migrationSql = resolve(
  __dirname,
  '../../database/migrations/20261143000000_delivery_tracking_foundation.sql',
);

type RpcResult = {
  ok: boolean;
  out: string;
  err: string;
  kind: 'ok' | 'business' | 'timeout' | 'db_error';
};

type TrackedIds = {
  orderIds: string[];
  partnerIds: string[];
};

let tempDbName = '';
let tempDbUrl = '';
let runnerId = '';
let customerA = '';
let customerB = '';
let partnerProfileA = '';
let partnerProfileB = '';
let kitchenId = '';

function psqlAvailable(): boolean {
  return spawnSync('psql', ['--version'], { encoding: 'utf8' }).status === 0;
}

function assertLoopbackAdminUrl(urlStr: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error('AAHAA_PG_ADMIN_URL is not a valid URL');
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new Error('AAHAA_PG_ADMIN_URL must be postgres(ql)://');
  }
  const host = (parsed.hostname || '').toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(
      `Refusing: admin host must be loopback (127.0.0.1|localhost), got "${host}"`,
    );
  }
  if (/(supabase\.co|supabase\.com|pooler\.supabase)/i.test(urlStr)) {
    throw new Error('Refusing: Supabase / shared hosts are not allowed');
  }
  return parsed;
}

function adminPsql(args: string[], url = adminUrl): string {
  const r = spawnSync(
    'psql',
    [url, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', ...args],
    { encoding: 'utf8', env: process.env, timeout: 120_000 },
  );
  if (r.status !== 0) {
    throw new Error(`psql failed (${r.status}): ${r.stderr || r.stdout || ''}`);
  }
  return (r.stdout ?? '').trim();
}

function dbPsql(args: string[]): string {
  return adminPsql(args, tempDbUrl);
}

function classifyError(err: string): RpcResult['kind'] {
  const e = err.toLowerCase();
  if (
    e.includes('gps updates require') ||
    e.includes('is not active') ||
    e.includes('must be pending') ||
    e.includes('cannot assign') ||
    e.includes('cannot activate') ||
    e.includes('not found or already deleted') ||
    (e.includes('order ') && e.includes('not found')) ||
    (e.includes('tracking session') && e.includes('not found')) ||
    (e.includes('assignment') && e.includes('not found'))
  ) {
    return 'business';
  }
  if (e.includes('deadlock') || e.includes('40p01')) return 'db_error';
  if (e.includes('timeout') || e.includes('canceling statement')) return 'timeout';
  return 'db_error';
}

function psqlAsync(sql: string): Promise<RpcResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(
      'psql',
      [tempDbUrl, '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A', '-c', sql],
      { env: process.env },
    );
    let out = '';
    let err = '';
    let settled = false;
    const finish = (result: RpcResult) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ ok: false, out, err: err || 'timeout', kind: 'timeout' });
    }, 60_000);
    child.stdout?.on('data', (c: Buffer | string) => {
      out += c.toString();
    });
    child.stderr?.on('data', (c: Buffer | string) => {
      err += c.toString();
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        finish({ ok: true, out: out.trim(), err: err.trim(), kind: 'ok' });
      } else {
        finish({
          ok: false,
          out: out.trim(),
          err: err.trim(),
          kind: classifyError(err),
        });
      }
    });
  });
}

function createTempDatabase(): void {
  if (!wantLive) return;
  if (!adminUrl) {
    throw new Error(
      'AAHAA_PG_INTEGRATION=1 requires AAHAA_PG_ADMIN_URL to a local loopback postgres',
    );
  }
  if (!psqlAvailable()) {
    throw new Error(
      'Fail closed: psql not on PATH. Install local PostgreSQL client tools to run live tests.',
    );
  }
  assertLoopbackAdminUrl(adminUrl);

  runnerId = randomUUID();
  tempDbName = `aahaa_dt_${runnerId.replace(/-/g, '').slice(0, 16)}`;
  adminPsql(['-c', `CREATE DATABASE ${tempDbName};`]);

  const parsed = new URL(adminUrl);
  parsed.pathname = `/${tempDbName}`;
  tempDbUrl = parsed.toString();

  execFileSync('psql', [tempDbUrl, '-v', 'ON_ERROR_STOP=1', '-f', bootstrapSql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  });
  dbPsql([
    '-c',
    `INSERT INTO public._aahaa_dt_runner_meta (runner_id) VALUES ('${runnerId}');`,
  ]);
  const proof = dbPsql([
    '-c',
    `SELECT runner_id FROM public._aahaa_dt_runner_meta WHERE runner_id = '${runnerId}';`,
  ]);
  if (proof !== runnerId) {
    throw new Error('Fail closed: temporary database runner proof row missing');
  }

  execFileSync(
    'psql',
    [tempDbUrl, '-v', 'ON_ERROR_STOP=1', '-f', migrationSql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 },
  );

  // Seed identities owned by this runner (never touch external rows).
  customerA = randomUUID();
  customerB = randomUUID();
  partnerProfileA = randomUUID();
  partnerProfileB = randomUUID();
  kitchenId = randomUUID();
  dbPsql([
    '-c',
    `
    INSERT INTO public.profiles (id) VALUES
      ('${customerA}'::uuid), ('${customerB}'::uuid),
      ('${partnerProfileA}'::uuid), ('${partnerProfileB}'::uuid);
    INSERT INTO public.kitchens (id) VALUES ('${kitchenId}'::uuid);
    `,
  ]);
}

function dropTempDatabase(): void {
  if (!tempDbName || !adminUrl) return;
  try {
    adminPsql([
      '-c',
      `
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE datname = '${tempDbName}' AND pid <> pg_backend_pid();
      `,
    ]);
  } catch {
    /* best-effort */
  }
  try {
    adminPsql(['-c', `DROP DATABASE IF EXISTS ${tempDbName};`]);
  } catch (e) {
    // Surface cleanup failure after tests.
    // eslint-disable-next-line no-console
    console.error('Failed to DROP temporary database', tempDbName, e);
    throw e;
  }
  tempDbName = '';
  tempDbUrl = '';
}

function newTracked(): TrackedIds {
  return { orderIds: [], partnerIds: [] };
}

function cleanupTracked(tracked: TrackedIds, label: string): void {
  const failures: string[] = [];
  for (const orderId of [...tracked.orderIds].reverse()) {
    try {
      dbPsql(['-c', `SELECT public.dt_purge_order_tracking('${orderId}'::uuid);`]);
      dbPsql(['-c', `DELETE FROM public.orders WHERE id = '${orderId}'::uuid;`]);
    } catch (e) {
      failures.push(`order=${orderId}: ${(e as Error).message}`);
    }
  }
  for (const partnerId of [...tracked.partnerIds].reverse()) {
    try {
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerId}'::uuid, 'inactive');`,
      ]);
      dbPsql([
        '-c',
        `DELETE FROM public.delivery_location_latest WHERE delivery_partner_id = '${partnerId}'::uuid;`,
      ]);
      dbPsql([
        '-c',
        `DELETE FROM public.delivery_tracking_sessions WHERE delivery_partner_id = '${partnerId}'::uuid;`,
      ]);
      dbPsql([
        '-c',
        `DELETE FROM public.order_delivery_assignments WHERE delivery_partner_id = '${partnerId}'::uuid;`,
      ]);
      dbPsql([
        '-c',
        `DELETE FROM public.delivery_partners WHERE id = '${partnerId}'::uuid;`,
      ]);
    } catch (e) {
      failures.push(`partner=${partnerId}: ${(e as Error).message}`);
    }
  }
  if (failures.length) {
    throw new Error(`Cleanup failed for ${label}: ${failures.join(' | ')}`);
  }
}

function createOrder(userId: string, tracked: TrackedIds): string {
  const id = dbPsql([
    '-c',
    `
    INSERT INTO public.orders (
      order_number, user_id, kitchen_id, idempotency_key
    ) VALUES (
      'DT-' || substr(replace(gen_random_uuid()::text,'-',''),1,12),
      '${userId}'::uuid,
      '${kitchenId}'::uuid,
      'dt-' || gen_random_uuid()::text
    ) RETURNING id;
    `,
  ]);
  tracked.orderIds.push(id);
  return id;
}

function upsertPartner(profileId: string, name: string, tracked: TrackedIds): string {
  const id = dbPsql([
    '-c',
    `SELECT public.dt_upsert_delivery_partner('${profileId}'::uuid, '${name}');`,
  ]);
  tracked.partnerIds.push(id);
  return id;
}

const describeLive = wantLive ? describe : describe.skip;

describe('delivery tracking concurrency artifacts (static)', () => {
  it('ships harness, bootstrap, and foundation migration', () => {
    expect(existsSync(sqlHarness)).toBe(true);
    expect(existsSync(bootstrapSql)).toBe(true);
    expect(existsSync(migrationSql)).toBe(true);
    const migration = readFileSync(migrationSql, 'utf8');
    expect(migration).toContain('dt_internal_lock_order');
    expect(migration).toMatch(/GLOBAL LOCK ORDER[\s\S]*public\.orders/);
    expect(migration).toContain(
      'PERFORM public.dt_internal_lock_order(v_order_id)',
    );
  });
});

describeLive('delivery tracking live Postgres (temp loopback DB only)', () => {
  beforeAll(() => {
    createTempDatabase();
  });

  afterAll(() => {
    dropTempDatabase();
  });

  it('passes catalog / privilege checks on the runner DB', () => {
    execFileSync('psql', [tempDbUrl, '-v', 'ON_ERROR_STOP=1', '-f', sqlHarness], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60_000,
    });
  });

  it('C1: concurrent GPS and session cancel — no deadlock; valid final state', async () => {
    const tracked = newTracked();
    try {
      const orderId = createOrder(customerA, tracked);
      const partnerId = upsertPartner(partnerProfileA, 'A C1', tracked);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerId}'::uuid, 'active');`,
      ]);
      const assignmentId = dbPsql([
        '-c',
        `SELECT public.dt_assign_delivery_partner('${orderId}'::uuid, '${partnerId}'::uuid);`,
      ]);
      const sessionId = dbPsql([
        '-c',
        `SELECT public.dt_open_tracking_session('${assignmentId}'::uuid);`,
      ]);
      dbPsql([
        '-c',
        `SELECT public.dt_activate_tracking_session('${sessionId}'::uuid);`,
      ]);

      const [gps, cancel] = await Promise.all([
        psqlAsync(
          `SELECT public.dt_upsert_delivery_location('${sessionId}'::uuid, 12.9716, 77.5946, now());`,
        ),
        psqlAsync(
          `SELECT public.dt_close_tracking_session('${sessionId}'::uuid, 'cancelled');`,
        ),
      ]);

      expect(gps.kind).not.toBe('timeout');
      expect(cancel.kind).not.toBe('timeout');
      expect(gps.kind).not.toBe('db_error');
      expect(cancel.kind).not.toBe('db_error');
      expect(cancel.kind === 'ok' || cancel.kind === 'business').toBe(true);
      expect(gps.kind === 'ok' || gps.kind === 'business').toBe(true);
      expect(
        dbPsql([
          '-c',
          `SELECT status FROM public.delivery_tracking_sessions WHERE id = '${sessionId}'::uuid;`,
        ]),
      ).toBe('cancelled');
    } finally {
      cleanupTracked(tracked, 'C1');
    }
  });

  it('C2: concurrent GPS and reassignment — GPS result asserted', async () => {
    const tracked = newTracked();
    try {
      const orderId = createOrder(customerA, tracked);
      const partnerA = upsertPartner(partnerProfileA, 'A C2', tracked);
      const partnerB = upsertPartner(partnerProfileB, 'B C2', tracked);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerA}'::uuid, 'active');`,
      ]);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerB}'::uuid, 'active');`,
      ]);
      const assignmentId = dbPsql([
        '-c',
        `SELECT public.dt_assign_delivery_partner('${orderId}'::uuid, '${partnerA}'::uuid);`,
      ]);
      const sessionId = dbPsql([
        '-c',
        `SELECT public.dt_open_tracking_session('${assignmentId}'::uuid);`,
      ]);
      dbPsql([
        '-c',
        `SELECT public.dt_activate_tracking_session('${sessionId}'::uuid);`,
      ]);

      const [gps, reassign] = await Promise.all([
        psqlAsync(
          `SELECT public.dt_upsert_delivery_location('${sessionId}'::uuid, 12.9716, 77.5946, now());`,
        ),
        psqlAsync(
          `SELECT public.dt_assign_delivery_partner('${orderId}'::uuid, '${partnerB}'::uuid);`,
        ),
      ]);

      expect(reassign.kind).toBe('ok');
      expect(gps.kind).not.toBe('timeout');
      expect(gps.kind).not.toBe('db_error');
      expect(gps.kind === 'ok' || gps.kind === 'business').toBe(true);
      expect(
        dbPsql([
          '-c',
          `SELECT status FROM public.delivery_tracking_sessions WHERE id = '${sessionId}'::uuid;`,
        ]),
      ).toBe('cancelled');

      const gpsAfter = await psqlAsync(
        `SELECT public.dt_upsert_delivery_location('${sessionId}'::uuid, 12.98, 77.60, now());`,
      );
      expect(gpsAfter.kind).toBe('business');
    } finally {
      cleanupTracked(tracked, 'C2');
    }
  });

  it('C3: assign || deactivate — inactive partner has no active assignment', async () => {
    const tracked = newTracked();
    try {
      const orderId = createOrder(customerA, tracked);
      const partnerA = upsertPartner(partnerProfileA, 'A C3', tracked);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerA}'::uuid, 'active');`,
      ]);

      const [assign, deactivate] = await Promise.all([
        psqlAsync(
          `SELECT public.dt_assign_delivery_partner('${orderId}'::uuid, '${partnerA}'::uuid);`,
        ),
        psqlAsync(
          `SELECT public.dt_set_delivery_partner_status('${partnerA}'::uuid, 'inactive');`,
        ),
      ]);

      expect(assign.kind).not.toBe('timeout');
      expect(deactivate.kind).not.toBe('timeout');
      expect(assign.kind).not.toBe('db_error');
      expect(deactivate.kind).not.toBe('db_error');

      const partnerStatus = dbPsql([
        '-c',
        `SELECT status FROM public.delivery_partners WHERE id = '${partnerA}'::uuid;`,
      ]);
      const activeCount = dbPsql([
        '-c',
        `SELECT count(*)::text FROM public.order_delivery_assignments
         WHERE delivery_partner_id = '${partnerA}'::uuid AND status = 'active';`,
      ]);
      if (partnerStatus !== 'active') {
        expect(activeCount).toBe('0');
      }
      if (activeCount !== '0') {
        expect(partnerStatus).toBe('active');
      }
      expect(assign.kind === 'ok' || deactivate.kind === 'ok').toBe(true);
    } finally {
      cleanupTracked(tracked, 'C3');
    }
  });

  it('C4: activate || reassignment', async () => {
    const tracked = newTracked();
    try {
      const orderId = createOrder(customerA, tracked);
      const partnerA = upsertPartner(partnerProfileA, 'A C4', tracked);
      const partnerB = upsertPartner(partnerProfileB, 'B C4', tracked);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerA}'::uuid, 'active');`,
      ]);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerB}'::uuid, 'active');`,
      ]);
      const assignmentId = dbPsql([
        '-c',
        `SELECT public.dt_assign_delivery_partner('${orderId}'::uuid, '${partnerA}'::uuid);`,
      ]);
      const sessionId = dbPsql([
        '-c',
        `SELECT public.dt_open_tracking_session('${assignmentId}'::uuid);`,
      ]);

      const [activate, reassign] = await Promise.all([
        psqlAsync(
          `SELECT public.dt_activate_tracking_session('${sessionId}'::uuid);`,
        ),
        psqlAsync(
          `SELECT public.dt_assign_delivery_partner('${orderId}'::uuid, '${partnerB}'::uuid);`,
        ),
      ]);

      expect(reassign.kind).toBe('ok');
      expect(activate.kind).not.toBe('timeout');
      expect(activate.kind).not.toBe('db_error');
      expect(
        dbPsql([
          '-c',
          `SELECT status FROM public.order_delivery_assignments WHERE id = '${assignmentId}'::uuid;`,
        ]),
      ).toBe('reassigned');
      expect(
        dbPsql([
          '-c',
          `SELECT status FROM public.delivery_tracking_sessions WHERE id = '${sessionId}'::uuid;`,
        ]),
      ).toBe('cancelled');
    } finally {
      cleanupTracked(tracked, 'C4');
    }
  });

  it('order_delete_for_user || GPS — valid outcomes only', async () => {
    const tracked = newTracked();
    try {
      const orderId = createOrder(customerA, tracked);
      const partnerId = upsertPartner(partnerProfileA, 'A DEL', tracked);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerId}'::uuid, 'active');`,
      ]);
      const assignmentId = dbPsql([
        '-c',
        `SELECT public.dt_assign_delivery_partner('${orderId}'::uuid, '${partnerId}'::uuid);`,
      ]);
      const sessionId = dbPsql([
        '-c',
        `SELECT public.dt_open_tracking_session('${assignmentId}'::uuid);`,
      ]);
      dbPsql([
        '-c',
        `SELECT public.dt_activate_tracking_session('${sessionId}'::uuid);`,
      ]);

      const [gps, del] = await Promise.all([
        psqlAsync(
          `SELECT public.dt_upsert_delivery_location('${sessionId}'::uuid, 12.9716, 77.5946, now());`,
        ),
        psqlAsync(
          `SELECT public.order_delete_for_user('${customerA}'::uuid, '${orderId}'::uuid);`,
        ),
      ]);

      expect(gps.kind).not.toBe('timeout');
      expect(del.kind).not.toBe('timeout');
      expect(gps.kind).not.toBe('db_error');
      expect(del.kind).not.toBe('db_error');

      // Valid: delete succeeds (true/empty) and GPS ok|business; no orphans.
      expect(del.kind).toBe('ok');
      expect(gps.kind === 'ok' || gps.kind === 'business').toBe(true);

      const orderGone = dbPsql([
        '-c',
        `SELECT count(*)::text FROM public.orders WHERE id = '${orderId}'::uuid;`,
      ]);
      expect(orderGone).toBe('0');
      tracked.orderIds = tracked.orderIds.filter((id) => id !== orderId);

      expect(
        dbPsql([
          '-c',
          `SELECT count(*)::text FROM public.delivery_tracking_sessions WHERE id = '${sessionId}'::uuid;`,
        ]),
      ).toBe('0');
      expect(
        dbPsql([
          '-c',
          `SELECT count(*)::text FROM public.order_delivery_assignments WHERE id = '${assignmentId}'::uuid;`,
        ]),
      ).toBe('0');
      expect(
        dbPsql([
          '-c',
          `SELECT count(*)::text FROM public.delivery_location_latest WHERE tracking_session_id = '${sessionId}'::uuid;`,
        ]),
      ).toBe('0');
    } finally {
      cleanupTracked(tracked, 'order-delete');
    }
  });

  it('RLS isolation on temp DB', () => {
    const tracked = newTracked();
    try {
      const orderA = createOrder(customerA, tracked);
      const orderB = createOrder(customerB, tracked);
      const partnerA = upsertPartner(partnerProfileA, 'RLS A', tracked);
      const partnerB = upsertPartner(partnerProfileB, 'RLS B', tracked);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerA}'::uuid, 'active');`,
      ]);
      dbPsql([
        '-c',
        `SELECT public.dt_set_delivery_partner_status('${partnerB}'::uuid, 'active');`,
      ]);
      const assignA = dbPsql([
        '-c',
        `SELECT public.dt_assign_delivery_partner('${orderA}'::uuid, '${partnerA}'::uuid);`,
      ]);
      const assignB = dbPsql([
        '-c',
        `SELECT public.dt_assign_delivery_partner('${orderB}'::uuid, '${partnerB}'::uuid);`,
      ]);

      const asAuth = (uid: string, sql: string) =>
        dbPsql([
          '-c',
          `
          BEGIN;
          DO $$ BEGIN
            PERFORM set_config('request.jwt.claim.sub', '${uid}', true);
          END $$;
          SET LOCAL ROLE authenticated;
          ${sql}
          ROLLBACK;
          `,
        ]);

      expect(
        asAuth(
          customerA,
          `SELECT count(*)::text FROM public.order_delivery_assignments WHERE id = '${assignA}'::uuid;`,
        ),
      ).toBe('1');
      expect(
        asAuth(
          customerA,
          `SELECT count(*)::text FROM public.order_delivery_assignments WHERE id = '${assignB}'::uuid;`,
        ),
      ).toBe('0');
      expect(
        asAuth(
          partnerProfileA,
          `SELECT count(*)::text FROM public.order_delivery_assignments WHERE id = '${assignB}'::uuid;`,
        ),
      ).toBe('0');

      let anonOk = false;
      try {
        dbPsql([
          '-c',
          `BEGIN; SET LOCAL ROLE anon; SELECT 1 FROM public.delivery_partners LIMIT 1; ROLLBACK;`,
        ]);
        anonOk = true;
      } catch {
        anonOk = false;
      }
      expect(anonOk).toBe(false);
    } finally {
      cleanupTracked(tracked, 'RLS');
    }
  });
});
