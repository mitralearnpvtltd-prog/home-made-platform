import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('admin kitchen review summary migration (SQL contract)', () => {
  const sql = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261177000000_admin_create_kitchen_review_summary.sql',
    ),
    'utf8',
  );
  const service = readFileSync(
    join(process.cwd(), 'src/admin/admin.service.ts'),
    'utf8',
  );
  const lower = sql.toLowerCase();
  const createFunctions = [
    'admin_create_home_chef_with_review_summary',
    'admin_create_home_chef_with_photo_claim_review_summary',
    'admin_create_home_chef_with_meals_review_summary',
    'admin_create_home_chef_with_photo_claim_with_meals_review_summary',
    'admin_create_home_chef_with_meal_photo_claims_review_summary',
  ];

  it('updates the public cook rating and review count in the create transaction', () => {
    expect(lower).toContain('set rating = p_rating');
    expect(lower).toContain('review_count = v_review_count');
    expect(lower).toContain("p_kitchen->>'alreadycreated'");
    expect(lower).toContain('p_rating <> round(p_rating, 1)');
    expect(lower).toContain('if v_review_count < 0');
  });

  it.each(createFunctions)('adds a service-role-only %s RPC', (functionName) => {
    expect(lower).toContain(`create or replace function public.${functionName}(`);
    expect(sql).toMatch(
      new RegExp(
        `REVOKE ALL ON FUNCTION public\\.${functionName}\\([\\s\\S]*?\\) FROM PUBLIC, anon, authenticated;`,
        'i',
      ),
    );
    expect(sql).toMatch(
      new RegExp(
        `GRANT EXECUTE ON FUNCTION public\\.${functionName}\\([\\s\\S]*?\\) TO service_role;`,
        'i',
      ),
    );
  });

  it('uses the migration RPC names for every review-summary create path', () => {
    const backendFunctions = (
      service.match(
        /\?\s*'admin_create_home_chef[^']*_review_summ(?:ary|a)'/g,
      ) ?? []
    )
      .map((call) => call.slice(call.indexOf("'") + 1, -1))
      .sort();

    expect(backendFunctions).toEqual(
      createFunctions.map((functionName) => functionName.slice(0, 63)).sort(),
    );
  });
});
