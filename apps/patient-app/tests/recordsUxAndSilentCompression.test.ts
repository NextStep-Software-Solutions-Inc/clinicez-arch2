import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveFocusedScreenName, resolveWebHeaderState } from '../navigation/webSections';
import {
  IMAGE_UPLOAD_QUALITY,
  compressWebBlobForUpload,
  isCompressibleImageMime,
  resolveCompressionTargetMime,
} from '../services/files/fileCompression';
import {
  compactFileNameMiddle,
  formatCategoryTitleCase,
  formatRecordFileName,
  formatRecordSubtitle,
  formatRecordTimestamp,
  formatViewerHeaderTitle,
  getProvenanceIndicatorMeta,
  getSyncStatusDotMeta,
} from '../services/files/recordPresentation';

const APP_ROOT = join(import.meta.dir, '..');
const readApp = (rel: string): string => readFileSync(join(APP_ROOT, rel), 'utf8');

describe('1. SyncStatusDot — Color-coded dot without status text', () => {
  test('maps synced, failed, syncing, and local/queued states to semantic color tokens', () => {
    expect(getSyncStatusDotMeta('synced')).toEqual({
      dotColor: 'success',
      haloColor: 'successBg',
      accessibilityLabel: 'Backed up',
    });
    expect(getSyncStatusDotMeta('failed')).toEqual({
      dotColor: 'emergency',
      haloColor: 'emergencyBg',
      accessibilityLabel: 'Sync error',
    });
    expect(getSyncStatusDotMeta('syncing')).toEqual({
      dotColor: 'info',
      haloColor: 'infoBg',
      accessibilityLabel: 'Syncing',
    });
    expect(getSyncStatusDotMeta('queued')).toEqual({
      dotColor: 'warning',
      haloColor: 'warningBg',
      accessibilityLabel: 'On device',
    });
  });

  test('SyncStatusDot and FileRow render zero visible status text pills', () => {
    const dotSource = readApp('components/files/SyncStatusDot.tsx');
    expect(dotSource.includes('ThemedText')).toBe(false);

    const fileRowWeb = readApp('components/files/FileRow.web.tsx');
    const fileRowNative = readApp('components/files/FileRow.tsx');
    expect(fileRowWeb.includes('SyncStatusDot')).toBe(true);
    expect(fileRowNative.includes('SyncStatusDot')).toBe(true);
    expect(fileRowWeb.includes("'Backed up'")).toBe(false);
    expect(fileRowNative.includes("'Backed up'")).toBe(false);
  });
});

describe('2. WebSwipeableRow — Swipe-to-reveal row actions on Web', () => {
  test('FileRow.web.tsx wraps rows in WebSwipeableRow and removes desktop-only hover action buttons', () => {
    const fileRowWeb = readApp('components/files/FileRow.web.tsx');
    expect(fileRowWeb.includes('<WebSwipeableRow')).toBe(true);
    expect(fileRowWeb.includes('enabled={isCompact}')).toBe(true);
    expect(fileRowWeb.includes('SwipeActionStrip')).toBe(true);
    expect(fileRowWeb.includes('styles.inlineActions')).toBe(true);
    expect(fileRowWeb.includes('renderRightActions')).toBe(true);
    expect(fileRowWeb.includes('!isCompact && isHovered')).toBe(false);
    expect(fileRowWeb.includes('styles.quickActions')).toBe(false);

    const fileRowNative = readApp('components/files/FileRow.tsx');
    expect(fileRowNative.includes('SwipeActionStrip')).toBe(true);
    expect(fileRowNative.includes('marginLeft: spacing.xs')).toBe(false);

    const swipeSource = readApp('components/files/WebSwipeableRow.web.tsx');
    expect(swipeSource.includes("touchAction: 'pan-y'")).toBe(true);
    expect(swipeSource.includes('onPointerDown')).toBe(true);
    expect(swipeSource.includes('onPointerMove')).toBe(true);
    expect(swipeSource.includes('onPointerUp')).toBe(true);
  });
});

