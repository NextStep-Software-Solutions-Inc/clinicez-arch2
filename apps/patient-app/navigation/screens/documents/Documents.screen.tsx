import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { desc, eq } from 'drizzle-orm';
import { format } from 'date-fns';
import ThemedText from '@ui/ThemedText';
import Badge from '@ui/Badge';
import EmptyState from '@ui/EmptyState';
import { AppIcon } from '@ui/Icon';
import { MotionCardEnter } from '@ui/Motion';
import { SkeletonCard } from '@ui/Skeleton';
import DetailScreenScaffold from 'components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from 'components/discovery/DetailUiParts';
import { db } from '@db/index';
import { inboxLabRequests, type InboxLabRequest } from '@db/schema/inboxLabRequests';
import { inboxLabResults, type InboxLabResult } from '@db/schema/inboxLabResults';
import { inboxMedicalCertificates, type InboxMedicalCertificate } from '@db/schema/inboxMedicalCertificates';
import { inboxPrescriptions, type InboxPrescription } from '@db/schema/inboxPrescriptions';
import { inboxReferralLetters, type InboxReferralLetter } from '@db/schema/inboxReferralLetters';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import { usePatientId } from 'hooks/usePatientId';
import { SCREEN_MAX_WIDTH } from 'hooks/useScreenLayout';
import { useDocumentsPull, useLocalQuery } from 'hooks/useDocuments';
import { parseLabRequestItems, parsePrescriptionItems } from 'services/sync/documentMappers';
import {
  labStageChip,
  prescriptionStageChip,
  provenanceBadge,
  verificationBadge,
  type Chip,
} from 'services/documents/presentation';
import type { IconName } from 'components/ui/iconNames';

type DocumentTab = 'labRequests' | 'prescriptions' | 'results' | 'certificates' | 'referrals';

interface Inbox {
  labRequests: InboxLabRequest[];
  prescriptions: InboxPrescription[];
  results: InboxLabResult[];
  certificates: InboxMedicalCertificate[];
  referrals: InboxReferralLetter[];
}

type DocumentDetailScreen =
  | 'LabRequestDetailScreen'
  | 'PrescriptionDetailScreen'
  | 'LabResultDetailScreen'
  | 'MedicalCertificateDetailScreen'
  | 'ReferralLetterDetailScreen';

const EMPTY_INBOX: Inbox = {
  labRequests: [],
  prescriptions: [],
  results: [],
  certificates: [],
  referrals: [],
};

const TABS: { key: DocumentTab; label: string; icon: IconName; emptyTitle: string; emptyMessage: string }[] = [
  {
    key: 'labRequests',
    label: 'Lab requests',
    icon: 'lab',
    emptyTitle: 'No lab requests',
    emptyMessage: 'Lab requests your doctors issue appear here once they sync.',
  },
  {
    key: 'prescriptions',
    label: 'Prescriptions',
    icon: 'pill',
    emptyTitle: 'No prescriptions',
    emptyMessage: 'Prescriptions your doctors issue appear here once they sync.',
  },
  {
    key: 'results',
    label: 'Results',
    icon: 'clipboard',
    emptyTitle: 'No results yet',
    emptyMessage: 'Lab results from Clinic EZ labs, external labs, and your uploads appear here.',
  },
  {
    key: 'certificates',
    label: 'Certificates',
    icon: 'document',
    emptyTitle: 'No certificates',
    emptyMessage: 'Medical certificates your doctors issue appear here once they sync.',
  },
  {
    key: 'referrals',
    label: 'Referrals',
    icon: 'send',
    emptyTitle: 'No referral letters',
    emptyMessage: 'Referral letters your doctors issue appear here once they sync.',
  },
];

const DATE_FORMAT = 'MMM d, yyyy';

function useInbox(patientId: string) {
  return useLocalQuery<Inbox>(
    async () => {
      const [labRequests, prescriptions, results, certificates, referrals] = await Promise.all([
        db
          .select()
          .from(inboxLabRequests)
          .where(eq(inboxLabRequests.patientId, patientId))
          .orderBy(desc(inboxLabRequests.issuedAt)),
        db
          .select()
          .from(inboxPrescriptions)
          .where(eq(inboxPrescriptions.patientId, patientId))
          .orderBy(desc(inboxPrescriptions.issuedAt)),
        db
          .select()
          .from(inboxLabResults)
          .where(eq(inboxLabResults.patientId, patientId))
          .orderBy(desc(inboxLabResults.resultedAt)),
        db
          .select()
          .from(inboxMedicalCertificates)
          .where(eq(inboxMedicalCertificates.patientId, patientId))
          .orderBy(desc(inboxMedicalCertificates.issuedAt)),
        db
          .select()
          .from(inboxReferralLetters)
          .where(eq(inboxReferralLetters.patientId, patientId))
          .orderBy(desc(inboxReferralLetters.issuedAt)),
      ]);
      return { labRequests, prescriptions, results, certificates, referrals };
    },
    EMPTY_INBOX,
    [patientId],
  );
}

