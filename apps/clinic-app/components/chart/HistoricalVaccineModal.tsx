import React, { useState, useEffect } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Pressable,
} from 'react-native';
import { theme } from '../../constants/theme';
import { useBreakpoint } from '../../utils/useBreakpoint';
import {
  ThemedText,
  Icon,
  Input,
  ValidatedDateInput,
  validateDateString,
  Modal,
  SkeletonList,
  ErrorState,
} from '../ui';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import Switch from '../ui/Switch';
import { notify } from '../../utils/feedback';
import {
  CUSTOM_VACCINE_CODE,
  useImmunizationCohorts,
  useCohortVaccines,
  useImmunizationAdministrationOptions,
  doesVaccineRouteRequireInjectionSite,
  inferPreferredVaccineRoute,
  resolveInitialVaccineCohort,
  resolveVaccineSelection,
  type BackendVaccineOption,
  type VaccineCohortKey,
} from './immunizationCatalog';
import type {
  ClinicPatient,
  PatientDemographics,
  RecordHistoricalImmunizationPayload,
} from '../../services/clinicService';

export interface HistoricalVaccineModalProps {
  visible: boolean;
  onClose: () => void;
  patient?: ClinicPatient | null;
  patientId?: string;
  demographics?: PatientDemographics | null;
  preferredCohort?: VaccineCohortKey;
  onRecordHistoricalVaccine: (payload: RecordHistoricalImmunizationPayload) => Promise<void>;
  onSuccess?: () => void;
}

