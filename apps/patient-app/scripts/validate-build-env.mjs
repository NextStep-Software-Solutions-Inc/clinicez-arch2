#!/usr/bin/env bun
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePatientAppBuildEnv } from '../../../packages/shared-ts/buildEnvValidation.cjs';

const appRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const repoRoot = join(appRoot, '..', '..');
const noDotenv = process.argv.includes('--no-dotenv');

function parseEnvFile(filePath) {
  if (!existsSync(filePath)) return {};
  const result = {};
  const lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

export function buildEffectiveEnv(baseEnv = process.env) {
  const effective = { ...baseEnv };
  if (noDotenv) return effective;

  const isProd = effective.VERCEL_ENV === 'production' || effective.NODE_ENV === 'production';
  const candidateFiles = [
    join(appRoot, '.env'),
    join(appRoot, '.env.local'),
    join(repoRoot, '.vercel', isProd ? '.env.production.local' : '.env.preview.local'),
    join(appRoot, '.vercel', isProd ? '.env.production.local' : '.env.preview.local'),
  ];

  const fileValues = {};
  for (const filePath of candidateFiles) {
    Object.assign(fileValues, parseEnvFile(filePath));
  }

  for (const [key, val] of Object.entries(fileValues)) {
    if (effective[key] === undefined || effective[key] === '') {
      effective[key] = val;
    }
  }
  return effective;
}

try {
  const effectiveEnv = buildEffectiveEnv();
  validatePatientAppBuildEnv(effectiveEnv);
  console.log('Patient App build environment verified cleanly.');
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
