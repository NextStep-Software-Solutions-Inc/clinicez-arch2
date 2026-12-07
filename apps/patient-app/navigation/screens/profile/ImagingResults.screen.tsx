import { useEffect, useState, useCallback } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { useAppTheme } from 'contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import Screen from 'components/layout/Screen';
import { db } from '@db/index';
import { imagingResults } from '@db/schema/imagingResults';
import { eq, desc } from 'drizzle-orm';
import ProfileReadOnlyField from 'components/profile/ProfileReadOnlyField';
import ProfileSectionHeader from 'components/profile/ProfileSectionHeader';
import { useClinicNameMap } from 'hooks/useClinicNameMap';
import { usePatientId } from 'hooks/usePatientId';
import { useProfileSync } from 'hooks/useProfileSync';

export default function ImagingResultsScreen() {
  const patientId = usePatientId();
  const { getClinicName } = useClinicNameMap();
  const { colors, radii, spacing } = useAppTheme();
  const layout = useScreenLayout();
  const { isDesktop } = layout;
  const [records, setRecords] = useState<any[]>([]);

  const load = useCallback(() => {
    db.select().from(imagingResults).where(eq(imagingResults.patientId, patientId)).orderBy(desc(imagingResults.examDate))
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
        ListEmptyComponent={<ProfileSectionHeader title="" description="No imaging results recorded yet." />}
        renderItem={({ item }) => (
          <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, borderRadius: radii.lg, padding: spacing.md, flex: 1 }]}>
            <ProfileSectionHeader title={[item.imagingType, item.bodyPart].filter(Boolean).join(' — ') || 'Imaging Result'} />
            <ProfileReadOnlyField label="Date" value={item.examDate} />
            <ProfileReadOnlyField label="Imaging Type" value={item.imagingType} />
            <ProfileReadOnlyField label="Body Part" value={item.bodyPart} />
            <ProfileReadOnlyField label="Radiologist" value={item.radiologist} />
            <ProfileReadOnlyField label="Findings" value={item.findings} markdown />
            <ProfileReadOnlyField label="Impression" value={item.impression} markdown />
            <ProfileReadOnlyField label="Recommendation" value={item.recommendation} markdown />
            <ProfileReadOnlyField label="Clinic Source" value={getClinicName(item.clinicId) ?? item.orderingPhysician ?? null} />
            <ProfileReadOnlyField label="Ordered By" value={item.orderingPhysician} />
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