describe('3 & 4. Record Filename, Timestamp Subtitle, Icon-Only Provenance, & Viewer Top Header', () => {
  test('formatRecordFileName preserves or appends file extension as Filename.ext', () => {
    expect(
      formatRecordFileName({
        name: 'Filename.png',
        title: 'Filename',
        extension: 'png',
      })
    ).toBe('Filename.png');

    expect(
      formatRecordFileName({
        name: 'Renamed_Certificate',
        extension: 'png',
        mimeType: 'image/png',
      })
    ).toBe('Renamed_Certificate.png');

    expect(
      formatRecordFileName({
        name: 'Lab_Report',
        mimeType: 'application/pdf',
      })
    ).toBe('Lab_Report.pdf');
  });

  test('formatViewerHeaderTitle formats Filename.png (Medical Certificate) and middle-compacts long camera names', () => {
    expect(
      formatViewerHeaderTitle(
        { name: 'Filename.png', extension: 'png' },
        'Medical certificate'
      )
    ).toBe('Filename.png (Medical Certificate)');

    expect(formatCategoryTitleCase('lab result')).toBe('Lab Result');
    expect(formatCategoryTitleCase('Government ID')).toBe('Government ID');

    const compacted = compactFileNameMiddle('179281773357818541546637373.jpg', 22);
    expect(compacted.endsWith('.jpg')).toBe(true);
    expect(compacted.includes('…')).toBe(true);
    expect(compacted.length).toBeLessThanOrEqual(22);

    const longHeader = formatViewerHeaderTitle(
      { name: '179281773357818541546637373.jpg', extension: 'jpg' },
      'Medical certificate'
    );
    expect(longHeader.endsWith('.jpg (Medical Certificate)')).toBe(true);
  });

  test('formatRecordTimestamp formats date + time from createdAt and falls back cleanly to documentDate', () => {
    const ts = formatRecordTimestamp({
      createdAt: new Date('2026-10-24T04:54:00.000Z'),
      documentDate: '2026-10-24',
    });
    expect(ts.length).toBeGreaterThan(0);
    expect(ts.includes('2026')).toBe(true);
    expect(ts.includes(',')).toBe(true); // date, time separator

    const fallback = formatRecordTimestamp({
      createdAt: null,
      documentDate: '2026-10-24',
    });
    expect(fallback.includes('2026')).toBe(true);
  });

  test('formatRecordSubtitle combines timestamp and formatted file size, gracefully omitting missing parts', () => {
    const withKb = formatRecordSubtitle({
      createdAt: new Date('2026-10-24T04:54:00.000Z'),
      sizeBytes: 250_880, // 245 KB
    });
    expect(withKb.includes('2026')).toBe(true);
    expect(withKb.endsWith(' · 245 KB')).toBe(true);

    const withMb = formatRecordSubtitle({
      createdAt: new Date('2026-10-24T04:54:00.000Z'),
      sizeBytes: Math.round(1.5 * 1024 * 1024),
    });
    expect(withMb.endsWith(' · 1.5 MB')).toBe(true);

    const unknownSize = formatRecordSubtitle({
      createdAt: new Date('2026-10-24T04:54:00.000Z'),
      sizeBytes: 0,
    });
    expect(unknownSize.includes('2026')).toBe(true);
    expect(unknownSize.includes(' · ')).toBe(false);
    expect(unknownSize.includes('0 B')).toBe(false);

    const sizeOnly = formatRecordSubtitle({
      createdAt: null,
      sizeBytes: 512,
    });
    expect(sizeOnly).toBe('512 B');
  });

  test('getProvenanceIndicatorMeta returns icon-only upload indicator for patient-uploaded records', () => {
    expect(getProvenanceIndicatorMeta({ provenance: 'patient_uploaded' })).toEqual({
      icon: 'upload',
      colorToken: 'textMuted',
      accessibilityLabel: 'Uploaded by You',
    });

    expect(getProvenanceIndicatorMeta({ provenance: 'clinicez_verified', clinicId: 'c1' })).toEqual({
      icon: 'checkCircle',
      colorToken: 'primary',
      accessibilityLabel: 'ClinicEZ Verified',
    });
  });

  test('FileRow removes redundant document type Badge and ProvenanceBadge text pill on Web and Native', () => {
    const fileRowWeb = readApp('components/files/FileRow.web.tsx');
    const fileRowNative = readApp('components/files/FileRow.tsx');

    expect(fileRowWeb.includes('item.typeLabel')).toBe(false);
    expect(fileRowNative.includes('item.typeLabel')).toBe(false);
    expect(fileRowWeb.includes('ProvenanceBadge')).toBe(false);
    expect(fileRowNative.includes('ProvenanceBadge')).toBe(false);
    expect(fileRowWeb.includes('formatRecordFileName')).toBe(true);
    expect(fileRowNative.includes('formatRecordFileName')).toBe(true);
    expect(fileRowWeb.includes('formatRecordSubtitle')).toBe(true);
    expect(fileRowNative.includes('formatRecordSubtitle')).toBe(true);
    // Redundant uploaded indicator icon is removed since My Uploads tab already identifies uploaded files
    expect(fileRowWeb.includes('provenanceIconWrap')).toBe(false);
    expect(fileRowNative.includes('provenanceIconWrap')).toBe(false);

    const filesScreenWeb = readApp('navigation/screens/files/Files.screen.web.tsx');
    expect(filesScreenWeb.includes('formatRecordSubtitle')).toBe(true);
  });

  test('FileViewer removes redundant clinicalHeaderCard and Uploaded by You badge, wiring title + timestamp/size subtitle into top header', () => {
    const viewerWeb = readApp('navigation/screens/files/FileViewer.screen.web.tsx');
    const viewerNative = readApp('navigation/screens/files/FileViewer.screen.tsx');

    expect(viewerWeb.includes('clinicalHeaderCard')).toBe(false);
    expect(viewerNative.includes('clinicalHeaderCard')).toBe(false);
    expect(viewerWeb.includes('ProvenanceBadge')).toBe(false);
    expect(viewerNative.includes('ProvenanceBadge')).toBe(false);
    expect(viewerWeb.includes('useRegisterWebHeaderOverride')).toBe(true);
    expect(viewerWeb.includes('formatViewerHeaderTitle')).toBe(true);
    expect(viewerNative.includes('formatViewerHeaderTitle')).toBe(true);
    expect(viewerWeb.includes('formatRecordSubtitle')).toBe(true);
    expect(viewerNative.includes('formatRecordSubtitle')).toBe(true);

    const webAppFrame = readApp('components/layout/WebAppFrame.web.tsx');
    expect(webAppFrame.includes('useWebHeaderOverride')).toBe(true);
    expect(webAppFrame.includes('subtitle={headerOverride?.subtitle ?? headerInfo.subtitle}')).toBe(true);

    const viewerNavState: any = {
      index: 0,
      routes: [
        {
          key: 'bottom-tabs',
          name: 'BottomTabs',
          state: {
            index: 2,
            routes: [
              { key: 'tab-home', name: 'HomeScreen' },
              { key: 'tab-appts', name: 'AppointmentsScreen' },
              {
                key: 'tab-files',
                name: 'FilesScreen',
                state: {
                  index: 1,
                  routes: [
                    { key: 'files-root', name: 'FilesBrowserScreen' },
                    { key: 'files-viewer', name: 'FileViewerScreen' },
                  ],
                },
              },
            ],
          },
        },
      ],
    };

    expect(resolveFocusedScreenName(viewerNavState)).toBe('FileViewerScreen');
    expect(resolveWebHeaderState(viewerNavState)).toEqual({
      isRootTab: false,
      isNestedTabPush: true,
      tabKey: 'FilesScreen',
      title: 'Preview',
    });

    const recordsNavState: any = {
      index: 0,
      routes: [
        {
          key: 'bottom-tabs',
          name: 'BottomTabs',
          state: {
            index: 2,
            routes: [
              { key: 'tab-home', name: 'HomeScreen' },
              { key: 'tab-appts', name: 'AppointmentsScreen' },
              {
                key: 'tab-records',
                name: 'RecordsScreen',
                state: {
                  index: 1,
                  routes: [
                    { key: 'records-root', name: 'FilesBrowserScreen' },
                    { key: 'records-viewer', name: 'FileViewerScreen' },
                  ],
                },
              },
            ],
          },
        },
      ],
    };

    expect(resolveFocusedScreenName(recordsNavState)).toBe('FileViewerScreen');
    expect(resolveWebHeaderState(recordsNavState)).toEqual({
      isRootTab: false,
      isNestedTabPush: true,
      tabKey: 'RecordsScreen',
      title: 'Preview',
    });
  });

  test('FileViewer uses restyled clinical floating action pill without chunky square icon boxes, and WebNavBar hides on viewer screen', () => {
    const viewerWeb = readApp('navigation/screens/files/FileViewer.screen.web.tsx');
    const viewerNative = readApp('navigation/screens/files/FileViewer.screen.tsx');
    const webNavBar = readApp('components/ui/WebNavBar.web.tsx');

    // No chunky square card boxes
    expect(viewerWeb.includes('actionIconBox')).toBe(false);
    expect(viewerNative.includes('actionIconBox')).toBe(false);

    // Both use the new floating clinical action pill with new icon set
    expect(viewerWeb.includes('floatingPill')).toBe(true);
    expect(viewerWeb.includes('floatingPillWrap')).toBe(true);
    expect(viewerNative.includes('floatingPill')).toBe(true);
    expect(viewerNative.includes('floatingPillWrap')).toBe(true);

    // Native FileViewer uses unified FileViewerHeader, explicit BackHandler, and hides bottom tabs cleanly
    expect(viewerNative.includes('FileViewerHeader')).toBe(true);
    expect(viewerNative.includes("BackHandler.addEventListener('hardwareBackPress'")).toBe(true);
    expect(viewerNative.includes('headerLeft')).toBe(false);
    expect(viewerNative.includes("tabBarStyle: { display: 'none' }")).toBe(true);

    // Both native and web wire the new FileDetailsModal
    expect(viewerNative.includes('FileDetailsModal')).toBe(true);
    expect(viewerWeb.includes('FileDetailsModal')).toBe(true);

    // Web FileViewer uses Web Share API Level 2 file sharing and safe fresh preview download
    expect(viewerWeb.includes('navigator.canShare({ files: [file] })')).toBe(true);
    expect(viewerWeb.includes('handleDownload')).toBe(true);

    // WebNavBar checks tabBarStyle display: none and hides when viewing a file
    expect(webNavBar.includes("tabBarStyle?.display === 'none'")).toBe(true);
    expect(webNavBar.includes("activeSubRoute?.name === 'FileViewerScreen'")).toBe(true);
  });

  test('RecordsScreen file row share button shares the file instead of navigating to ShareRecordsScreen, and passes getToken on delete', () => {
    const recordsScreen = readApp('navigation/screens/records/Records.screen.tsx');

    // Share button shares the file directly
    expect(recordsScreen.includes("navigation.navigate('Main', { screen: 'ShareRecordsScreen' })")).toBe(false);
    expect(recordsScreen.includes('handleShareFile(file.id, file.name)')).toBe(true);

    // Delete passes getToken to deleteItem
    expect(recordsScreen.includes('deleteItem(patientId, file.id, getToken)')).toBe(true);
  });
});

