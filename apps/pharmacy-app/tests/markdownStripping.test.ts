import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { stripMarkdownSingleLine } from '@shared/safe';

const APP_ROOT = path.resolve(import.meta.dir, '..');

function readAppFile(relativePath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relativePath), 'utf8');
}

describe('Pharmacy App Clinical Diagnosis Plain-Text Stripping', () => {
  test('stripMarkdownSingleLine removes Markdown formatting for single-line Dx display', () => {
    expect(
      stripMarkdownSingleLine('### **Essential Hypertension**\n- Stage 1\n- Controlled on `Amlodipine`'),
    ).toBe('Essential Hypertension · • Stage 1 · • Controlled on Amlodipine');
    expect(stripMarkdownSingleLine('Acute *Bacterial* Sinusitis')).toBe('Acute Bacterial Sinusitis');
    expect(stripMarkdownSingleLine('')).toBe('');
    expect(stripMarkdownSingleLine(null)).toBe('');
  });

  test('Prescriptions queue screen wraps order.clinicalDiagnosis with stripMarkdownSingleLine', () => {
    const src = readAppFile('navigation/screens/Prescriptions.screen.tsx');
    expect(src).toContain("import { stripMarkdownSingleLine } from '@shared/safe';");
    expect(src).toContain('Dx: {stripMarkdownSingleLine(order.clinicalDiagnosis)}');
  });

  test('Dispense screen wraps order.clinicalDiagnosis with stripMarkdownSingleLine', () => {
    const src = readAppFile('navigation/screens/Dispense.screen.tsx');
    expect(src).toContain("import { stripMarkdownSingleLine } from '@shared/safe';");
    expect(src).toContain('Diagnosis: {stripMarkdownSingleLine(order.clinicalDiagnosis)}');
  });
});
