import { useCallback, useEffect, useRef, useState } from 'react';
import { DeviceEventEmitter, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import NetInfo from '@react-native-community/netinfo';
import { db } from '@db/index';
import {
  patientAddresses,
  emergencyContacts,
  patientHealthcareProviders,
  patientAllergies,
  patientMedications,
  patientSurgicalHistory,
  patientPastIllnesses,
  patientChronicConditions,
  patientDisabilities,
  patientImmunizationsSelf,
  patientFamilyHistory,
  patientTravelHistory,
  patientPregnancies,
  vitalSigns,
  patientVitalTelemetry,
  consultations,
  prescriptions,
  labResults,
  inboxLabResults,
  imagingResults,
  vaccinationsAdministered,
  clinicalAssessments,
  patientPhysicalExamProfile,
  patientNcdQuestionnaire,
} from '@db/schema/index';
import { isNull, count, and, eq } from 'drizzle-orm';
import { normalizePatientVitalsTimeline } from '@shared/safe';
import ProfileCard from 'components/ProfileCard';
import ReproductiveHealthSection from 'components/profile/ReproductiveHealthSection';
import { SettingsSection, SettingsRow } from '@ui/SettingsItem';
import { useAppTheme } from 'contexts/ThemeContext';
import { useAuth } from 'contexts/AuthContext';
import { useOfflineAlert } from 'contexts/OfflineAlertContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from 'hooks/useScreenLayout';
import { syncFullProfile } from 'services/api/syncService';
import { loadPatientSex, type PatientSexLookupResult } from 'services/profile/patientSex';
import { useProfileSync } from 'hooks/useProfileSync';
import { dialog } from '@utils/dialog';
import { pluralizeCount as plural } from '@utils/pluralize';
import { canStartProfileBackgroundFetch } from '../../../utils/sessionExpiry';

type Counts = {
  addresses: number;
  emergency: number;
  providers: number;
  allergies: number;
  medications: number;
  surgeries: number;
  illnesses: number;
  chronic: number;
  disabilities: number;
  immunizations: number;
  family: number;
  travel: number;
  pregnancies: number;
  vitalSigns: number;
  labResults: number;
  physicalExams: number;
  clinicalAssessments: number;
  ncdQuestionnaire: number;
};

async function loadCounts(patientId: string): Promise<Counts> {
  if (!patientId) {
    return {
      addresses: 0,
      emergency: 0,
      providers: 0,
      allergies: 0,
      medications: 0,
      surgeries: 0,
      illnesses: 0,
      chronic: 0,
      disabilities: 0,
      immunizations: 0,
      family: 0,
      travel: 0,
      pregnancies: 0,
      vitalSigns: 0,
      labResults: 0,
      physicalExams: 0,
      clinicalAssessments: 0,
      ncdQuestionnaire: 0,
    };
  }

  const [
    addressCount, emergencyCount, providerCount, allergyCount, medicationCount,
    surgeryCount, illnessCount, chronicCount, disabilityCount, immunizationCount,
    familyCount, travelCount, pregnancyCount,
    vitalSignRows, telemetryRows, labResultCount, inboxLabResultCount, physicalExamCount,
    clinicalAssessmentCount, ncdCount,
  ] = await Promise.all([
    db.select({ c: count() }).from(patientAddresses).where(and(eq(patientAddresses.patientId, patientId), isNull(patientAddresses.deletedAt))),
    db.select({ c: count() }).from(emergencyContacts).where(and(eq(emergencyContacts.patientId, patientId), isNull(emergencyContacts.deletedAt))),
    db.select({ c: count() }).from(patientHealthcareProviders).where(and(eq(patientHealthcareProviders.patientId, patientId), isNull(patientHealthcareProviders.deletedAt))),
    db.select({ c: count() }).from(patientAllergies).where(and(eq(patientAllergies.patientId, patientId), isNull(patientAllergies.deletedAt))),
    db.select({ c: count() }).from(patientMedications).where(and(eq(patientMedications.patientId, patientId), isNull(patientMedications.deletedAt))),
    db.select({ c: count() }).from(patientSurgicalHistory).where(and(eq(patientSurgicalHistory.patientId, patientId), isNull(patientSurgicalHistory.deletedAt))),
    db.select({ c: count() }).from(patientPastIllnesses).where(and(eq(patientPastIllnesses.patientId, patientId), isNull(patientPastIllnesses.deletedAt))),
    db.select({ c: count() }).from(patientChronicConditions).where(and(eq(patientChronicConditions.patientId, patientId), isNull(patientChronicConditions.deletedAt))),
    db.select({ c: count() }).from(patientDisabilities).where(and(eq(patientDisabilities.patientId, patientId), isNull(patientDisabilities.deletedAt))),
    db.select({ c: count() }).from(patientImmunizationsSelf).where(and(eq(patientImmunizationsSelf.patientId, patientId), isNull(patientImmunizationsSelf.deletedAt))),
    db.select({ c: count() }).from(patientFamilyHistory).where(and(eq(patientFamilyHistory.patientId, patientId), isNull(patientFamilyHistory.deletedAt))),
    db.select({ c: count() }).from(patientTravelHistory).where(and(eq(patientTravelHistory.patientId, patientId), isNull(patientTravelHistory.deletedAt))),
    db.select({ c: count() }).from(patientPregnancies).where(and(eq(patientPregnancies.patientId, patientId), isNull(patientPregnancies.deletedAt))),
    db.select().from(vitalSigns).where(eq(vitalSigns.patientId, patientId)),
    db.select().from(patientVitalTelemetry).where(eq(patientVitalTelemetry.patientId, patientId)),
    db.select({ c: count() }).from(labResults).where(eq(labResults.patientId, patientId)),
    db.select({ c: count() }).from(inboxLabResults).where(eq(inboxLabResults.patientId, patientId)),
    db.select({ c: count() }).from(patientPhysicalExamProfile).where(eq(patientPhysicalExamProfile.patientId, patientId)),
    db.select({ c: count() }).from(clinicalAssessments).where(eq(clinicalAssessments.patientId, patientId)),
    db.select({ c: count() }).from(patientNcdQuestionnaire).where(eq(patientNcdQuestionnaire.patientId, patientId)),
  ]);

  const mergedVitalsCount = normalizePatientVitalsTimeline(
    vitalSignRows as any[],
    telemetryRows as any[],
  ).length;

  return {
    addresses: addressCount[0]?.c ?? 0,
    emergency: emergencyCount[0]?.c ?? 0,
    providers: providerCount[0]?.c ?? 0,
    allergies: allergyCount[0]?.c ?? 0,
    medications: medicationCount[0]?.c ?? 0,
    surgeries: surgeryCount[0]?.c ?? 0,
    illnesses: illnessCount[0]?.c ?? 0,
    chronic: chronicCount[0]?.c ?? 0,
    disabilities: disabilityCount[0]?.c ?? 0,
    immunizations: immunizationCount[0]?.c ?? 0,
    family: familyCount[0]?.c ?? 0,
    travel: travelCount[0]?.c ?? 0,
    pregnancies: pregnancyCount[0]?.c ?? 0,
    vitalSigns: mergedVitalsCount,
    labResults: (labResultCount[0]?.c ?? 0) + (inboxLabResultCount[0]?.c ?? 0),
    physicalExams: physicalExamCount[0]?.c ?? 0,
    clinicalAssessments: clinicalAssessmentCount[0]?.c ?? 0,
    ncdQuestionnaire: ncdCount[0]?.c ?? 0,
  };
}

export default function ProfileScreenWeb() {
  const navigation = useNavigation<any>();
  const {
    internalPatientId,
    getToken,
    isClerkLoaded,
    isClerkSignedIn,
    isSessionExpired,
    startReauth,
  } = useAuth();
  const { showOfflineAlert } = useOfflineAlert();
  const { colors, spacing, sizes } = useAppTheme();
  const layout = useScreenLayout();

  const [counts, setCounts] = useState<Counts | null>(null);
  const [patientSex, setPatientSex] = useState<PatientSexLookupResult>({ sex: null, loaded: false });
  const [isRefreshing, setIsRefreshing] = useState(false);
  const hasBackgroundFetchedRef = useRef(false);
  const inFlightBackgroundFetchRef = useRef(false);
  const loadSeqRef = useRef(0);

  const reloadProfileData = useCallback(() => {
    const seq = ++loadSeqRef.current;
    if (!internalPatientId) {
      setCounts(null);
      setPatientSex({ sex: null, loaded: false });
      return;
    }
    Promise.all([loadCounts(internalPatientId), loadPatientSex(internalPatientId)])
      .then(([nextCounts, nextSex]) => {
        if (seq !== loadSeqRef.current) return;
        setCounts(nextCounts);
        setPatientSex(nextSex);
      })
      .catch(console.error);
  }, [internalPatientId]);

  const fetchAndHydrateFullRecord = useCallback(async (): Promise<boolean> => {
    if (!internalPatientId || !isClerkLoaded || !isClerkSignedIn || isSessionExpired) return false;
    const res = await syncFullProfile(internalPatientId, getToken);
    return res.success;
  }, [internalPatientId, getToken, isClerkLoaded, isClerkSignedIn, isSessionExpired]);

  useProfileSync(reloadProfileData);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener('documents-synced', () => {
      reloadProfileData();
    });
    return () => sub.remove();
  }, [reloadProfileData]);

  useEffect(() => {
    if (isSessionExpired || !internalPatientId) {
      hasBackgroundFetchedRef.current = false;
    }
  }, [isSessionExpired, internalPatientId]);

  useEffect(() => {
    reloadProfileData();
    if (
      canStartProfileBackgroundFetch({
        internalPatientId,
        isClerkLoaded,
        isClerkSignedIn,
        isSessionExpired,
        hasBackgroundFetched: hasBackgroundFetchedRef.current,
        inFlight: inFlightBackgroundFetchRef.current,
      })
    ) {
      inFlightBackgroundFetchRef.current = true;
      NetInfo.fetch()
        .then(async (state) => {
          if (state.isConnected) {
            const ok = await fetchAndHydrateFullRecord();
            if (ok) {
              hasBackgroundFetchedRef.current = true;
              reloadProfileData();
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          inFlightBackgroundFetchRef.current = false;
        });
    }
  }, [
    fetchAndHydrateFullRecord,
    internalPatientId,
    isClerkLoaded,
    isClerkSignedIn,
    isSessionExpired,
    reloadProfileData,
  ]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const state = await NetInfo.fetch();
      if (!state.isConnected) {
        showOfflineAlert(
          "You're Offline",
          'Connect to the internet to refresh your profile from the server.',
        );
        return;
      }
      if (isSessionExpired) {
        dialog.alert(
          'Session Expired',
          'Please sign in again to refresh your profile from the server.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign In', onPress: startReauth },
          ],
        );
        return;
      }
      const ok = await fetchAndHydrateFullRecord();
      if (ok) reloadProfileData();
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchAndHydrateFullRecord, isSessionExpired, reloadProfileData, showOfflineAlert, startReauth]);

  const c = counts;

  return (
    <ScrollView
      style={[styles.root, { backgroundColor: colors.background }]}
      contentContainerStyle={[
        styles.scrollContent,
        {
          paddingHorizontal: layout.horizontalPadding,
          paddingTop: layout.pageTopPadding,
          paddingBottom: layout.pageBottomPadding,
        },
      ]}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={handleRefresh}
          tintColor={colors.primary}
          colors={[colors.primary]}
        />
      }
    >
      <View style={[styles.container, { maxWidth: SCREEN_MAX_WIDTH.content }]}>
        <ProfileCard />

        <SettingsSection title="About You">
          <SettingsRow
            title="Personal Info"
            subtitle="Demographics, name, date of birth"
            icon={{ android: 'person', ios: 'person.fill' }}
            iconColor={colors.primary}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'PersonalDemographicsScreen' })}
          />
          <SettingsRow
            title="Government & Insurance IDs"
            subtitle="PhilHealth, SSS, GSIS, HMO"
            icon={{ android: 'badge', ios: 'creditcard.fill' }}
            iconColor={colors.purple}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'GovernmentIdsScreen' })}
          />
          <SettingsRow
            title="Contact Info"
            subtitle="Mobile, email, messenger"
            icon={{ android: 'call', ios: 'phone.fill' }}
            iconColor={colors.success}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'ContactInfoScreen' })}
          />
          <SettingsRow
            title="Addresses"
            subtitle="Home, secondary"
            icon={{ android: 'location_on', ios: 'location.fill' }}
            iconColor={colors.warning}
            right={c ? { type: 'value', label: plural(c.addresses, 'address') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'AddressesScreen' })}
          />
        </SettingsSection>

        <SettingsSection title="Emergency">
          <SettingsRow
            title="Emergency Contacts"
            icon={{ android: 'emergency', ios: 'person.crop.circle.badge.exclamationmark.fill' }}
            iconColor={colors.emergency}
            right={c ? { type: 'value', label: plural(c.emergency, 'contact') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'EmergencyContactsScreen' })}
          />
        </SettingsSection>

        <SettingsSection title="Healthcare">
          <SettingsRow
            title="Healthcare Providers"
            subtitle="Doctors, specialists"
            icon={{ android: 'local_hospital', ios: 'stethoscope' }}
            iconColor={colors.info}
            right={c ? { type: 'value', label: plural(c.providers, 'provider') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'HealthcareProvidersScreen' })}
          />
        </SettingsSection>

        <SettingsSection title="Medical History">
          <SettingsRow
            title="Allergies"
            icon={{ android: 'warning', ios: 'exclamationmark.triangle.fill' }}
            iconColor={colors.urgent}
            right={c ? { type: 'value', label: plural(c.allergies, 'allergy') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'AllergiesScreen' })}
          />
          <SettingsRow
            title="Medications"
            icon={{ android: 'medication', ios: 'pills.fill' }}
            iconColor={colors.success}
            right={c ? { type: 'value', label: plural(c.medications, 'medication') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'MedicationsScreen' })}
          />
          <SettingsRow
            title="Surgical History"
            icon={{ android: 'content_cut', ios: 'scissors' }}
            iconColor={colors.purple}
            right={c ? { type: 'value', label: plural(c.surgeries, 'procedure') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'SurgicalHistoryScreen' })}
          />
          <SettingsRow
            title="Past Illnesses"
            icon={{ android: 'sick', ios: 'thermometer.medium' }}
            iconColor={colors.textSecondary}
            right={c ? { type: 'value', label: plural(c.illnesses, 'illness') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'PastIllnessesScreen' })}
          />
          <SettingsRow
            title="Chronic Conditions"
            icon={{ android: 'monitor_heart', ios: 'heart.text.clipboard.fill' }}
            iconColor={colors.emergency}
            right={c ? { type: 'value', label: plural(c.chronic, 'condition') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'ChronicConditionsScreen' })}
          />
          <SettingsRow
            title="Disabilities"
            icon={{ android: 'accessibility', ios: 'figure.roll' }}
            iconColor={colors.purple}
            right={c ? { type: 'value', label: plural(c.disabilities, 'entry') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'DisabilitiesScreen' })}
          />
          <SettingsRow
            title="Self-Reported Immunizations"
            icon={{ android: 'vaccines', ios: 'syringe.fill' }}
            iconColor={colors.primary}
            right={c ? { type: 'value', label: plural(c.immunizations, 'vaccine') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'ImmunizationsSelfScreen' })}
          />
        </SettingsSection>

        <SettingsSection title="Lifestyle">
          <SettingsRow
            title="Social History"
            subtitle="Tobacco, alcohol, exercise, diet"
            icon={{ android: 'self_improvement', ios: 'leaf.fill' }}
            iconColor={colors.success}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'SocialHistoryScreen' })}
          />
          <SettingsRow
            title="Occupation"
            icon={{ android: 'work', ios: 'briefcase.fill' }}
            iconColor={colors.warning}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'OccupationScreen' })}
          />
          <SettingsRow
            title="Travel History"
            icon={{ android: 'flight', ios: 'airplane' }}
            iconColor={colors.info}
            right={c ? { type: 'value', label: plural(c.travel, 'trip') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'TravelHistoryScreen' })}
          />
        </SettingsSection>

        <SettingsSection title="Family History">
          <SettingsRow
            title="Family Health History"
            icon={{ android: 'family_restroom', ios: 'person.2.fill' }}
            iconColor={colors.purple}
            right={c ? { type: 'value', label: plural(c.family, 'entry') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'FamilyHistoryScreen' })}
          />
        </SettingsSection>

        <ReproductiveHealthSection
          sex={patientSex.sex}
          hasLoadedSex={patientSex.loaded}
          pregnancyCount={c ? c.pregnancies : null}
          onPressObstetricProfile={() => navigation.navigate('Main', { screen: 'ObstetricProfileScreen' })}
          onPressMaleReproductive={() => navigation.navigate('Main', { screen: 'MaleReproductiveScreen' })}
        />

        <SettingsSection title="Specialized Care">
          <SettingsRow
            title="Dental & Vision"
            icon={{ android: 'visibility', ios: 'eye.fill' }}
            iconColor={colors.success}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'DentalVisionScreen' })}
          />
          <SettingsRow
            title="Mental Health"
            icon={{ android: 'psychology', ios: 'brain.head.profile' }}
            iconColor={colors.purple}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'MentalHealthScreen' })}
          />
        </SettingsSection>

        <SettingsSection title="Clinical Records & Trends">
          <SettingsRow
            title="Vital Signs & Trends"
            subtitle="BP, heart rate, glucose, sleep & checkups"
            icon={{ android: 'monitor_heart', ios: 'heart.text.clipboard.fill' }}
            iconColor={colors.primary}
            right={c ? { type: 'value', label: plural(c.vitalSigns, 'reading') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'VitalSignsScreen' })}
          />
          <SettingsRow
            title="Lab Results & Trends"
            subtitle="Verified diagnostic reports & biomarker trends"
            icon={{ android: 'science', ios: 'flask.fill' }}
            iconColor={colors.success}
            right={c ? { type: 'value', label: plural(c.labResults, 'result') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'LabResultsScreen' })}
          />
          <SettingsRow
            title="Physical Examinations"
            subtitle="Decoded clinic checkup summaries"
            icon={{ android: 'stethoscope', ios: 'stethoscope' }}
            iconColor={colors.info}
            right={c ? { type: 'value', label: plural(c.physicalExams, 'exam') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'PhysicalExamScreen' })}
          />
          <SettingsRow
            title="Clinical Assessments"
            subtitle="Screenings, mental health & preventive checks"
            icon={{ android: 'assignment_turned_in', ios: 'checklist.checked' }}
            iconColor={colors.purple}
            right={c ? { type: 'value', label: plural(c.clinicalAssessments, 'assessment') } : { type: 'loading' }}
            onPress={() => navigation.navigate('Main', { screen: 'ClinicalAssessmentsScreen' })}
          />
          <SettingsRow
            title="NCD Risk Profile"
            subtitle="Cardiometabolic & PhilPEN risk questionnaire"
            icon={{ android: 'assignment', ios: 'list.clipboard.fill' }}
            iconColor={colors.warning}
            right={
              c
                ? { type: 'value', label: c.ncdQuestionnaire > 0 ? 'Completed' : 'Not started' }
                : { type: 'loading' }
            }
            onPress={() => navigation.navigate('Main', { screen: 'NcdQuestionnaireScreen' })}
          />
        </SettingsSection>

        {/* App & Account */}
        <SettingsSection title="App & Account">
          <SettingsRow
            title="Settings"
            subtitle="Security, privacy, notifications, appearance & sign out"
            icon={{ android: 'settings', ios: 'gear' }}
            iconColor={colors.primary}
            right={{ type: 'chevron' }}
            onPress={() => navigation.navigate('Main', { screen: 'SettingsScreen' })}
          />
        </SettingsSection>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
  },
  scrollContent: {
    flexGrow: 1,
  },
  container: {
    width: '100%',
    alignSelf: 'center',
  },
});
