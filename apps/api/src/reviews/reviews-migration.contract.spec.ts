import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const migrationPath = join(
  __dirname,
  '../../database/migrations/20261166000000_reviews_ratings_phase1.sql',
);

describe('Reviews & Ratings migration contract', () => {
  let sql: string;

  beforeAll(() => {
    sql = readFileSync(migrationPath, 'utf8');
  });

  it('keeps legacy review rows and applies strict constraints to new review types', () => {
    expect(sql).toContain('ADD COLUMN review_type TEXT');
    expect(sql).toContain('review_type IS NULL');
    expect(sql).toContain('rating BETWEEN 1 AND 5');
    expect(sql).toContain('rating = pg_catalog.trunc(rating)');
    expect(sql).toContain('reviews_customer_order_type_uidx');
    expect(sql).toContain("WHERE review_type IN ('food', 'home_chef')");
    expect(sql).toContain('reviews_customer_assignment_rider_uidx');
  });

  it('enforces purchase and actual-rider completion eligibility in the database', () => {
    expect(sql).toContain('v_order.user_id <> p_customer_profile_id');
    expect(sql).toContain("v_order.status = 'cancelled'");
    expect(sql).toContain("v_order.status <> 'completed'");
    expect(sql).toContain('v_order.completed_at IS NULL');
    expect(sql).toContain('v_order.completed_by IS NULL');
    expect(sql).toContain("v_order.payment_status NOT IN ('paid', 'refunded')");
    expect(sql).toContain('v_order.payment_collected_at IS NULL');
    expect(sql).toContain('v_order.cashfree_order_id IS NULL');
    expect(sql).toContain("v_assignment.status <> 'completed'");
    expect(sql).toContain('v_assignment.completed_by <> v_partner_profile_id');
    expect(sql).toContain("r.code = 'admin'");
    expect(sql).toContain("p_review_type = 'home_chef'");
  });

  it('retains reviewed targets and orders while supporting soft delete and audit history', () => {
    expect(sql).toContain('ON DELETE RESTRICT');
    expect(sql).toContain('reject_review_hard_delete');
    expect(sql).toContain('review_moderation_events_append_only');
    expect(sql).toContain('customer_soft_delete_review');
    expect(sql).toContain('admin_moderate_review');
    expect(sql).toContain('review_reports');
  });

  it('pins privileged functions and restricts execution to the API service role', () => {
    expect(sql).toContain('SECURITY DEFINER');
    expect(sql).toContain("SET search_path = ''");
    expect(sql).toContain('OWNER TO postgres');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.customer_submit_review');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.admin_moderate_review');
    expect(sql).toContain('FROM PUBLIC, anon, authenticated');
  });

  it('anonymizes account data before Auth deletion without deleting orders or reviews', () => {
    expect(sql).toContain('auth_user_anonymize_profile_before_delete');
    expect(sql).toContain('full_name = \'Deleted customer\'');
    expect(sql).toContain('collector_phone = \'REDACTED\'');
    expect(sql).toContain("author_display_name = 'Deleted customer'");
    expect(sql).toContain('role-specific retention workflow');
    expect(sql).not.toMatch(/DELETE\s+FROM\s+public\.(orders|reviews)/i);
  });
});
