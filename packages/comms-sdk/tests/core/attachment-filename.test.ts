import { describe, expect, it } from 'bun:test';
import {
  buildRenamedAttachmentFileName,
  MAX_ATTACHMENT_FILENAME_LENGTH,
  splitAttachmentFileName,
} from '../../src/core/attachmentFileName';

describe('Issue #302 — Attachment filename splitting and extension-preserving rename helpers', () => {
  it('splits standard and multi-dot filenames into editable baseName and preserved extension', () => {
    expect(
      splitAttachmentFileName(
        'EPRESS_YNXTSTP_FN_EIGHTY_FIVE_YNXTSTP_LN_EIGHTY_FIVE_TP1003883120261100001.pdf',
      ),
    ).toEqual({
      baseName: 'EPRESS_YNXTSTP_FN_EIGHTY_FIVE_YNXTSTP_LN_EIGHTY_FIVE_TP1003883120261100001',
      extension: '.pdf',
    });

    expect(splitAttachmentFileName('IMG_20261130_123456.jpg')).toEqual({
      baseName: 'IMG_20261130_123456',
      extension: '.jpg',
    });

    expect(splitAttachmentFileName('cbc.report.v2.PNG')).toEqual({
      baseName: 'cbc.report.v2',
      extension: '.PNG',
    });
  });

  it('handles filenames without extensions, dotfiles, and empty inputs safely', () => {
    expect(splitAttachmentFileName('lab-summary')).toEqual({
      baseName: 'lab-summary',
      extension: '',
    });
    expect(splitAttachmentFileName('.hidden')).toEqual({
      baseName: '.hidden',
      extension: '',
    });
    expect(splitAttachmentFileName('')).toEqual({
      baseName: '',
      extension: '',
    });
  });

  it('builds clean renamed filenames while preserving original extension', () => {
    expect(
      buildRenamedAttachmentFileName(
        'Lab Result - Nov 2026',
        'EPRESS_YNXTSTP_FN_EIGHTY_FIVE_YNXTSTP_LN_EIGHTY_FIVE_TP1003883120261100001.pdf',
      ),
    ).toBe('Lab Result - Nov 2026.pdf');

    expect(
      buildRenamedAttachmentFileName('Prescription Photo', 'IMG_20261130_123456.jpg'),
    ).toBe('Prescription Photo.jpg');
  });

  it('avoids doubling the extension when the user re-enters it', () => {
    expect(
      buildRenamedAttachmentFileName('Lab Result - Nov 2026.pdf', 'raw_123.pdf'),
    ).toBe('Lab Result - Nov 2026.pdf');

    expect(
      buildRenamedAttachmentFileName('Lab Result - Nov 2026.PDF', 'raw_123.pdf'),
    ).toBe('Lab Result - Nov 2026.pdf');
  });

  it('neutralizes path traversal, illegal characters, and dangerous executable extension injection', () => {
    expect(
      buildRenamedAttachmentFileName('../../etc/passwd', 'photo.jpg'),
    ).toBe('etc passwd.jpg');

    expect(
      buildRenamedAttachmentFileName('report: 11/30/2026 *final*?.exe', 'scan.pdf'),
    ).toBe('report 11 30 2026 final.pdf');
  });

  it('falls back to original base name when input is blank or only punctuation', () => {
    expect(buildRenamedAttachmentFileName('   ', 'IMG_20261130_123456.jpg')).toBe(
      'IMG_20261130_123456.jpg',
    );
    expect(buildRenamedAttachmentFileName('///...', 'scan.pdf')).toBe('scan.pdf');
  });

  it('enforces the 120-character SafeFileName ceiling without truncating the file extension', () => {
    const longBase = 'A'.repeat(200);
    const result = buildRenamedAttachmentFileName(longBase, 'scan.pdf');
    expect(result.length).toBeLessThanOrEqual(MAX_ATTACHMENT_FILENAME_LENGTH);
    expect(result.endsWith('.pdf')).toBe(true);
    expect(result.length).toBe(120);
  });
});
