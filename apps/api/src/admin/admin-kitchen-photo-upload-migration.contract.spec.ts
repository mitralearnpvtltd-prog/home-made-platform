import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * MOCKED / STATIC CONTRACT TESTS ONLY.
 * Reads migration SQL from disk. Does NOT connect to PostgreSQL and does NOT
 * prove live RLS, grants, concurrency, or storage behavior.
 */
describe('admin_kitchen_photo_uploads migration 530 (SQL contract — not a live DB test)', () => {
  const sql = readFileSync(
    join(
      __dirname,
      '../../database/migrations/20261153000000_admin_kitchen_photo_uploads.sql',
    ),
    'utf8',
  );

  it('creates durable upload registry storing token hash (not raw token) and server-controlled fields', () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.admin_kitchen_photo_uploads/i);
    expect(sql).toMatch(/token_hash\s+text\s+NOT NULL/i);
    expect(sql).not.toMatch(/\btoken\s+text\s+NOT NULL/i);
    expect(sql).toMatch(/admin_id\s+uuid\s+NOT NULL/i);
    expect(sql).toMatch(/bucket\s+text\s+NOT NULL/i);
    expect(sql).toMatch(/storage_path\s+text\s+NOT NULL/i);
    expect(sql).toMatch(/photo_url\s+text\s+NOT NULL/i);
    expect(sql).toMatch(/expires_at\s+timestamptz\s+NOT NULL/i);
    expect(sql).toMatch(/consumed_claim_id\s+uuid/i);
  });

  it('enforces fixed bucket/prefix and lifecycle statuses/claim fields', () => {
    expect(sql).toMatch(/bucket = 'kitchen-photos'/);
    expect(sql).toMatch(/storage_path LIKE 'admin-uploads\/%'/);
    expect(sql).toMatch(
      /status\s+IN\s*\('active',\s*'claimed',\s*'consumed',\s*'cleanup_pending',\s*'cleaned'\)/,
    );
    expect(sql).toMatch(/claim_id\s+uuid/i);
    expect(sql).toMatch(/claim_expires_at\s+timestamptz/i);
  });

  it('enables RLS and restricts access/grants to service_role with safe search_path', () => {
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/i);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.admin_kitchen_photo_uploads FROM PUBLIC, anon, authenticated/i);
    expect(sql).toMatch(/GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.admin_kitchen_photo_uploads TO service_role/i);
    expect(sql).toMatch(/SET search_path = public/);
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.admin_claim_kitchen_photo_upload/i);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.admin_claim_kitchen_photo_upload/i);
  });

  it('implements atomic claim, consume, cleanup intent/result, release, recovery, and listing RPCs', () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_claim_kitchen_photo_upload/);
    expect(sql).toMatch(/status = 'active'/);
    expect(sql).toMatch(/expires_at > now\(\)/);
    expect(sql).toMatch(/UPDATE public\.admin_kitchen_photo_uploads[\s\S]*SET[\s\S]*status = 'claimed'/);
    expect(sql).toMatch(/RETURNING/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_consume_kitchen_photo_upload/);
    expect(sql).toMatch(/consumed_claim_id = p_claim_id/);
    expect(sql).toMatch(/upload consume claim mismatch/);
    expect(sql).toMatch(/v_row\.consumed_claim_id IS DISTINCT FROM p_claim_id/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_request_kitchen_photo_upload_cleanup/);
    expect(sql).toMatch(/cleanup_pending/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_release_claimed_kitchen_photo_upload_for_cleanup/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_mark_kitchen_photo_upload_cleanup_result/);
    expect(sql).toMatch(/p_cleaned\s+boolean/i);
  });

  it('keeps expired/failed records discoverable for retry via recovery/listing without deleting DB records before cleanup confirmation', () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_recover_kitchen_photo_uploads/);
    expect(sql).toMatch(/FOR UPDATE SKIP LOCKED/);
    expect(sql).toMatch(/status = 'active'[\s\S]*expires_at <= now\(\)/);
    expect(sql).toMatch(/status = 'claimed'[\s\S]*claim_expires_at <= now\(\)/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_list_pending_kitchen_photo_upload_cleanups/);
    expect(sql).not.toMatch(/DELETE FROM public\.admin_kitchen_photo_uploads/i);
  });
});

describe('admin_create_home_chef_with_photo_claim migration 540 (SQL contract - not a live DB test)', () => {
  const sql540 = readFileSync(
    join(
      __dirname,
      '../../database/migrations/20261154000000_admin_create_home_chef_atomic_photo_claim.sql',
    ),
    'utf8',
  );
  const sql530 = readFileSync(
    join(
      __dirname,
      '../../database/migrations/20261153000000_admin_kitchen_photo_uploads.sql',
    ),
    'utf8',
  );

  it('creates atomic RPC with security-invoker, fixed search_path, and service_role-only grants', () => {
    expect(sql540).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_create_home_chef_with_photo_claim/i);
    expect(sql540).toMatch(/SECURITY INVOKER/i);
    expect(sql540).toMatch(/SET search_path = public/i);
    expect(sql540).toMatch(/REVOKE ALL ON FUNCTION public\.admin_create_home_chef_with_photo_claim[\s\S]*FROM PUBLIC, anon, authenticated/i);
    expect(sql540).toMatch(/GRANT EXECUTE ON FUNCTION public\.admin_create_home_chef_with_photo_claim[\s\S]*TO service_role/i);
  });

  it('locks upload row, validates ownership/claim/expiry, and performs create+consume in same transaction', () => {
    expect(sql540).toMatch(/FOR UPDATE/i);
    expect(sql540).toMatch(/v_upload\.admin_id <> p_admin_id/i);
    expect(sql540).toMatch(/upload not owned by admin/i);
    expect(sql540).toMatch(/public\.admin_create_home_chef\(/i);
    expect(sql540).toMatch(/SET[\s\S]*status = 'consumed'[\s\S]*consumed_by_kitchen_id = v_kitchen_id/i);
    expect(sql540).toMatch(/consumed_claim_id = p_claim_id/i);
  });

  it('supports idempotent same-claim retry and rejects different-claim consumed retrieval', () => {
    expect(sql540).toMatch(/v_upload\.status = 'consumed'/i);
    expect(sql540).toMatch(/v_upload\.consumed_claim_id IS DISTINCT FROM p_claim_id/i);
    expect(sql540).toMatch(/'alreadyCreated', TRUE/i);
    expect(sql540).toMatch(/upload consume claim mismatch/i);
  });

  it('uses trusted stored photo URL and recovery never deletes consumed referenced photos', () => {
    expect(sql540).toMatch(/v_upload\.photo_url/i);
    // Recovery moves only active/claimed to cleanup_pending; consumed stays consumed.
    expect(sql530).toMatch(/status = 'active'[\s\S]*expires_at <= now\(\)/);
    expect(sql530).toMatch(/status = 'claimed'[\s\S]*claim_expires_at <= now\(\)/);
    expect(sql530).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_recover_kitchen_photo_uploads/i);
  });
});