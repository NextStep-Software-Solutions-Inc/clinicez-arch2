#!/usr/bin/env node
/**
 * CI gate: ensures patient-app source code contains no hardcoded deployment domains,
 * obfuscated domain joins, external placeholder image/WASM hosts, local IP/localhost URLs,
 * or ad-hoc custom scheme fallbacks outside tests/build config.
 *
 * Comments are ignored. Explicit third-party external provider URLs (Google Calendar, Outlook)
 * are allowlisted on an exact host prefix basis. Run from apps/patient-app.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const SOURCE_DIRS = ['components', 'contexts', 'db', 'hooks', 'navigation', 'services', 'utils', 'public'];
const SOURCE_FILES = ['App.tsx', 'index.ts'];
const EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);

const ALLOWED_EXTERNAL_URL_PREFIXES = [
  'https://calendar.google.com/calendar/render',
  'https://outlook.live.com/calendar/',
  'https://placeholder.invalid',
];

const URL_PATTERN = /https?:\/\/(?!\$\{)(?!www\.w3\.org\/)[^\s'"`)]+/gi;
const LOCAL_PATTERN = /\b(localhost|127\.0\.0\.1|0\.0\.0\.0)\b/i;
const HARDCODED_DOMAIN_PATTERN = /\b(?:portal|clinic|patient|api)?\.?(?:clinicez\.(?:com|ph|net|app|dev|io)|Clinic\s+EZ\.app)\b/i;
const OBFUSCATED_DOMAIN_JOIN_PATTERN = /\[\s*['"][^'"]+['"]\s*,\s*['"]clinicez['"]/i;
const FORBIDDEN_EXTERNAL_HOSTS = /\b(sql\.js\.org|picsum\.photos|i\.pravatar\.cc)\b/i;
const HARDCODED_SCHEME_PATTERN = /['"]clinicez(?:-patient)?:\/\//i;

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) yield* walk(full);
    else if (EXTENSIONS.has(full.slice(full.lastIndexOf('.')))) yield full;
  }
}

function stripComments(source) {
  let inBlock = false;
  return source.split('\n').map((line) => {
    let out = '';
    for (let i = 0; i < line.length; i++) {
      if (inBlock) {
        if (line[i] === '*' && line[i + 1] === '/') {
          inBlock = false;
          i++;
        }
        continue;
      }
      if (line[i] === '/' && line[i + 1] === '*') {
        inBlock = true;
        i++;
        continue;
      }
      if (line[i] === '/' && line[i + 1] === '/' && line[i - 1] !== ':') break;
      out += line[i];
    }
    return out;
  });
}

function isAllowedUrl(url) {
  return ALLOWED_EXTERNAL_URL_PREFIXES.some((prefix) => url.startsWith(prefix));
}

const files = [
  ...SOURCE_DIRS.flatMap((dir) => [...walk(join(root, dir))]),
  ...SOURCE_FILES.map((file) => join(root, file)).filter((f) => existsSync(f)),
];

const problems = [];
for (const file of files) {
  const rel = relative(root, file).split(sep).join('/');
  const lines = stripComments(readFileSync(file, 'utf8'));
  lines.forEach((line, index) => {
    const where = `${rel}:${index + 1}`;
    const urls = line.match(URL_PATTERN) ?? [];
    for (const u of urls) {
      if (!isAllowedUrl(u)) {
        problems.push(`${where}  hardcoded URL (${u}): ${line.trim()}`);
      }
    }
    if (rel !== 'public/sw.js' && LOCAL_PATTERN.test(line)) {
      problems.push(`${where}  hardcoded local address: ${line.trim()}`);
    }
    if (HARDCODED_DOMAIN_PATTERN.test(line) || OBFUSCATED_DOMAIN_JOIN_PATTERN.test(line)) {
      problems.push(`${where}  hardcoded deployment domain: ${line.trim()}`);
    }
    if (FORBIDDEN_EXTERNAL_HOSTS.test(line)) {
      problems.push(`${where}  forbidden external host: ${line.trim()}`);
    }
    if (HARDCODED_SCHEME_PATTERN.test(line)) {
      problems.push(`${where}  hardcoded custom app scheme: ${line.trim()}`);
    }
  });
}

if (problems.length > 0) {
  console.error(`Patient Host gate: ${problems.length} problem(s)\n` + problems.map((p) => `  ${p}`).join('\n'));
  process.exit(1);
}
console.log(`Patient Host gate OK (${files.length} files scanned).`);