export default function HistoricalVaccineModal({
  visible,
  onClose,
  patient,
  demographics,
  preferredCohort,
  onRecordHistoricalVaccine,
  onSuccess,
}: HistoricalVaccineModalProps) {
  const { isCompact } = useBreakpoint();
  const initialCohort = resolveInitialVaccineCohort(demographics, patient, preferredCohort);
  const [selectedCohort, setSelectedCohort] = useState<VaccineCohortKey>(initialCohort);

  const { cohorts } = useImmunizationCohorts(visible);
  const {
    vaccines: currentVaccineList,
    loading: vaccinesLoading,
    errorMessage: vaccinesError,
    reload: reloadVaccines,
  } = useCohortVaccines(selectedCohort, visible);
  const {
    routes: availableRoutes,
    injectionSites: availableSites,
    routeDescriptors,
  } = useImmunizationAdministrationOptions(visible);

  const [selectedVaccineCode, setSelectedVaccineCode] = useState<string>(
    () => currentVaccineList[0]?.code ?? ''
  );
  const [customVaccineName, setCustomVaccineName] = useState('');
  const [administeredDate, setAdministeredDate] = useState('');
  const [doseSequence, setDoseSequence] = useState('1');
  const [isSeriesCompleted, setIsSeriesCompleted] = useState(false);
  const [historicalFacilityName, setHistoricalFacilityName] = useState('');
  const [lotBatchNumber, setLotBatchNumber] = useState('');
  const [route, setRoute] = useState<string>(() => availableRoutes[0] ?? '');
  const [injectionSite, setInjectionSite] = useState<string>(() => availableSites[0] ?? '');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      const cohort = resolveInitialVaccineCohort(demographics, patient, preferredCohort);
      setSelectedCohort(cohort);
      setSelectedVaccineCode('');
      setCustomVaccineName('');
      setAdministeredDate(new Date().toISOString().split('T')[0]);
      setDoseSequence('1');
      setIsSeriesCompleted(false);
      setHistoricalFacilityName('');
      setLotBatchNumber('');
      setRoute(availableRoutes[0] ?? '');
      setInjectionSite(availableSites[0] ?? '');
      setRemarks('');
      setValidationError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, demographics, patient, preferredCohort]);

  useEffect(() => {
    if (selectedVaccineCode === CUSTOM_VACCINE_CODE) return;
    if (currentVaccineList.length > 0) {
      const exists = currentVaccineList.some((v) => v.code === selectedVaccineCode);
      if (!exists) {
        const firstVac = currentVaccineList[0];
        setSelectedVaccineCode(firstVac.code);
        const preferred = inferPreferredVaccineRoute(
          firstVac.code,
          firstVac.name,
          availableRoutes,
          routeDescriptors
        );
        if (preferred) {
          setRoute(preferred);
          if (!doesVaccineRouteRequireInjectionSite(preferred, routeDescriptors)) {
            setInjectionSite('');
          } else if (!injectionSite && availableSites.length > 0) {
            setInjectionSite(availableSites[0]);
          }
        }
      }
    }
  }, [currentVaccineList, selectedVaccineCode, availableRoutes, availableSites, routeDescriptors, injectionSite]);

  useEffect(() => {
    if (!route && availableRoutes.length > 0) {
      setRoute(availableRoutes[0]);
    }
  }, [availableRoutes, route]);

  useEffect(() => {
    const activeRoute = route || availableRoutes[0] || '';
    const needsSite = doesVaccineRouteRequireInjectionSite(activeRoute, routeDescriptors);
    if (!needsSite) {
      if (injectionSite) setInjectionSite('');
      return;
    }
    if (!injectionSite && availableSites.length > 0) {
      setInjectionSite(availableSites[0]);
    }
  }, [availableSites, availableRoutes, routeDescriptors, route, injectionSite]);

  const handleCohortChange = (cohort: VaccineCohortKey) => {
    setSelectedCohort(cohort);
    setSelectedVaccineCode('');
    setValidationError(null);
  };

  const handleSelectVaccine = (vac: BackendVaccineOption) => {
    setSelectedVaccineCode(vac.code);
    const preferred = inferPreferredVaccineRoute(
      vac.code,
      vac.name,
      availableRoutes,
      routeDescriptors
    );
    if (preferred) {
      setRoute(preferred);
      if (!doesVaccineRouteRequireInjectionSite(preferred, routeDescriptors)) {
        setInjectionSite('');
      } else if (!injectionSite && availableSites.length > 0) {
        setInjectionSite(availableSites[0]);
      }
    }
  };

  const handleSelectRoute = (nextRoute: string) => {
    setRoute(nextRoute);
    if (!doesVaccineRouteRequireInjectionSite(nextRoute, routeDescriptors)) {
      setInjectionSite('');
    } else if (!injectionSite && availableSites.length > 0) {
      setInjectionSite(availableSites[0]);
    }
  };

  const isCustomVaccine = selectedVaccineCode === CUSTOM_VACCINE_CODE;
  const effectiveSelectedVaccineCode = isCustomVaccine
    ? CUSTOM_VACCINE_CODE
    : currentVaccineList.some((v) => v.code === selectedVaccineCode)
      ? selectedVaccineCode
      : (currentVaccineList[0]?.code ?? '');

  const effectiveRoute = route || availableRoutes[0] || '';
  const requiresInjectionSite = doesVaccineRouteRequireInjectionSite(effectiveRoute, routeDescriptors);
  const effectiveSite = requiresInjectionSite ? (injectionSite || availableSites[0] || '') : '';

  const handleToggleCustomMode = () => {
    if (isCustomVaccine) {
      setSelectedVaccineCode(currentVaccineList[0]?.code ?? '');
    } else {
      setSelectedVaccineCode(CUSTOM_VACCINE_CODE);
    }
    setValidationError(null);
  };

  const handleRecord = async () => {
    setValidationError(null);

    const resolvedSelection = resolveVaccineSelection({
      cohort: selectedCohort,
      vaccineCode: effectiveSelectedVaccineCode,
      customVaccineName,
      availableVaccines: currentVaccineList,
    });
    if (!resolvedSelection.valid) {
      setValidationError(resolvedSelection.error);
      notify.error(resolvedSelection.error);
      return;
    }

    const adminDateValidation = validateDateString(administeredDate, { boundaryMode: 'pastOrToday' });
    if (!adminDateValidation.isValid) {
      const err = adminDateValidation.errorMessage || 'Valid past or today administration date required (YYYY-MM-DD).';
      setValidationError(err);
      notify.error(err);
      return;
    }

    const seqNum = parseInt(doseSequence, 10);
    if (isNaN(seqNum) || seqNum < 1) {
      setValidationError('Dose sequence must be a positive integer (e.g. 1, 2, 3).');
      notify.error('Dose sequence must be a positive integer (e.g. 1, 2, 3).');
      return;
    }

    setSubmitting(true);
    try {
      const payload: RecordHistoricalImmunizationPayload = {
        philHealthLibrary: resolvedSelection.philHealthLibrary,
        philHealthCode: resolvedSelection.philHealthCode,
        vaccineName: resolvedSelection.vaccineName,
        administeredDate: adminDateValidation.formattedDate,
        doseSequence: seqNum,
        isSeriesCompleted,
        lotBatchNumber: lotBatchNumber.trim() || undefined,
        historicalFacilityName: historicalFacilityName.trim() || undefined,
        route: effectiveRoute.trim() || undefined,
        injectionSite: requiresInjectionSite ? (effectiveSite.trim() || undefined) : undefined,
        remarks: remarks.trim() || undefined,
      };

      await onRecordHistoricalVaccine(payload);
      onSuccess?.();
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'Failed to record historical immunization.';
      setValidationError(msg);
      notify.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title="Add Historical Vaccine"
      subtitle="Record vaccines received outside this facility"
      maxWidth={640}
      maxHeight="90%"
      footer={
        <View style={styles.modalFooter}>
          <Button
            title="Cancel"
            variant="ghost"
            onPress={onClose}
            disabled={submitting}
          />
          <Button
            title={submitting ? 'Recording Historical...' : 'Save Historical Vaccine'}
            variant="primary"
            icon="checkCircle"
            onPress={handleRecord}
            loading={submitting}
            disabled={submitting}
          />
        </View>
      }
    >
      {/* Validation Banner */}
      {validationError ? (
        <View style={styles.errorBanner}>
          <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
          <ThemedText variant="smallBold" color={theme.colors.emergencyText} style={styles.flex1}>
            {validationError}
          </ThemedText>
        </View>
      ) : null}

      {/* Vaccine Category Selector */}
      <View style={styles.fieldSection}>
        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
          1. Vaccine Category *
        </ThemedText>
        <View style={styles.chipRow}>
          {cohorts.map((c) => (
            <Chip
              key={c.key}
              label={c.modalLabel}
              selected={selectedCohort === c.key}
              tone="primary"
              size="sm"
              onPress={() => handleCohortChange(c.key)}
            />
          ))}
        </View>
      </View>

      {/* Vaccine Selection + Custom Unlisted Entry */}
      <View style={styles.fieldSection}>
        <View style={styles.sectionHeaderRow}>
          <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
            2. Select Vaccine ({vaccinesLoading && currentVaccineList.length === 0 ? 'Loading...' : `${currentVaccineList.length} available`}) *
          </ThemedText>
          <Button
            testID="toggle-custom-historical-vaccine-btn"
            size="xs"
            variant={isCustomVaccine ? 'primarySubtle' : 'outline'}
            icon={isCustomVaccine ? 'list' : 'plus'}
            title={isCustomVaccine ? 'Choose from Category List' : 'Custom / Unlisted Vaccine'}
            onPress={handleToggleCustomMode}
          />
        </View>

        {isCustomVaccine ? (
          <View style={styles.customVaccineBox}>
            <Input
              testID="custom-historical-vaccine-name-input"
              label="Vaccine Name (Not in Category List)"
              required
              placeholder="Enter vaccine name..."
              maxLength={150}
              value={customVaccineName}
              onChangeText={setCustomVaccineName}
            />
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Recorded under Adult / Other immunizations on the patient chart.
            </ThemedText>
          </View>
        ) : vaccinesLoading && currentVaccineList.length === 0 ? (
          <View style={styles.loadingBox}>
            <SkeletonList rows={3} rowHeight={theme.sizes.controlMd} />
          </View>
        ) : vaccinesError && currentVaccineList.length === 0 ? (
          <ErrorState
            compact
            title="Unable to load vaccines"
            message={vaccinesError}
            onRetry={reloadVaccines}
          />
        ) : currentVaccineList.length === 0 ? (
          <View style={styles.emptyVaccineBox}>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              No catalog vaccines returned for this category. Use Custom / Unlisted Vaccine to specify a vaccine name.
            </ThemedText>
            <Pressable
              onPress={() => setSelectedVaccineCode(CUSTOM_VACCINE_CODE)}
              style={styles.vaccineItemCustomRow}
            >
              <Icon name="plus" size={theme.sizes.iconSm} color={theme.colors.primary} />
              <ThemedText variant="captionBold" color={theme.colors.primary} style={styles.flex1}>
                Other / Unlisted Vaccine (Specify name)
              </ThemedText>
            </Pressable>
          </View>
        ) : (
          <View style={styles.vaccineListContainer}>
            <ScrollView
              style={styles.vaccineListScroll}
              contentContainerStyle={styles.vaccineListContent}
              nestedScrollEnabled={true}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={true}
            >
              {currentVaccineList.map((vac) => {
                const isSelected = effectiveSelectedVaccineCode === vac.code;
                return (
                  <Pressable
                    key={vac.code}
                    onPress={() => handleSelectVaccine(vac)}
                    style={[styles.vaccineItem, isSelected && styles.vaccineItem_active]}
                  >
                    {isSelected ? (
                      <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.primaryDark} />
                    ) : (
                      <View style={styles.checkSpacer} />
                    )}
                    <ThemedText
                      variant="smallBold"
                      color={isSelected ? theme.colors.primaryDark : theme.colors.text}
                      style={styles.flex1}
                    >
                      {vac.name}
                    </ThemedText>
                  </Pressable>
                );
              })}

              <Pressable
                onPress={() => setSelectedVaccineCode(CUSTOM_VACCINE_CODE)}
                style={styles.vaccineItemCustomRow}
              >
                <Icon name="plus" size={theme.sizes.iconSm} color={theme.colors.primary} />
                <ThemedText variant="smallBold" color={theme.colors.primary} style={styles.flex1}>
                  Other / Unlisted Vaccine (Specify name)
                </ThemedText>
              </Pressable>
            </ScrollView>
          </View>
        )}
      </View>

      {/* Administered Date & Dose Sequence Row */}
      <View style={[styles.twoColumnRow, isCompact && styles.twoColumnRowCompact]}>
        <View style={isCompact ? styles.fullCol : styles.halfCol}>
          <ValidatedDateInput
            label="Date Administered"
            required
            boundaryMode="pastOrToday"
            placeholder="YYYY-MM-DD"
            value={administeredDate}
            onChangeText={setAdministeredDate}
          />
        </View>

        <View style={isCompact ? styles.fullCol : styles.halfCol}>
          <Input
            label="Dose Sequence Number"
            required
            placeholder="1"
            keyboardType="numeric"
            value={doseSequence}
            onChangeText={setDoseSequence}
          />
        </View>
      </View>

      {/* Series Completed & Historical Facility */}
      <View style={[styles.twoColumnRow, isCompact && styles.twoColumnRowCompact]}>
        <View style={isCompact ? styles.fullCol : styles.halfCol}>
          <Input
            label="Outside Clinic / Facility Name"
            placeholder="e.g. City Health Center, Private Pedia"
            value={historicalFacilityName}
            onChangeText={setHistoricalFacilityName}
          />
        </View>

        <View style={[isCompact ? styles.fullCol : styles.halfCol, styles.switchContainer]}>
          <View style={styles.switchTextWrap}>
            <ThemedText variant="smallBold" color={theme.colors.text}>
              Series Completed?
            </ThemedText>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Mark full immunization series
            </ThemedText>
          </View>
          <Switch
            value={isSeriesCompleted}
            onValueChange={setIsSeriesCompleted}
            accessibilityLabel="Series completed"
          />
        </View>
      </View>

      {/* Optional Lot / Batch */}
      <View style={styles.fieldSection}>
        <Input
          label="Lot / Batch Number (If documented on card)"
          placeholder="e.g. LOT-HIST-2024"
          value={lotBatchNumber}
          onChangeText={setLotBatchNumber}
        />
      </View>

      {/* Route & Injection Site */}
      <View style={styles.fieldSection}>
        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
          Administration Route (Optional)
        </ThemedText>
        {availableRoutes.length > 0 ? (
          <View style={styles.chipRow}>
            {availableRoutes.map((r) => (
              <Chip
                key={r}
                label={r}
                selected={effectiveRoute === r}
                tone="primary"
                size="sm"
                onPress={() => handleSelectRoute(r)}
              />
            ))}
          </View>
        ) : (
          <Input
            placeholder="Optional administration route"
            value={route}
            onChangeText={handleSelectRoute}
          />
        )}
      </View>

      {requiresInjectionSite ? (
        <View style={styles.fieldSection}>
          <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
            Injection Site (Optional)
          </ThemedText>
          {availableSites.length > 0 ? (
            <View style={styles.chipRow}>
              {availableSites.map((s) => (
                <Chip
                  key={s}
                  label={s}
                  selected={effectiveSite === s}
                  tone="primary"
                  size="sm"
                  onPress={() => setInjectionSite(s)}
                />
              ))}
            </View>
          ) : (
            <Input
              placeholder="Optional anatomical injection site"
              value={injectionSite}
              onChangeText={setInjectionSite}
            />
          )}
        </View>
      ) : null}

      {/* Remarks */}
      <View style={styles.fieldSection}>
        <Input
          label="Clinical Remarks / Card Verification Notes"
          placeholder="Verified from physical child health immunization card / yellow booklet..."
          multiline
          numberOfLines={2}
          value={remarks}
          onChangeText={setRemarks}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.emergencyBg,
    borderColor: theme.colors.emergencyBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
  },
  fieldSection: {
    gap: theme.spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  fieldLabel: {
    marginBottom: theme.spacing.xs,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  customVaccineBox: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    gap: theme.spacing.xs,
  },
  loadingBox: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  emptyVaccineBox: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.sm,
  },
  vaccineListContainer: {
    maxHeight: 192,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    overflow: 'hidden',
  },
  vaccineListScroll: {
    maxHeight: 192,
  },
  vaccineListContent: {
    flexGrow: 0,
  },
  vaccineItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  vaccineItem_active: {
    backgroundColor: theme.colors.primarySubtle,
  },
  vaccineItemCustomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    backgroundColor: theme.colors.surface,
  },
  checkSpacer: {
    width: theme.sizes.iconSm,
  },
  twoColumnRow: {
    flexDirection: 'row',
    gap: theme.spacing.lg,
  },
  twoColumnRowCompact: {
    flexDirection: 'column',
    gap: theme.spacing.md,
  },
  halfCol: {
    flex: 1,
    minWidth: 0,
  },
  fullCol: {
    width: '100%',
    minWidth: 0,
  },
  textInput: {
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
    borderRadius: theme.radii.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    fontSize: theme.fontSizes.sm,
    color: theme.colors.text,
    backgroundColor: theme.colors.surface,
    minHeight: theme.sizes.controlMd,
  },
  textArea: {
    minHeight: 64,
    textAlignVertical: 'top',
  },
  switchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.sm,
  },
  switchTextWrap: {
    flex: 1,
    minWidth: 0,
    paddingRight: theme.spacing.sm,
  },
  modalFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
});