function summarise(names: string[], emptyLabel: string): string {
  if (names.length === 0) return emptyLabel;
  const [first, ...rest] = names;
  return rest.length > 0 ? `${first} +${rest.length} more` : first;
}

interface DocumentRowProps {
  icon: IconName;
  title: string;
  subtitle: string;
  caption: string;
  chips: Chip[];
  showDivider?: boolean;
  onPress: () => void;
}

function DocumentRow({
  title,
  subtitle,
  caption,
  chips,
  showDivider = false,
  onPress,
}: Omit<DocumentRowProps, 'icon'>) {
  const { colors, spacing, radii, sizes } = useAppTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={(state) => {
        const s = state as { pressed: boolean; hovered?: boolean; focused?: boolean };
        return [
          styles.docRow,
          {
            backgroundColor: s.hovered ? colors.surfaceSubtle : colors.transparent,
            borderRadius: s.hovered ? radii.md : 0,
            paddingVertical: spacing.md + spacing.xxs,
            paddingHorizontal: spacing.xs,
            gap: spacing.xs,
            borderBottomWidth: showDivider ? StyleSheet.hairlineWidth : 0,
            borderBottomColor: colors.borderLight,
            opacity: s.pressed ? 0.78 : 1,
          },
          Platform.OS === 'web'
            ? ({
                cursor: 'pointer',
                transition: 'background-color 140ms ease',
              } as unknown as ViewStyle)
            : null,
          Platform.OS === 'web' && s.focused
            ? ({
                outlineColor: colors.focusRing,
                outlineWidth: 2,
                outlineOffset: 2,
                outlineStyle: 'solid',
              } as unknown as ViewStyle)
            : null,
        ];
      }}
    >
      <View style={[styles.rowTop, { gap: spacing.md }]}>
        <View style={styles.flex}>
          <ThemedText variant="bodyMedium" numberOfLines={2} style={editorialType.rowTitle}>
            {title}
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" numberOfLines={1} style={editorialType.subtitle}>
            {subtitle}
          </ThemedText>
        </View>
        {chips.length > 0 ? (
          <View style={[styles.chips, { gap: spacing.xs }]}>
            {chips.map((chip) => (
              <Badge key={chip.label} label={chip.label} tone={chip.tone} size="sm" />
            ))}
          </View>
        ) : null}
        <AppIcon name="forward" size={sizes.iconSm} color="textMuted" />
      </View>
      <ThemedText variant="caption" color="textMuted">
        {caption}
      </ThemedText>
    </Pressable>
  );
}

