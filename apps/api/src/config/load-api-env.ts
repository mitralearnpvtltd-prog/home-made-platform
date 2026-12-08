import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'dotenv';

let loadedPath: string | null = null;
let candidateOverrideForTests: string[] | null = null;

/**
 * Resolve apps/api/.env regardless of process.cwd() (monorepo root vs apps/api).
 * Nest ConfigModule uses relative envFilePath and lets process.env win over the
 * file; the standalone auth script reads the file only. Prefer the file so local
 * sandbox credentials stay consistent — except on Vercel, where platform env
 * must never be overwritten by a packaged .env.
 */
export function resolveApiEnvCandidates(): string[] {
  if (candidateOverrideForTests) {
    return candidateOverrideForTests;
  }
  return [
    join(__dirname, '..', '..', '.env'), // dist/config → apps/api/.env
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), 'apps', 'api', '.env'),
  ];
}

/** True when the process is running in a Vercel build or serverless runtime. */
export function isVercelRuntime(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return Boolean(env.VERCEL);
}

/**
 * Whether values from apps/api/.env may replace keys already set in process.env.
 * Local development: allow override (sandbox .env wins over stale shell env).
 * Vercel: never override — Production/Preview env vars must win.
 */
export function shouldOverrideApiEnvFromFile(
  options?: { override?: boolean },
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (isVercelRuntime(env)) {
    return false;
  }
  return options?.override ?? true;
}

export function loadApiEnvFile(options?: { override?: boolean }): string | null {
  if (loadedPath) {
    return loadedPath;
  }

  const override = shouldOverrideApiEnvFromFile(options);
  for (const path of resolveApiEnvCandidates()) {
    if (!existsSync(path)) {
      continue;
    }

    const parsed = parse(readFileSync(path));
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== 'string') {
        continue;
      }
      if (override || process.env[key] === undefined) {
        process.env[key] = value;
      }
    }

    loadedPath = path;
    return path;
  }

  return null;
}

export function getLoadedApiEnvPath(): string | null {
  return loadedPath;
}

/** Test-only: clear the one-shot load guard so another file can be applied. */
export function resetApiEnvLoadStateForTests(): void {
  loadedPath = null;
}

/** Test-only: pin env file search paths (avoids picking up the real apps/api/.env). */
export function setApiEnvCandidatesForTests(paths: string[] | null): void {
  candidateOverrideForTests = paths;
}
