import { useEffect, useState, useCallback } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import Screen from 'components/layout/Screen';
import { db } from '@db/index';
import { consultations } from '@db/schema/consultations';
import { eq, desc } from 'drizzle-orm';
import ProfileReadOnlyField from 'components/profile/ProfileReadOnlyField';
import ProfileSectionHeader from 'components/profile/ProfileSectionHeader';
import { useClinicNameMap } from 'hooks/useClinicNameMap';
import { usePatientId } from 'hooks/usePatientId';
import { useProfileSync } from 'hooks/useProfileSync';

export default function ConsultationsScreen() {
  const patientId = usePatientId();
  const { getClinicName } = useClinicNameMap();
  const { colors, radii, spacing } = useAppTheme();
  const layout = useScreenLayout();
  const { isDesktop } = layout;
  const [records, setRecords] = useState<any[]>([]);

  const load = useCallback(() => {
    db.select().from(consultations).where(eq(consultations.patientId, patientId)).orderBy(desc(consultations.visitDate))
      .then(setRecords).catch(console.error);
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  useProfileSync(load);

  return (
    <Screen width="full" scroll={false} padded={false}>
      <FlatList
        key={isDesktop ? 'grid-2' : 'list-1'}
        numColumns={isDesktop ? 2 : 1}
        data={records}
        keyExtractor={(item) => item.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          styles.content,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingTop: layout.pageTopPadding,
            paddingBottom: layout.pageBottomPadding,
            maxWidth: layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.content),
            width: '100%',
            alignSelf: 'center',
            gap: spacing.md,
          },
        ]}
        columnWrapperStyle={isDesktop ? { gap: spacing.md } : undefined}
        ListEmptyComponent={<ProfileSectionHeader title="" description="No consultations recorded yet." />}
        renderItem={({ item }) => (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: radii.lg, padding: spacing.md, flex: 1 }]}>
            <ProfileSectionHeader title={item.visitDate ? new Date(item.visitDate).toLocaleDateString() : 'Visit'} />
            <ProfileReadOnlyField label="Visit Type" value={item.visitType} />
            <ProfileReadOnlyField label="Clinic Source" value={getClinicName(item.clinicId) ?? item.clinicName ?? null} />
            <ProfileReadOnlyField label="Provider" value={item.doctorName} />
            <ProfileReadOnlyField label="Specialty" value={item.doctorSpecialty} />
            <ProfileReadOnlyField label="Chief Complaint" value={item.chiefComplaint} />
            <ProfileReadOnlyField label="Primary Diagnosis" value={item.primaryDiagnosis} markdown />
            <ProfileReadOnlyField label="ICD-10 Code" value={item.icd10Code} />
            <ProfileReadOnlyField label="Secondary Diagnoses" value={item.secondaryDiagnoses} />
            <ProfileReadOnlyField label="Home Instructions" value={item.homeInstructions ?? item.followUpInstructions} markdown />
            <ProfileReadOnlyField label="Follow-up Date" value={item.followUpDate} />
            <ProfileReadOnlyField label="Referral Issued" value={item.referralIssued} />
          </View>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {},
  card: { borderWidth: StyleSheet.hairlineWidth },
});
