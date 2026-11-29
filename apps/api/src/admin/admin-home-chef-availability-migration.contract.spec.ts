import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('admin kitchen availability migration contract', () => {
  const migration = readFileSync(
    join(
      process.cwd(),
      'database/migrations/20261156000000_admin_home_chef_workflow_completion.sql',
    ),
    'utf8',
  ).toLowerCase();

  it('defines optional availability windows and rejects incomplete or reversed ranges', () => {
    expect(migration).toContain(
      'add column if not exists availability_start time',
    );
    expect(migration).toContain(
      'add column if not exists availability_end time',
    );
    expect(migration).toContain('kitchens_availability_range_valid');
    expect(migration).toContain(
      '(availability_start is null and availability_end is null)',
    );
    expect(migration).toContain('availability_start is not null');
    expect(migration).toContain('availability_end is not null');
    expect(migration).toContain('availability_end > availability_start');
  });
});