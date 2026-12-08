import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  isVercelRuntime,
  loadApiEnvFile,
  resetApiEnvLoadStateForTests,
  setApiEnvCandidatesForTests,
  shouldOverrideApiEnvFromFile,
} from './load-api-env';

describe('loadApiEnvFile Vercel vs local override policy', () => {
  const originalVercel = process.env.VERCEL;
  const originalCors = process.env.CORS_ORIGINS;
  let tempDir: string;
  let envFile: string;

  beforeEach(() => {
    resetApiEnvLoadStateForTests();
    tempDir = mkdtempSync(join(tmpdir(), 'aahaa-api-env-'));
    envFile = join(tempDir, '.env');
    setApiEnvCandidatesForTests([envFile]);
    delete process.env.VERCEL;
    delete process.env.CORS_ORIGINS;
  });

  afterEach(() => {
    resetApiEnvLoadStateForTests();
    setApiEnvCandidatesForTests(null);
    if (originalVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = originalVercel;
    }
    if (originalCors === undefined) {
      delete process.env.CORS_ORIGINS;
    } else {
      process.env.CORS_ORIGINS = originalCors;
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('treats VERCEL as a non-overriding runtime', () => {
    expect(isVercelRuntime({ VERCEL: '1' })).toBe(true);
    expect(isVercelRuntime({})).toBe(false);
    expect(
      shouldOverrideApiEnvFromFile({ override: true }, { VERCEL: '1' }),
    ).toBe(false);
    expect(shouldOverrideApiEnvFromFile({ override: true }, {})).toBe(true);
  });

  it('lets local .env override existing CORS_ORIGINS when not on Vercel', () => {
    process.env.CORS_ORIGINS = 'https://already-set.example';
    writeFileSync(
      envFile,
      'CORS_ORIGINS=http://localhost:5173,http://localhost:5174\n',
      'utf8',
    );

    loadApiEnvFile({ override: true });

    expect(process.env.CORS_ORIGINS).toBe(
      'http://localhost:5173,http://localhost:5174',
    );
  });

  it('never lets packaged .env overwrite Vercel CORS_ORIGINS', () => {
    process.env.VERCEL = '1';
    process.env.CORS_ORIGINS =
      'https://home-made-platform.vercel.app,https://home-made-platform-q4coc4qmj-mitralearnpvtltd-prog.vercel.app';
    writeFileSync(
      envFile,
      'CORS_ORIGINS=http://localhost:5173,http://localhost:5174\n',
      'utf8',
    );

    loadApiEnvFile({ override: true });

    expect(process.env.CORS_ORIGINS).toBe(
      'https://home-made-platform.vercel.app,https://home-made-platform-q4coc4qmj-mitralearnpvtltd-prog.vercel.app',
    );
  });

  it('still fills missing keys from .env on Vercel when the platform did not set them', () => {
    process.env.VERCEL = '1';
    delete process.env.CORS_ORIGINS;
    writeFileSync(envFile, 'CORS_ORIGINS=http://localhost:5173\n', 'utf8');

    loadApiEnvFile({ override: true });

    expect(process.env.CORS_ORIGINS).toBe('http://localhost:5173');
  });
});
