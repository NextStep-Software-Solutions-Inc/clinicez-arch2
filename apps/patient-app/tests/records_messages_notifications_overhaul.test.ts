import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { resolveActiveSection } from '../navigation/webSections';
import {
  resolveAppointmentIdFromPayload,
  resolveConversationIdFromPayload,
  resolveNotificationNavTarget,
} from '../services/notifications/notificationRouting';
import { inferNotificationCategoryFromType } from '../services/notifications/wireMapping';

const readPatientFile = (relPath: string) =>
  fs.readFileSync(path.resolve(import.meta.dir, '..', relPath), 'utf8');

describe('Records, Messages & Notifications Overhaul and Cross-Platform Push', () => {
  it('resolveActiveSection maps Records and Document detail routes to RecordsScreen without falling back to HomeScreen', () => {
    const navState = (name: string) => ({ index: 0, routes: [{ name }] } as any);

    for (const route of [
      'RecordsScreen',
      'FilesScreen',
      'FilesBrowserScreen',
      'FilesUploadScreen',
      'FileViewerScreen',
      'ExternalOpenConsentScreen',
      'DocumentsScreen',
      'PrescriptionDetailScreen',
      'LabRequestDetailScreen',
      'LabResultDetailScreen',
      'MedicalCertificateDetailScreen',
      'ReferralLetterDetailScreen',
      'UploadLabResultScreen',
      'ExternalDispenseScreen',
    ]) {
      expect(resolveActiveSection(navState(route))).toBe('RecordsScreen');
    }

    expect(resolveActiveSection(navState('MessagesInboxScreen'))).toBe('MessagesInboxScreen');
    expect(resolveActiveSection(navState('ConversationThreadScreen'))).toBe('MessagesInboxScreen');
    expect(resolveActiveSection(navState('NewMessageInquiryScreen'))).toBe('MessagesInboxScreen');
    expect(resolveActiveSection(navState('NotificationScreen'))).toBe('NotificationScreen');
    expect(resolveActiveSection(navState('NotificationDetailScreen'))).toBe('NotificationScreen');
  });

  it('WebAppFrame suppresses duplicate WebPageHeader on self-header pushed sub-screens', () => {
    const src = readPatientFile('components/layout/WebAppFrame.web.tsx');
    const match = src.match(/SELF_HEADER_PUSHED_SCREENS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
    expect(match).not.toBeNull();
    const list = match![1];

    for (const screen of [
      'MessagesInboxScreen',
      'NewMessageInquiryScreen',
      'ConversationThreadScreen',
      'NotificationScreen',
      'NotificationDetailScreen',
      'DocumentsScreen',
      'PrescriptionDetailScreen',
      'LabRequestDetailScreen',
      'LabResultDetailScreen',
      'MedicalCertificateDetailScreen',
      'ReferralLetterDetailScreen',
      'UploadLabResultScreen',
      'ExternalDispenseScreen',
      'ExternalOpenConsentScreen',
    ]) {
      expect(list).toContain(`'${screen}'`);
    }
    expect(list).not.toContain("'FileViewerScreen'");
  });

  it('Records & Documents sub-screens adopt DetailScreenScaffold, canonical primitives, and non-overlapping headers', () => {
    for (const rel of [
      'navigation/screens/documents/Documents.screen.tsx',
      'navigation/screens/documents/PrescriptionDetail.screen.tsx',
      'navigation/screens/documents/LabRequestDetail.screen.tsx',
      'navigation/screens/documents/LabResultDetail.screen.tsx',
      'navigation/screens/documents/MedicalCertificateDetail.screen.tsx',
      'navigation/screens/documents/UploadLabResult.screen.tsx',
      'navigation/screens/documents/ExternalDispense.screen.tsx',
      'navigation/screens/files/ExternalOpenConsent.screen.tsx',
      'navigation/screens/files/FilesUpload.screen.tsx',
      'navigation/screens/messages/NewMessageInquiry.screen.tsx',
      'navigation/screens/NotificationDetail.screen.tsx',
    ]) {
      const src = readPatientFile(rel);
      expect(src).toContain('DetailScreenScaffold');
    }

    const webUploadSrc = readPatientFile('navigation/screens/files/FilesUpload.screen.web.tsx');
    expect(webUploadSrc).not.toContain('DetailSectionCard');
    expect(webUploadSrc).toContain('Record Details');
    expect(webUploadSrc).toContain('shape="pill"');

    const recordsSrc = readPatientFile('navigation/screens/records/Records.screen.tsx');
    expect(recordsSrc).toContain('TabHomeHeader');
    expect(recordsSrc).toContain('DetailHeroTitle');
    expect(recordsSrc).toContain('SearchModal');
    expect(recordsSrc).toContain('LiveHomeOfflinePillBanner');
    expect(recordsSrc).not.toContain("'MainBottomTabs'");
  });

  it('MessagesInbox uses TabHomeHeader, SearchBar, FilterChipBar, LiveHomeOfflinePillBanner and removes overlapping FAB', () => {
    const inboxSrc = readPatientFile('navigation/screens/messages/MessagesInbox.screen.tsx');
    expect(inboxSrc).toContain('TabHomeHeader');
    expect(inboxSrc).toContain('<SearchBar');
    expect(inboxSrc).toContain('<SearchModal');
    expect(inboxSrc).toContain('<FilterChipBar');
    expect(inboxSrc).toContain('LiveHomeOfflinePillBanner');
    expect(inboxSrc).toContain('New Message');
    expect(inboxSrc).not.toContain('New Inquiry');
    expect(inboxSrc).not.toContain('<Card');
    expect(inboxSrc).not.toContain('styles.fab');

    const threadSrc = readPatientFile('navigation/screens/messages/ConversationThread.screen.tsx');
    expect(threadSrc).toContain("screen: 'MessagesScreen'");
    expect(threadSrc).not.toContain("screen: 'MessagesInboxScreen'");
  });

  it('notificationRouting resolves backend compact push actions and composite sourceId UUIDs accurately', () => {
    const apptUuid = '11111111-2222-3333-4444-555555555555';
    expect(resolveAppointmentIdFromPayload(`appointment:${apptUuid}:booked`, {})).toBe(apptUuid);
    expect(
      resolveAppointmentIdFromPayload(`appointment:${apptUuid}:booked`, {
        appointmentId: '99999999-2222-3333-4444-555555555555',
      }),
    ).toBe('99999999-2222-3333-4444-555555555555');

    expect(
      resolveNotificationNavTarget({
        action: 'appointment',
        sourceId: `appointment:${apptUuid}:reminder_2h`,
      }),
    ).toEqual({
      screen: 'AppointmentDetailScreen',
      params: { appointmentId: apptUuid, id: apptUuid },
    });

    expect(resolveConversationIdFromPayload(`conversation:${apptUuid}`, {})).toBe(apptUuid);
    expect(
      resolveNotificationNavTarget({
        action: 'messages',
        conversationId: 'conv-42',
        facilityName: 'Nextstep OPD',
        scope: 'Clinic',
      }),
    ).toEqual({
      screen: 'ConversationThreadScreen',
      params: { conversationId: 'conv-42', title: 'Nextstep OPD', scope: 'Clinic' },
    });

    expect(resolveNotificationNavTarget({ action: 'messages' })).toEqual({
      screen: 'BottomTabs',
      params: { screen: 'MessagesScreen' },
    });
    expect(resolveNotificationNavTarget({ action: 'records' })).toEqual({
      screen: 'BottomTabs',
      params: { screen: 'FilesScreen' },
    });
    expect(resolveNotificationNavTarget({ action: 'queue' })).toEqual({
      screen: 'BottomTabs',
      params: { screen: 'AppointmentsScreen' },
    });
  });

  it('Android manifest, Service Worker, notification settings, and screens wire cross-platform push and synced preferences', () => {
    const appConfigSrc = readPatientFile('app.config.ts');
    expect(appConfigSrc).toContain("'android.permission.POST_NOTIFICATIONS'");

    const swSrc = readPatientFile('public/sw.js');
    expect(swSrc).toContain("addEventListener('push'");
    expect(swSrc).toContain("addEventListener('notificationclick'");
    expect(swSrc).toContain('CLINICEZ_NOTIFICATION_CLICK');

    for (const rel of [
      'navigation/screens/settings/NotificationsSettings.screen.tsx',
      'navigation/screens/settings/NotificationsSettings.screen.web.tsx',
    ]) {
      const src = readPatientFile(rel);
      expect(src).toContain('setPreferenceWithSync');
      expect(src).toContain('syncPreferencesFromBackend');
      expect(src).toContain('scheduleLocalNotification');
      expect(src).toContain('clearAllNotificationsWithSync');
    }

    const nativeNotifSrc = readPatientFile('navigation/screens/Notification.screen.tsx');
    const webNotifSrc = readPatientFile('navigation/screens/Notification.screen.web.tsx');
    const detailNotifSrc = readPatientFile('navigation/screens/NotificationDetail.screen.tsx');

    for (const src of [nativeNotifSrc, webNotifSrc]) {
      expect(src).toContain('CollapsibleHeader');
      expect(src).toContain('DetailHeroTitle');
      expect(src).toContain('<SearchBar');
      expect(src).toContain('RecordSkeletonList');
      expect(src).toContain('LiveHomeOfflinePillBanner');
    }
    expect(detailNotifSrc).toContain('resolveAppointmentIdFromPayload');
    expect(detailNotifSrc).toContain('resolveConversationIdFromPayload');
    expect(detailNotifSrc).toContain('setIsLoading(false)');
  });

  it('Enforces open-canvas sectional styling, transparent overlay headers, mobile-only notification swipe, and category inference', () => {
    const emptyStateSrc = readPatientFile('components/ui/EmptyState.tsx');
    expect(emptyStateSrc).toContain("surface = 'plain'");

    const scaffoldSrc = readPatientFile('components/layout/DetailScreenScaffold.tsx');
    expect(scaffoldSrc).toContain('overlay');

    const nativeNotifSrc = readPatientFile('navigation/screens/Notification.screen.tsx');
    const webNotifSrc = readPatientFile('navigation/screens/Notification.screen.web.tsx');

    expect(nativeNotifSrc).toContain('overlay');
    expect(nativeNotifSrc).toContain('if (!isCompact)');
    expect(nativeNotifSrc).toContain('renderLeftActions');
    expect(nativeNotifSrc).toContain('renderRightActions');
    expect(nativeNotifSrc).not.toContain('<Card');

    expect(webNotifSrc).toContain('overlay');
    expect(webNotifSrc).toContain('enabled={isCompact}');
    expect(webNotifSrc).toContain('renderLeftActions');
    expect(webNotifSrc).toContain('renderRightActions');
    expect(webNotifSrc).toContain('{!isCompact ?');
    expect(webNotifSrc).not.toContain('<Card');

    expect(inferNotificationCategoryFromType('appointment_reminder')).toBe('appointments');
    expect(inferNotificationCategoryFromType('medication_reminder')).toBe('reminders');
    expect(inferNotificationCategoryFromType('lab_result')).toBe('clinic');
    expect(inferNotificationCategoryFromType('clinic_announcement')).toBe('clinic');
    expect(inferNotificationCategoryFromType('new_message')).toBe('messages');
    expect(inferNotificationCategoryFromType('system')).toBe('system');

    const notifSvcSrc = readPatientFile('services/notifications/notificationService.ts');
    expect(notifSvcSrc).toContain('inferNotificationCategoryFromType');
  });

  it('Enforces fixed bottom footers, light editorial typography, icon declutter, and desktop multi-column responsiveness', () => {
    const editorialSrc = readPatientFile('constants/editorialTypography.ts');
    expect(editorialSrc).toContain("fontWeight: '400'");
    expect(editorialSrc).toContain("fontWeight: '500'");
    expect(editorialSrc).not.toContain("fontWeight: '600'");
    expect(editorialSrc).not.toContain("fontWeight: '700'");

    const scaffoldSrc = readPatientFile('components/layout/DetailScreenScaffold.tsx');
    expect(scaffoldSrc).toContain('footer?: React.ReactNode');
    expect(scaffoldSrc).toContain('{footerNode}');

    for (const rel of [
      'navigation/screens/messages/NewMessageInquiry.screen.tsx',
      'navigation/screens/files/FilesUpload.screen.web.tsx',
      'navigation/screens/files/FilesUpload.screen.tsx',
      'navigation/screens/documents/UploadLabResult.screen.tsx',
      'navigation/screens/documents/ExternalDispense.screen.tsx',
      'navigation/screens/NotificationDetail.screen.tsx',
    ]) {
      const src = readPatientFile(rel);
      expect(src).toContain('footer={footerNode}');
      expect(src).toContain('editorialType');
    }

    const newMsgSrc = readPatientFile('navigation/screens/messages/NewMessageInquiry.screen.tsx');
    const sendBtnMatch = newMsgSrc.match(
      /label=\{isSubmitting \? 'Sending\.\.\.' : 'Send Message'\}[\s\S]{0,320}\/>/,
    );
    expect(sendBtnMatch).not.toBeNull();
    expect(sendBtnMatch![0]).not.toContain('icon=');
    expect(newMsgSrc).toContain('isDesktop');
    expect(newMsgSrc).toContain('disabled={!canSubmit}');
    expect(newMsgSrc).toContain('toggle-non-emergency-confirmation');
    expect(newMsgSrc).toContain('accessibilityRole="checkbox"');
    expect(newMsgSrc).not.toContain('Non-Emergency Confirmed');

    const recordsSrc = readPatientFile('navigation/screens/records/Records.screen.tsx');
    expect(recordsSrc).toContain('pullDocumentChanges');
    expect(recordsSrc).toContain('DOCUMENTS_SYNCED_EVENT');
    expect(recordsSrc).toContain('CLINICAL INSIGHTS');
    expect(recordsSrc).toContain('getTokenRef');
    expect(recordsSrc).not.toContain('chevronRight');

    const messagesSrc = readPatientFile('navigation/screens/messages/MessagesInbox.screen.tsx');
    expect(messagesSrc).not.toContain('chevronRight');
    expect(messagesSrc).toContain('rowHideSlot');

    const docsSrc = readPatientFile('navigation/screens/documents/Documents.screen.tsx');
    expect(docsSrc).not.toContain('chevronRight');

    const avsSrc = readPatientFile('components/records/AfterVisitSummaryCard.tsx');
    expect(avsSrc).not.toContain('chevronRight');

    const webDbSrc = readPatientFile('db/index.web.ts');
    expect(webDbSrc).toContain('inbox_lab_results');
    expect(webDbSrc).toContain("name: 'local_path'");
    expect(webDbSrc).toContain("name: 'is_cached'");

    const m0020Sql = readPatientFile('drizzle/0020_inbox_lab_results_cache.sql');
    expect(m0020Sql).toContain('ALTER TABLE `inbox_lab_results` ADD `local_path` text');
    expect(m0020Sql).toContain('ALTER TABLE `inbox_lab_results` ADD `is_cached` integer DEFAULT false NOT NULL');
  });
});
