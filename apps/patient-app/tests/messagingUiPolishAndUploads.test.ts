import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  extractClipboardFiles,
  isSupportedAttachmentFile,
  MAX_ATTACHMENT_SIZE_BYTES,
  MAX_MESSAGE_ATTACHMENTS,
  normalizePastedFileName,
  validatePatientAttachment,
} from '../services/comms/attachmentUploadHelper';
import { getThreadSenderInitials } from '../services/comms/threadHelpers';

const readPatientSource = (rel: string) =>
  fs.readFileSync(path.resolve(import.meta.dir, '..', rel), 'utf8');

describe('Messaging UI Polish, Attachments Helper, and Cross-Screen Updates', () => {
  it('enforces max 5 attachments, supported media types, and 15 MB size limit in attachmentUploadHelper', () => {
    expect(MAX_MESSAGE_ATTACHMENTS).toBe(5);
    expect(MAX_ATTACHMENT_SIZE_BYTES).toBe(15 * 1024 * 1024);

    expect(isSupportedAttachmentFile('image/png', 'photo.png')).toBe(true);
    expect(isSupportedAttachmentFile('image/jpeg', 'photo.jpg')).toBe(true);
    expect(isSupportedAttachmentFile('application/pdf', 'lab.pdf')).toBe(true);
    expect(isSupportedAttachmentFile('application/zip', 'archive.zip')).toBe(false);

    expect(validatePatientAttachment({ name: 'report.pdf', type: 'application/pdf', size: 2048 })).toEqual({
      ok: true,
    });

    const tooBig = validatePatientAttachment({
      name: 'huge.png',
      type: 'image/png',
      size: 16 * 1024 * 1024,
    });
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) {
      expect(tooBig.title).toBe('File Too Large');
    }

    const unsupported = validatePatientAttachment({
      name: 'script.exe',
      type: 'application/x-msdownload',
      size: 100,
    });
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) {
      expect(unsupported.title).toBe('Unsupported File Type');
    }
  });

  it('normalizes pasted filenames and extracts unique clipboard files', () => {
    const pastedName = normalizePastedFileName({ name: 'image.png', type: 'image/png' }, 0);
    expect(pastedName.startsWith('pasted-image-')).toBe(true);
    expect(pastedName.endsWith('.png')).toBe(true);

    expect(normalizePastedFileName({ name: 'bloodwork.pdf', type: 'application/pdf' }, 1)).toBe(
      'bloodwork.pdf',
    );

    const fakeFile = { name: 'image.png', size: 1024, type: 'image/png' } as unknown as File;
    const clipboardData = {
      items: [{ kind: 'file', getAsFile: () => fakeFile }],
      files: [fakeFile],
    } as unknown as DataTransfer;

    const extracted = extractClipboardFiles(clipboardData);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]).toBe(fakeFile);
    expect(extractClipboardFiles(null)).toEqual([]);
  });

  it('strips honorific titles cleanly when generating thread sender initials', () => {
    expect(getThreadSenderInitials('Dr. Marco Villanueva')).toBe('MV');
    expect(getThreadSenderInitials('Dr. Elena Mendoza')).toBe('EM');
    expect(getThreadSenderInitials('Mercury Wellness Pharmacy')).toBe('MW');
    expect(getThreadSenderInitials('Clinician')).toBe('CL');
  });

  it('verifies ConversationThread, Search, RecentVitalsGrid, NewMessageInquiry, and ProviderProfile structural updates', () => {
    const threadSrc = readPatientSource('navigation/screens/messages/ConversationThread.screen.tsx');
    expect(threadSrc).not.toContain('SCREEN_MAX_WIDTH.thread');
    expect(threadSrc).toContain('renderSenderAvatar={renderPartyAvatar}');
    expect(threadSrc).toContain('onPasteFiles={isClosed ? undefined : handlePasteAttachments}');
    expect(threadSrc).toContain('maxAttachments={MAX_MESSAGE_ATTACHMENTS}');
    expect(threadSrc).toContain('enableEmojiPicker={!isClosed}');

    const searchSrc = readPatientSource('navigation/screens/Search.screen.tsx');
    expect(searchSrc).toContain('fallbackIcon="heartPulse"');
    expect(searchSrc).toContain('tone="secondary"');

    const vitalsSrc = readPatientSource('components/home/RecentVitalsGrid.tsx');
    expect(vitalsSrc).not.toContain('Normal range');
    expect(vitalsSrc).not.toContain('Above normal');
    expect(vitalsSrc).toContain('Systolic / Diastolic');

    const inquirySrc = readPatientSource('navigation/screens/messages/NewMessageInquiry.screen.tsx');
    expect(inquirySrc).toContain('select-destination-facility');
    expect(inquirySrc).toContain('modal-destination-facility-picker');
    expect(inquirySrc).toContain('btn-add-inquiry-attachment');
    expect(inquirySrc).toContain('inquiry-uploading-tile');
    expect(inquirySrc).toContain('extractClipboardFiles');
    expect(inquirySrc).not.toContain('Paste media supported');

    const notifSrc = readPatientSource('navigation/screens/NotificationDetail.screen.tsx');
    expect(notifSrc).toContain('maxWidth={null}');

    const providerSrc = readPatientSource('navigation/screens/appointments/ProviderProfile.screen.tsx');
    const cardSlice = providerSrc.slice(
      providerSrc.indexOf('const StickyQuickBookCard ='),
      providerSrc.indexOf('const mobileFooter ='),
    );
    expect(cardSlice).toContain('gap: spacing.xl');
    expect(cardSlice).not.toContain('colors.surfaceSubtle');
    expect(cardSlice).not.toContain('<Divider');
  });
});
