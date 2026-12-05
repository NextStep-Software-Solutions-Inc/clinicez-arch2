import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const APP_ROOT = join(import.meta.dir, '..');
const readAppFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('Patient App WebDB startup ordering and AuthContext guards', () => {
  test('App.tsx mounts DatabaseProvider outside OnboardingProvider and AuthProvider', () => {
    const appSrc = readAppFile('App.tsx');
    const dbOpenIdx = appSrc.indexOf('<DatabaseProvider>');
    const authOpenIdx = appSrc.indexOf('<AuthProvider>');
    const onboardingOpenIdx = appSrc.indexOf('<OnboardingProvider>');
    const dbCloseIdx = appSrc.indexOf('</DatabaseProvider>');
    const authCloseIdx = appSrc.indexOf('</AuthProvider>');

    expect(dbOpenIdx).toBeGreaterThan(-1);
    expect(onboardingOpenIdx).toBeGreaterThan(dbOpenIdx);
    expect(authOpenIdx).toBeGreaterThan(onboardingOpenIdx);
    expect(authCloseIdx).toBeGreaterThan(authOpenIdx);
    expect(dbCloseIdx).toBeGreaterThan(authCloseIdx);
    // Ensure DatabaseProvider is NOT nested inside AppWithTheme
    const appWithThemeIdx = appSrc.indexOf('function AppWithTheme()');
    const appExportIdx = appSrc.indexOf('export default function App()');
    expect(dbOpenIdx).toBeGreaterThan(appExportIdx);
    expect(appWithThemeIdx).toBeGreaterThan(-1);
  });

  test('AuthContext awaits ensureDatabaseReady before vault wipe or verification and validates storedId before background syncs', () => {
    const authSrc = readAppFile('contexts/AuthContext.tsx');
    expect(authSrc).toContain('ensureDatabaseReady');
    expect(authSrc).toContain('let cancelled = false;');
    expect(authSrc).toContain('return () => {\n      cancelled = true;\n    };');

    // Clear vault ensures DB ready prior to clearAllData
    const clearVaultMatch = authSrc.match(/async function clearLocalVaultData[\s\S]*?clearAllData\(\)/);
    expect(clearVaultMatch?.[0]).toContain('ensureDatabaseReady?.()');

    // In storedId + storedBootstrap fast path, pullDocumentChanges & refreshNetworkDirectory
    // only execute inside the patient.id === storedId branch of getPatientByClerkId
    const fastPathStart = authSrc.indexOf("if (storedBootstrap === 'true') {");
    const fastPathEnd = authSrc.indexOf('let patient =', fastPathStart);
    const fastPathBlock = authSrc.slice(fastPathStart, fastPathEnd);
    const matchBranchIdx = fastPathBlock.indexOf('if (patient?.id && patient.id === storedId)');
    const pullIdx = fastPathBlock.indexOf('pullDocumentChanges(storedId');
    const dirIdx = fastPathBlock.indexOf('refreshNetworkDirectory(getTokenRef.current, storedId)');
    expect(matchBranchIdx).toBeGreaterThan(-1);
    expect(pullIdx).toBeGreaterThan(matchBranchIdx);
    expect(dirIdx).toBeGreaterThan(matchBranchIdx);
  });

  test('filesShared, documentsSyncService, and seedDemoData guard default DB access with ensureDatabaseReady', () => {
    const filesSrc = readAppFile('services/files/filesShared.ts');
    const syncSrc = readAppFile('services/sync/documentsSyncService.ts');
    const seedSrc = readAppFile('db/seedDemoData.ts');

    expect(filesSrc).toContain('ensureDefaultDbReady');
    expect(filesSrc).toContain('await ensureDefaultDbReady(targetDb);');
    expect(syncSrc).toContain('await ensureDatabaseReady?.();');
    expect(seedSrc).toContain('await ensureDatabaseReady?.();');
  });
});