export default function DocumentsScreen() {
  const patientId = usePatientId();
  const navigation = useNavigation<any>();
  const { colors, spacing, radii, sizes } = useAppTheme();
  const { data: inbox, loaded } = useInbox(patientId);
  const { refreshing, refresh } = useDocumentsPull();
  const [tab, setTab] = useState<DocumentTab>('labRequests');

  const counts: Record<DocumentTab, number> = {
    labRequests: inbox.labRequests.length,
    prescriptions: inbox.prescriptions.length,
    results: inbox.results.length,
    certificates: inbox.certificates.length,
    referrals: inbox.referrals.length,
  };
  const activeTab = TABS.find((item) => item.key === tab) ?? TABS[0];

  const open = (screen: DocumentDetailScreen, id: string) =>
    navigation.navigate('Main', { screen, params: { id } });

  const rows = (() => {
    switch (tab) {
      case 'labRequests':
        return inbox.labRequests.map((request, index) => (
          <MotionCardEnter key={request.id} index={index}>
            <DocumentRow
              title={request.title}
              subtitle={summarise(
                parseLabRequestItems(request.itemsJson).map((item) => item.name),
                'No tests listed',
              )}
              caption={`${request.orderingFacilityName ?? 'Unknown facility'} · ${format(request.issuedAt, DATE_FORMAT)}`}
              chips={[labStageChip(request.stage)]}
              showDivider={index < inbox.labRequests.length - 1}
              onPress={() => open('LabRequestDetailScreen', request.id)}
            />
          </MotionCardEnter>
        ));
      case 'prescriptions':
        return inbox.prescriptions.map((prescription, index) => (
          <MotionCardEnter key={prescription.id} index={index}>
            <DocumentRow
              title={`Prescription ${prescription.prescriptionNumber}`}
              subtitle={summarise(
                parsePrescriptionItems(prescription.itemsJson).map((item) => item.genericName),
                'No medicines listed',
              )}
              caption={`${prescription.prescriberName} · ${format(prescription.issuedAt, DATE_FORMAT)}`}
              chips={[prescriptionStageChip(prescription.stage)]}
              showDivider={index < inbox.prescriptions.length - 1}
              onPress={() => open('PrescriptionDetailScreen', prescription.id)}
            />
          </MotionCardEnter>
        ));
      case 'results':
        return inbox.results.map((result, index) => (
          <MotionCardEnter key={result.id} index={index}>
            <DocumentRow
              title={result.title}
              subtitle={result.laboratoryName}
              caption={format(result.resultedAt, DATE_FORMAT)}
              chips={[provenanceBadge(result.source), verificationBadge(result.verification, result.remarks)]}
              showDivider={index < inbox.results.length - 1}
              onPress={() => open('LabResultDetailScreen', result.id)}
            />
          </MotionCardEnter>
        ));
      case 'certificates':
        return inbox.certificates.map((certificate, index) => (
          <MotionCardEnter key={certificate.id} index={index}>
            <DocumentRow
              title={certificate.purpose}
              subtitle={`Certificate ${certificate.certificateNumber}`}
              caption={`${certificate.doctorName} · ${format(certificate.issuedAt, DATE_FORMAT)}`}
              chips={
                certificate.restDays
                  ? [{ label: `${certificate.restDays} rest ${certificate.restDays === 1 ? 'day' : 'days'}`, tone: 'info' }]
                  : []
              }
              showDivider={index < inbox.certificates.length - 1}
              onPress={() => open('MedicalCertificateDetailScreen', certificate.id)}
            />
          </MotionCardEnter>
        ));
      case 'referrals':
        return inbox.referrals.map((referral, index) => (
          <MotionCardEnter key={referral.id} index={index}>
            <DocumentRow
              title={referral.referredToFacility}
              subtitle={`${referral.referredDepartment} · ${referral.referralNumber}`}
              caption={`${referral.referringDoctorName} · ${format(referral.issuedAt, DATE_FORMAT)}`}
              chips={[
                {
                  label: referral.urgency,
                  tone:
                    referral.urgency.toLowerCase() === 'emergent'
                      ? 'danger'
                      : referral.urgency.toLowerCase() === 'urgent'
                        ? 'warning'
                        : 'info',
                },
              ]}
              showDivider={index < inbox.referrals.length - 1}
              onPress={() => open('ReferralLetterDetailScreen', referral.id)}
            />
          </MotionCardEnter>
        ));
    }
  })();

  return (
    <DetailScreenScaffold
      headerTitle="Clinical Documents"
      headerSubtitle="Prescriptions, lab orders, certificates & referrals"
      maxWidth={SCREEN_MAX_WIDTH.content}
      refreshing={refreshing}
      onRefresh={() => void refresh()}
    >
      <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
        <DetailHeroTitle style={editorialType.hero}>Clinical Documents</DetailHeroTitle>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          Official orders, results, prescriptions &amp; certificates from your clinics
        </ThemedText>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.tabsScroll}
        contentContainerStyle={[styles.tabs, { gap: spacing.sm }]}
        accessibilityRole="tablist"
      >
        {TABS.map((item) => {
          const selected = item.key === tab;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => setTab(item.key)}
              style={(state) => {
                const s = state as { hovered?: boolean };
                return [
                  styles.tab,
                  {
                    borderRadius: radii.full,
                    paddingVertical: spacing.xs + spacing.xxs,
                    paddingHorizontal: spacing.md + spacing.xxs,
                    borderWidth: sizes.borderWidth,
                    borderColor: selected ? colors.primary : s.hovered ? colors.borderDark : colors.border,
                    backgroundColor: selected ? colors.primary : s.hovered ? colors.surfaceSubtle : colors.card,
                  },
                  Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
                ];
              }}
            >
              <ThemedText
                variant="smallMedium"
                numberOfLines={1}
                style={{ color: selected ? colors.onPrimary : colors.textSecondary }}
              >
                {`${item.label} (${counts[item.key]})`}
              </ThemedText>
            </Pressable>
          );
        })}
      </ScrollView>

      {!loaded ? (
        <View style={{ gap: spacing.md }}>
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : counts[tab] === 0 ? (
        <EmptyState
          centered
          icon={activeTab.icon}
          title={activeTab.emptyTitle}
          message={activeTab.emptyMessage}
        />
      ) : (
        <View>{rows}</View>
      )}
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  docRow: { width: '100%' },
  docIconCircle: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tabsScroll: { flexGrow: 0 },
  tabs: { flexDirection: 'row', alignItems: 'center' },
  tab: { alignItems: 'center', flexShrink: 0 },
  rowTop: { flexDirection: 'row', alignItems: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
});