describe('5. Silent 80% File Compression Before Uploading', () => {
  test('IMAGE_UPLOAD_QUALITY is strictly 0.8 (80%) across native and web upload pipelines', () => {
    expect(IMAGE_UPLOAD_QUALITY).toBe(0.8);

    const nativeUpload = readApp('navigation/screens/files/FilesUpload.screen.tsx');
    expect(nativeUpload.includes('quality: IMAGE_UPLOAD_QUALITY')).toBe(true);
    expect(nativeUpload.includes('quality: 0.85')).toBe(false);

    const docPicker = readApp('services/documents/filePicker.ts');
    expect(docPicker.includes('quality: IMAGE_UPLOAD_QUALITY')).toBe(true);
    expect(docPicker.includes('quality: 0.85')).toBe(false);
  });

  test('compressWebBlobForUpload compresses images at 0.8 quality, preserves original filename, skips PDFs, and never inflates smaller files', async () => {
    expect(isCompressibleImageMime('image/png')).toBe(true);
    expect(isCompressibleImageMime('image/jpeg')).toBe(true);
    expect(isCompressibleImageMime('image/webp')).toBe(true);
    expect(isCompressibleImageMime('application/pdf')).toBe(false);

    expect(resolveCompressionTargetMime('image/jpeg')).toBe('image/jpeg');
    expect(resolveCompressionTargetMime('image/png')).toBe('image/webp');

    // 1. Compressible PNG shrinks via 0.8 encoder while preserving Filename.png
    const rawPng = new Blob([new Uint8Array(100_000)], { type: 'image/png' });
    let capturedQuality = 0;
    let capturedMime = '';
    const compressed = await compressWebBlobForUpload({
      blob: rawPng,
      fileName: 'Filename.png',
      mimeType: 'image/png',
      encodeFn: async (_blob, targetMime, quality) => {
        capturedMime = targetMime;
        capturedQuality = quality;
        return {
          blob: new Blob([new Uint8Array(24_000)], { type: 'image/webp' }),
          mimeType: 'image/webp',
        };
      },
    });

    expect(capturedQuality).toBe(0.8);
    expect(capturedMime).toBe('image/webp');
    expect(compressed.fileName).toBe('Filename.png');
    expect(compressed.mimeType).toBe('image/webp');
    expect(compressed.sizeBytes).toBe(24_000);

    // 2. Never inflates if compressed output >= original size
    const tinyJpg = new Blob([new Uint8Array(4_000)], { type: 'image/jpeg' });
    const keptOriginal = await compressWebBlobForUpload({
      blob: tinyJpg,
      fileName: 'tiny.jpg',
      mimeType: 'image/jpeg',
      encodeFn: async () => ({
        blob: new Blob([new Uint8Array(5_500)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
      }),
    });
    expect(keptOriginal.blob).toBe(tinyJpg);
    expect(keptOriginal.sizeBytes).toBe(4_000);
    expect(keptOriginal.mimeType).toBe('image/jpeg');

    // 3. PDFs bypass image compression untouched
    const pdfBlob = new Blob([new Uint8Array(50_000)], { type: 'application/pdf' });
    let encoderCalledForPdf = false;
    const pdfResult = await compressWebBlobForUpload({
      blob: pdfBlob,
      fileName: 'LabResult.pdf',
      mimeType: 'application/pdf',
      encodeFn: async () => {
        encoderCalledForPdf = true;
        return null;
      },
    });
    expect(encoderCalledForPdf).toBe(false);
    expect(pdfResult.blob).toBe(pdfBlob);
    expect(pdfResult.sizeBytes).toBe(50_000);
  });

  test('upload screens contain zero user-facing copy mentioning compression', () => {
    const webUpload = readApp('navigation/screens/files/FilesUpload.screen.web.tsx');
    const nativeUpload = readApp('navigation/screens/files/FilesUpload.screen.tsx');

    // Strip import statements before checking UI source for any 'compress' wording
    const stripImports = (s: string) =>
      s
        .split('\n')
        .filter((line) => !line.trim().startsWith('import '))
        .join('\n');

    expect(/compressing|compressed/i.test(stripImports(webUpload))).toBe(false);
    expect(/compressing|compressed/i.test(stripImports(nativeUpload))).toBe(false);
  });
});

describe('6. Redesigned File Viewer & Safe Android Bottom Tabs Resilience', () => {
  test('MainBottomTabs.tsx safely probes Android MaterialSymbols to avoid host exception crash', () => {
    const tabsSource = readApp('navigation/navigators/MainBottomTabs.tsx');
    expect(tabsSource.includes('checkAndroidSymbolSupport')).toBe(true);
    expect(tabsSource.includes('variant: \'rounded\'')).toBe(true);
    expect(tabsSource.includes('MaterialSymbol.getImageSource')).toBe(true);
    // Must wrap variant: rounded in try/catch to protect older APKs without rounded fonts
    expect(tabsSource.includes('try {')).toBe(true);
    expect(tabsSource.includes('catch {')).toBe(true);
  });

  test('FilesStack.tsx disables native headers for FileViewer to prevent duplicate back buttons', () => {
    const filesStackSource = readApp('navigation/navigators/FilesStack.tsx');
    expect(filesStackSource.includes('FileViewerScreen: createNativeStackScreen({')).toBe(true);
    expect(filesStackSource.includes('headerShown: false')).toBe(true);
  });

  test('FileViewer.screen.tsx renders FileViewerHeader and icon-only floating clinical action pill', () => {
    const nativeViewerSource = readApp('navigation/screens/files/FileViewer.screen.tsx');
    expect(nativeViewerSource.includes('<FileViewerHeader')).toBe(true);
    expect(nativeViewerSource.includes('styles.floatingPill')).toBe(true);
    expect(nativeViewerSource.includes('BackHandler.addEventListener')).toBe(true);
    expect(nativeViewerSource.includes('FileDetailsModal')).toBe(true);

    // Floating pill has Full Screen, Save, Details, Delete as icon-only symbols without text labels
    expect(nativeViewerSource.includes('name="fullscreen"')).toBe(true);
    expect(nativeViewerSource.includes('name="download"')).toBe(true);
    expect(nativeViewerSource.includes('name="info"')).toBe(true);
    expect(nativeViewerSource.includes('name="trash"')).toBe(true);
    expect(nativeViewerSource.includes('pointerEvents="auto"')).toBe(true);
    expect(nativeViewerSource.includes('elevation: 25')).toBe(true);

    // Verify no text labels inside the floating pill buttons
    const pillSection = nativeViewerSource.substring(
      nativeViewerSource.indexOf('styles.floatingPill,'),
      nativeViewerSource.indexOf('{/* 4. Details & Rename Sheet Modal */}')
    );
    expect(pillSection.includes('ThemedText')).toBe(false);
  });

  test('FileViewer.screen.web.tsx provides icon-only floating pill with clean header title', () => {
    const webViewerSource = readApp('navigation/screens/files/FileViewer.screen.web.tsx');
    expect(webViewerSource.includes('styles.floatingPill')).toBe(true);
    expect(webViewerSource.includes('FileDetailsModal')).toBe(true);

    // Floating pill has Full Screen, Save, Details, Delete as icon-only symbols without text labels
    expect(webViewerSource.includes('name="fullscreen"')).toBe(true);
    expect(webViewerSource.includes('name="download"')).toBe(true);
    expect(webViewerSource.includes('name="info"')).toBe(true);
    expect(webViewerSource.includes('name="trash"')).toBe(true);

    // Verify no text labels inside the floating pill buttons
    const pillSection = webViewerSource.substring(
      webViewerSource.indexOf('styles.floatingPill,'),
      webViewerSource.indexOf('{/* 3. Full Screen Modal */}')
    );
    expect(pillSection.includes('ThemedText')).toBe(false);
  });

  test('formatViewerHeaderTitle omits category suffix when requested to avoid duplicating category chip', () => {
    expect(
      formatViewerHeaderTitle({ name: 'Report.pdf' }, null)
    ).toBe('Report.pdf');
    expect(
      formatViewerHeaderTitle({ name: 'Report.pdf' }, 'Lab Result', { includeCategory: false })
    ).toBe('Report.pdf');
  });

  test('Modern Share Icon & Pencil-Only Rename button without "Rename" label', () => {
    const iconNative = readApp('components/ui/Icon.tsx');
    const iconWeb = readApp('components/ui/Icon.web.tsx');
    expect(iconNative.includes('share: Share,')).toBe(true);
    expect(iconNative.includes('share: Share2')).toBe(false);
    expect(iconWeb.includes('share: Share,')).toBe(true);
    expect(iconWeb.includes('share: Share2')).toBe(false);

    const modalSource = readApp('components/files/FileDetailsModal.tsx');
    expect(modalSource.includes('name="edit"')).toBe(true);
    expect(modalSource.includes('>Rename<')).toBe(false);
    expect(modalSource.includes('Rename\n')).toBe(false);
  });

  test('Web header displays document type badge chip and modern share button', () => {
    const webHeaderSource = readApp('components/layout/WebPageHeader.web.tsx');
    expect(webHeaderSource.includes('categoryBadge')).toBe(true);
    expect(webHeaderSource.includes('categoryLabel')).toBe(true);
    expect(webHeaderSource.includes('onShare')).toBe(true);
    expect(webHeaderSource.includes('name="share"')).toBe(true);

    const frameSource = readApp('components/layout/WebAppFrame.web.tsx');
    expect(frameSource.includes('categoryLabel={headerOverride?.categoryLabel}')).toBe(true);
    expect(frameSource.includes('onShare={headerOverride?.onShare}')).toBe(true);

    const webViewerSource = readApp('navigation/screens/files/FileViewer.screen.web.tsx');
    expect(
      webViewerSource.includes(
        "useRegisterWebHeaderOverride(\n    'FileViewerScreen',\n    viewerHeaderTitle,\n    viewerHeaderSubtitle,\n    categoryLabel,\n    handleShare\n  )"
      )
    ).toBe(true);
  });
});
