import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { useNavigation, type StaticScreenProps } from '@react-navigation/native';
import { ResponsiveLayout } from '@layout';
import { theme } from '@constants/theme';
import { motionDurations, motionEasings, prefersReducedMotion } from '../../constants/motion';
import { Alert, notify } from '@utils/feedback';
import { getDeviceItem, setDeviceItem } from '../../utils/deviceStorage';
import { usePersistedScrollPosition } from '../../hooks/usePersistedScrollPosition';
import { useFacilityLicense } from '../../components/FacilityActivationGate';
import { useClinic } from '../../context/ClinicContext';
import { useStaff } from '../../context/StaffContext';
import { usePermission, useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../constants/permissions';
import {
  clinicService,
  isVerificationConflictError,
  ClinicSettingsRecord,
  ClinicPublishingReadiness,
  StaffMember,
  ClinicCustomFieldDefinition,
  ClinicServiceItem,
  ClinicRole,
  type PlatformVerificationStatus,
} from '../../services/clinicService';

import SettingsTabBar from '../../components/settings/SettingsTabBar';
import SettingsVerticalRail from '../../components/settings/SettingsVerticalRail';
import SettingsSectionCanvas from '../../components/settings/SettingsSectionCanvas';
import { useFacilityVerification } from '../../components/settings/hooks/useFacilityVerification';
import {
  scrollAndHighlightSettingAnchor,
  type SettingSearchEntry,
} from '../../components/settings/settingsSearchIndex';
import {
  SETTINGS_SECTION_CATALOG,
  SETTINGS_NAV_MODE_STORAGE_KEY,
  SETTINGS_VERTICAL_RAIL_MIN_WIDTH,
  type SettingsTabItem,
  type SettingsTabKey,
  type SettingsNavMode,
  type SettingsRouteParams,
  buildSyncedSettingsRouteParams,
  filterSettingsTabs,
  readInitialSettingsTabFromSearch,
  resolveEffectiveSettingsNavMode,
  resolveSettingsRouteIntent,
} from '../../components/settings/types';

export {
  type SettingsRouteParams,
  SETTINGS_NAV_MODE_STORAGE_KEY,
  SETTINGS_VERTICAL_RAIL_MIN_WIDTH,
  buildSyncedSettingsRouteParams,
  resolveEffectiveSettingsNavMode,
  resolveSettingsRouteIntent,
};

export function readInitialSettingsTabFromUrl(search?: string | null): SettingsTabKey | null {
  const rawSearch =
    search !== undefined
      ? search
      : Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.location?.search
      : null;
  return readInitialSettingsTabFromSearch(rawSearch);
}

export type SettingsScreenProps = StaticScreenProps<SettingsRouteParams | undefined>;

const sanitizeLegacyDefault = (val?: string | null): string => {
  if (!val) return '';
  const trimmed = val.trim();
  if (trimmed === 'Mon-Sat 8:00 AM - 5:00 PM') return '';
  return trimmed;
};

const STRICT_INT_REGEX = /^\d+$/;
const STRICT_NON_NEGATIVE_DECIMAL_REGEX = /^\d+(\.\d{1,2})?$/;

const SETTINGS_NAV_MOTION_STYLE_ID = 'clinicez-settings-nav-motion-v1';

function ensureSettingsNavMotionStyles(): void {
  if (
    Platform.OS !== 'web' ||
    typeof document === 'undefined' ||
    typeof document.getElementById !== 'function' ||
    typeof document.createElement !== 'function'
  ) {
    return;
  }
  if (document.getElementById(SETTINGS_NAV_MOTION_STYLE_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = SETTINGS_NAV_MOTION_STYLE_ID;
  styleEl.textContent = `
@keyframes clinicezSettingsRailEnter {
  from { opacity: 0; transform: translate3d(-14px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes clinicezSettingsBarEnter {
  from { opacity: 0; transform: translate3d(0, -10px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes clinicezSettingsCanvasToVertical {
  from { opacity: 0.78; transform: translate3d(-10px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes clinicezSettingsCanvasToHorizontal {
  from { opacity: 0.78; transform: translate3d(0, -8px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
[data-settings-nav-enter="vertical"] {
  animation: clinicezSettingsRailEnter ${motionDurations.drawer}ms ${motionEasings.out} both;
  will-change: transform, opacity;
}
[data-settings-nav-enter="horizontal"] {
  animation: clinicezSettingsBarEnter ${motionDurations.drawer}ms ${motionEasings.out} both;
  will-change: transform, opacity;
}
[data-settings-canvas-shift="vertical"] {
  animation: clinicezSettingsCanvasToVertical ${motionDurations.drawer}ms ${motionEasings.out} both;
  will-change: transform, opacity;
}
[data-settings-canvas-shift="horizontal"] {
  animation: clinicezSettingsCanvasToHorizontal ${motionDurations.drawer}ms ${motionEasings.out} both;
  will-change: transform, opacity;
}
@media (prefers-reduced-motion: reduce) {
  [data-settings-nav-enter], [data-settings-canvas-shift] {
    animation: none !important;
  }
}
`;
  (document.head || document.getElementsByTagName('head')[0])?.appendChild(styleEl);
}

export default function SettingsScreen({ route }: Partial<SettingsScreenProps> = {}) {
  const navigation = useNavigation<any>();
  const { width: viewportWidth } = useWindowDimensions();

  const incomingTab = route?.params?.tab;
  const incomingOpenAddStaff = route?.params?.openAddStaff;

  const initialIntent = useMemo(() => {
    const routeIntent = resolveSettingsRouteIntent({
      tab: incomingTab,
      openAddStaff: incomingOpenAddStaff,
    });
    if (routeIntent.targetTab || routeIntent.shouldOpenAddStaff) {
      return routeIntent;
    }
    const urlTab = readInitialSettingsTabFromUrl();
    return {
      targetTab: urlTab,
      shouldOpenAddStaff: false,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { license, openActivationModal, refreshLicense } = useFacilityLicense();
  const { refresh: refreshClinic, updateSettings: updateClinicSettings } = useClinic();
  const { reload: reloadStaffContext } = useStaff();
  const { user } = useAuth();
  const canManageSettings = usePermission(PERMISSIONS.settingsManage);
  const canManageStaff = usePermission(PERMISSIONS.staffManage);
  const canManageRoles = usePermission(PERMISSIONS.rolesManage);
  const isAdmin = canManageSettings || canManageStaff || user?.role === 'Admin';

  const [activeTab, setActiveTab] = useState<SettingsTabKey>(
    () => initialIntent.targetTab ?? 'general'
  );
  const [filterQuery, setFilterQuery] = useState('');
  const [loading, setLoading] = useState(true);

  const activeTabRef = useRef<SettingsTabKey>(activeTab);
  activeTabRef.current = activeTab;

  const {
    scrollViewRef,
    onScroll: handleCanvasScroll,
    onContentSizeChange: handleCanvasContentSizeChange,
    resetScrollPosition,
  } = usePersistedScrollPosition({
    storageKey: `clinicez.scroll.settings.${activeTab}`,
    ready: !loading,
  });

  const lastIncomingTabRef = useRef<string | undefined>(initialIntent.targetTab ?? incomingTab);
  const prevIncomingTabRef = useRef<string | undefined>(incomingTab);
  const pendingSyncedTabsRef = useRef<SettingsTabKey[]>([]);
  const isInitialRouteSyncRef = useRef(true);

  const [preferredNavMode, setPreferredNavMode] = useState<SettingsNavMode>(() => {
    const stored = getDeviceItem(SETTINGS_NAV_MODE_STORAGE_KEY);
    return stored === 'horizontal' || stored === 'vertical' ? stored : 'vertical';
  });

  const canUseVerticalRail = viewportWidth >= SETTINGS_VERTICAL_RAIL_MIN_WIDTH;
  const effectiveNavMode = resolveEffectiveSettingsNavMode(preferredNavMode, viewportWidth);
  const [navModeTransitionCount, setNavModeTransitionCount] = useState(0);
  const prevEffectiveNavModeRef = useRef<SettingsNavMode>(effectiveNavMode);

  useEffect(() => {
    ensureSettingsNavMotionStyles();
  }, []);

  useEffect(() => {
    if (prevEffectiveNavModeRef.current !== effectiveNavMode) {
      prevEffectiveNavModeRef.current = effectiveNavMode;
      if (!prefersReducedMotion()) {
        setNavModeTransitionCount((c) => c + 1);
      }
    }
  }, [effectiveNavMode]);

  const handleChangeNavMode = useCallback((nextMode: SettingsNavMode) => {
    setPreferredNavMode(nextMode);
    setDeviceItem(SETTINGS_NAV_MODE_STORAGE_KEY, nextMode);
  }, []);

  const syncTabToNavigation = useCallback(
    (nextTab: SettingsTabKey) => {
      navigation?.setParams?.(buildSyncedSettingsRouteParams(nextTab));
      if (
        Platform.OS === 'web' &&
        typeof window !== 'undefined' &&
        window.history &&
        typeof window.history.replaceState === 'function'
      ) {
        try {
          const url = new URL(window.location.href);
          if (url.pathname.toLowerCase().includes('settings')) {
            url.searchParams.set('tab', nextTab);
            url.searchParams.delete('openAddStaff');
            window.history.replaceState(window.history.state, '', url.toString());
          }
        } catch {
          // Ignore malformed environment URLs in non-browser test runners
        }
      }
    },
    [navigation]
  );

  const handleSelectTab = useCallback(
    (nextTab: SettingsTabKey) => {
      lastIncomingTabRef.current = nextTab;
      pendingSyncedTabsRef.current = [...pendingSyncedTabsRef.current.slice(-4), nextTab];
      if (activeTabRef.current !== nextTab) {
        resetScrollPosition(`clinicez.scroll.settings.${nextTab}`);
      }
      setActiveTab(nextTab);
      syncTabToNavigation(nextTab);
    },
    [resetScrollPosition, syncTabToNavigation]
  );

  // Core data states
  const [settings, setSettings] = useState<ClinicSettingsRecord | null>(null);
  const [readiness, setReadiness] = useState<ClinicPublishingReadiness | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [roles, setRoles] = useState<ClinicRole[]>([]);
  const [customFields, setCustomFields] = useState<ClinicCustomFieldDefinition[]>([]);
  const [services, setServices] = useState<ClinicServiceItem[]>([]);

  // Loading & error states
  const [refreshing, setRefreshing] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsLoadError, setSettingsLoadError] = useState<string | null>(null);
  const [staffLoadError, setStaffLoadError] = useState<string | null>(null);
  const [fieldsLoadError, setFieldsLoadError] = useState<string | null>(null);
  const [servicesLoadError, setServicesLoadError] = useState<string | null>(null);

  // Form states for general clinic profile
  const [clinicName, setClinicName] = useState('');
  const [accreditationNumber, setAccreditationNumber] = useState('');
  const [operatingHours, setOperatingHours] = useState('');
  const [slotDuration, setSlotDuration] = useState('');
  const [consultationFee, setConsultationFee] = useState('');
  const [maxActiveBookings, setMaxActiveBookings] = useState('2');
  const [maxAdvanceBookingDays, setMaxAdvanceBookingDays] = useState('30');
  const [letterheadHeader, setLetterheadHeader] = useState('');
  const [letterheadAddress, setLetterheadAddress] = useState('');
  const [letterheadContact, setLetterheadContact] = useState('');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [preferredChartLayout, setPreferredChartLayout] = useState<'modal' | 'split' | 'drawer' | undefined>(undefined);
  const [specialtyMode, setSpecialtyMode] = useState<'Medical' | 'Dental' | 'Multi-Specialty' | undefined>(undefined);
  const [enableDentalModule, setEnableDentalModule] = useState<boolean | undefined>(undefined);
  const [cashierMode, setCashierMode] = useState<'ClinicDesk' | 'CashierCounter' | undefined>(undefined);

  // Modals for sub-components
  const [showAddStaffModal, setShowAddStaffModal] = useState<boolean>(() => initialIntent.shouldOpenAddStaff);
  const [showAddServiceModal, setShowAddServiceModal] = useState(false);

  const hydrateGeneralFields = useCallback((settingsData: ClinicSettingsRecord) => {
    setClinicName(settingsData.clinicName ?? '');
    setAccreditationNumber(settingsData.accreditationNumber ?? '');
    setOperatingHours(sanitizeLegacyDefault(settingsData.operatingHours));
    setSlotDuration(
      settingsData.defaultSlotDurationMinutes != null ? String(settingsData.defaultSlotDurationMinutes) : ''
    );
    setConsultationFee(
      settingsData.defaultConsultationFee != null ? String(settingsData.defaultConsultationFee) : ''
    );
    setMaxActiveBookings(
      settingsData.maxActiveBookingsPerPatient != null ? String(settingsData.maxActiveBookingsPerPatient) : '2'
    );
    setMaxAdvanceBookingDays(
      settingsData.maxAdvanceBookingDays != null ? String(settingsData.maxAdvanceBookingDays) : '30'
    );
    setLetterheadHeader(settingsData.letterheadHeader ?? '');
    setLetterheadAddress(settingsData.letterheadAddress ?? '');
    setLetterheadContact(settingsData.letterheadContact ?? '');
    setLatitude(settingsData.latitude ?? null);
    setLongitude(settingsData.longitude ?? null);
  }, []);

  // Sync incoming route params WITHOUT clearing `tab` (fixes GitHub Issue #163)
  useEffect(() => {
    const intent = resolveSettingsRouteIntent({
      tab: incomingTab,
      openAddStaff: incomingOpenAddStaff,
    });

    if (isInitialRouteSyncRef.current) {
      isInitialRouteSyncRef.current = false;
      prevIncomingTabRef.current = incomingTab;
      if (intent.shouldOpenAddStaff) {
        const preservedTab = intent.targetTab ?? 'staff';
        lastIncomingTabRef.current = preservedTab;
        setActiveTab(preservedTab);
        setShowAddStaffModal(true);
        syncTabToNavigation(preservedTab);
      } else if (initialIntent.targetTab) {
        lastIncomingTabRef.current = initialIntent.targetTab;
        syncTabToNavigation(initialIntent.targetTab);
      }
      return;
    }

    const didIncomingTabChange = incomingTab !== prevIncomingTabRef.current;
    prevIncomingTabRef.current = incomingTab;

    if (intent.shouldOpenAddStaff) {
      const preservedTab = intent.targetTab ?? 'staff';
      lastIncomingTabRef.current = preservedTab;
      pendingSyncedTabsRef.current = [];
      setActiveTab(preservedTab);
      setShowAddStaffModal(true);
      syncTabToNavigation(preservedTab);
      return;
    }

    if (didIncomingTabChange && intent.targetTab) {
      const pendingIdx = pendingSyncedTabsRef.current.indexOf(intent.targetTab);
      if (pendingIdx !== -1) {
        pendingSyncedTabsRef.current = pendingSyncedTabsRef.current.slice(pendingIdx + 1);
        return;
      }

      if (intent.targetTab !== lastIncomingTabRef.current) {
        pendingSyncedTabsRef.current = [];
        lastIncomingTabRef.current = intent.targetTab;
        setActiveTab(intent.targetTab);
        syncTabToNavigation(intent.targetTab);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingTab, incomingOpenAddStaff]);

  const refreshReadiness = useCallback(async () => {
    const [readinessData] = await clinicService.getPublishingReadiness();
    if (readinessData) {
      setReadiness(readinessData);
    }
  }, []);

  const loadAll = useCallback(async () => {
    const [
      [settingsData, settingsErr],
      [readinessData],
      [staffData, staffErr],
      [customFieldsData, fieldsErr],
      [servicesData, servicesErr],
      [rolesData, rolesErr],
    ] = await Promise.all([
      clinicService.getSettings(),
      clinicService.getPublishingReadiness(),
      clinicService.getStaff(),
      clinicService.getCustomFields('ClinicPatient'),
      clinicService.getServices(),
      clinicService.getRoles(),
    ]);

    if (readinessData) {
      setReadiness(readinessData);
    }
    setSettingsLoadError(settingsErr ? settingsErr.message || 'Unable to load clinic settings.' : null);
    if (settingsData) {
      setSettings(settingsData);
      hydrateGeneralFields(settingsData);
      if (settingsData.preferredChartLayout) {
        setPreferredChartLayout(settingsData.preferredChartLayout as 'modal' | 'split' | 'drawer');
      }
      if (settingsData.specialtyMode) {
        const mode = settingsData.specialtyMode === 'MultiSpecialty' ? 'Multi-Specialty' : settingsData.specialtyMode;
        setSpecialtyMode(mode as 'Medical' | 'Dental' | 'Multi-Specialty');
      }
      if (settingsData.enableDentalModule !== undefined) {
        setEnableDentalModule(settingsData.enableDentalModule);
      }
      if (settingsData.cashierMode) {
        setCashierMode(settingsData.cashierMode as 'ClinicDesk' | 'CashierCounter');
      }
    }

    setStaffLoadError(staffErr ? staffErr.message || 'Unable to load staff.' : null);
    if (!staffErr) setStaff(staffData ?? []);

    setFieldsLoadError(fieldsErr ? fieldsErr.message || 'Unable to load custom fields.' : null);
    if (!fieldsErr) setCustomFields(customFieldsData ?? []);

    setServicesLoadError(servicesErr ? servicesErr.message || 'Unable to load the service catalog.' : null);
    if (!servicesErr) setServices(servicesData ?? []);

    if (!rolesErr) setRoles(rolesData ?? []);
  }, [hydrateGeneralFields]);

  useEffect(() => {
    setLoading(true);
    loadAll().finally(() => setLoading(false));
  }, [loadAll]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadAll();
    setRefreshing(false);
  }, [loadAll]);

  const handleSettingsUpdated = useCallback(
    (updated: ClinicSettingsRecord) => {
      setSettings(updated);
      updateClinicSettings(updated);
      void refreshClinic();
    },
    [updateClinicSettings, refreshClinic]
  );

  // Derived facility verification & readiness state
  const effectiveDohLto = settings?.letterheadDohLto ?? readiness?.letterheadDohLto ?? '';
  const effectiveDohLtoExpiryDate = settings
    ? (settings.dohLtoExpiryDate ?? null)
    : (readiness?.dohLtoExpiryDate ?? null);
  const effectiveLtoProofKey = settings?.ltoEvidenceObjectKey ?? readiness?.ltoEvidenceObjectKey ?? null;
  const effectiveVerificationStatus: PlatformVerificationStatus =
    settings?.platformVerificationStatus ?? readiness?.platformVerificationStatus ?? 'Unverified';
  const effectiveRejectionReason =
    settings?.verificationRejectionReason ?? readiness?.verificationRejectionReason ?? null;
  const effectiveLastSubmittedAt =
    settings?.lastVerificationSubmittedAtUtc ?? readiness?.lastVerificationSubmittedAtUtc ?? null;
  const effectiveIsDirectoryPublished =
    settings?.isDirectoryPublished ?? readiness?.isDirectoryPublished ?? false;
  const effectiveIsOnlineBookingPaused =
    settings?.isOnlineBookingPaused ?? readiness?.isOnlineBookingPaused ?? false;
  const effectiveIsWorkspaceEligible =
    settings?.isWorkspaceEligible ?? readiness?.isWorkspaceEligible ?? false;

  const refreshVerificationState = useCallback(async () => {
    const [[settingsData], [readinessData], [staffData]] = await Promise.all([
      clinicService.getSettings(),
      clinicService.getPublishingReadiness(),
      clinicService.getStaff(),
    ]);
    if (settingsData) {
      setSettings(settingsData);
      hydrateGeneralFields(settingsData);
      updateClinicSettings(settingsData);
    }
    if (readinessData) setReadiness(readinessData);
    if (staffData) setStaff(staffData);
    await Promise.all([refreshClinic(), reloadStaffContext()]);
  }, [hydrateGeneralFields, updateClinicSettings, refreshClinic, reloadStaffContext]);

  const verification = useFacilityVerification({
    settings,
    setSettings,
    setReadiness,
    effectiveVerificationStatus,
    effectiveDohLtoExpiryDate,
    effectiveLtoProofKey,
    updateClinicSettings,
    refreshClinic,
    refreshReadiness,
    refreshVerificationState,
  });

  const handleSavePreferences = async () => {
    const trimmedName = clinicName.trim();
    const trimmedSlot = slotDuration.trim();
    const trimmedFee = consultationFee.trim();

    if (!trimmedName) {
      Alert.alert('Clinic name required', 'Enter your clinic name before saving.');
      return;
    }
    if (!STRICT_INT_REGEX.test(trimmedSlot)) {
      Alert.alert('Check appointment length', 'Enter a whole number between 5 and 240 minutes.');
      return;
    }
    const slotMinutes = Number(trimmedSlot);
    if (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 240) {
      Alert.alert('Check appointment length', 'Appointment length must be between 5 and 240 minutes.');
      return;
    }
    if (!STRICT_NON_NEGATIVE_DECIMAL_REGEX.test(trimmedFee)) {
      Alert.alert('Check consultation fee', 'Enter a valid non-negative amount (e.g. 500 or 500.00).');
      return;
    }
    const fee = Number(trimmedFee);
    if (!Number.isFinite(fee) || fee < 0 || fee > 500000) {
      Alert.alert('Check consultation fee', 'Consultation fee must be between ₱0 and ₱500,000.');
      return;
    }
    const trimmedMaxBookings = maxActiveBookings.trim() || '2';
    if (!STRICT_INT_REGEX.test(trimmedMaxBookings)) {
      Alert.alert('Check booking limit', 'Enter a whole number between 1 and 20 active bookings per patient.');
      return;
    }
    const maxBookings = Number(trimmedMaxBookings);
    if (!Number.isInteger(maxBookings) || maxBookings < 1 || maxBookings > 20) {
      Alert.alert('Check booking limit', 'Max active bookings per patient must be between 1 and 20.');
      return;
    }
    const trimmedAdvanceDays = maxAdvanceBookingDays.trim() || '30';
    if (!STRICT_INT_REGEX.test(trimmedAdvanceDays)) {
      Alert.alert('Check advance booking window', 'Enter a whole number between 1 and 365 days.');
      return;
    }
    const advanceDays = Number(trimmedAdvanceDays);
    if (!Number.isInteger(advanceDays) || advanceDays < 1 || advanceDays > 365) {
      Alert.alert('Check advance booking window', 'Advance booking window must be between 1 and 365 days.');
      return;
    }

    const isPendingFacility = effectiveVerificationStatus === 'PendingReview';

    setSavingSettings(true);
    const [saved, err] = await clinicService.updateSettings({
      clinicName: trimmedName,
      taxIdentificationNumber: settings?.taxIdentificationNumber,
      accreditationNumber: accreditationNumber.trim(),
      operatingHours: operatingHours.trim(),
      defaultSlotDurationMinutes: slotMinutes,
      maxActiveBookingsPerPatient: maxBookings,
      maxAdvanceBookingDays: advanceDays,
      queuePrefix: settings?.queuePrefix ?? '',
      invoicePrefix: settings?.invoicePrefix ?? '',
      defaultConsultationFee: fee,
      vatRate: settings?.vatRate,
      letterheadHeader: letterheadHeader.trim(),
      letterheadAddress: letterheadAddress.trim(),
      letterheadContact: letterheadContact.trim(),
      ...(typeof latitude === 'number' &&
      Number.isFinite(latitude) &&
      typeof longitude === 'number' &&
      Number.isFinite(longitude)
        ? { latitude, longitude }
        : settings?.latitude != null || settings?.longitude != null
          ? { clearCoordinates: true }
          : {}),
      preferredChartLayout: preferredChartLayout ?? settings?.preferredChartLayout,
      specialtyMode: specialtyMode ?? (settings?.specialtyMode as any),
      enableDentalModule:
        specialtyMode === 'Dental'
          ? true
          : enableDentalModule ?? settings?.enableDentalModule,
      cashierMode: cashierMode ?? settings?.cashierMode,
      ...(isPendingFacility ? { skipPendingVerificationSync: true } : {}),
    });

    if (err) {
      setSavingSettings(false);
      notify.error(err.message || 'Could not save settings.');
      return;
    }
    if (saved) {
      setSettings(saved);
      hydrateGeneralFields(saved);
      updateClinicSettings(saved);
    }

    if (isPendingFacility) {
      const [, syncErr] = await clinicService.updatePendingDirectoryVerification();
      setSavingSettings(false);
      if (syncErr) {
        if (isVerificationConflictError(syncErr)) {
          notify.error(
            syncErr.message ||
              'Verification submission is no longer pending review. Refreshing status.'
          );
          await refreshVerificationState();
          return;
        }
        notify.error(
          syncErr.message ||
            'Settings saved locally, but pending verification update failed.'
        );
        await refreshReadiness();
        await refreshClinic();
        return;
      }
      await refreshReadiness();
      notify.success('Settings saved and pending verification submission updated.');
      await refreshClinic();
      return;
    }

    setSavingSettings(false);
    notify.success('Settings saved.');
    await refreshClinic();
  };

  const maxStaffSeats = license?.limits?.maxStaff ?? null;
  const activeStaffCount = staff.filter((s) => s.isActive).length;

  const hasActiveLicense = Boolean(
    license &&
      license.status === 'Active' &&
      !license.isTampered &&
      (!license.expiresAtUtc || new Date(license.expiresAtUtc) > new Date()) &&
      (license.limits?.maxStaff ?? 0) > 0
  );
  const hasProfile = Boolean(clinicName?.trim() && (letterheadAddress?.trim() || letterheadContact?.trim()));
  const hasOperatingHours = Boolean(operatingHours && operatingHours.trim().length > 0);
  const hasDohLtoOrProof = Boolean(
    effectiveDohLto?.trim() || effectiveLtoProofKey?.trim() || readiness?.checks?.hasDohLtoOrProof
  );
  const hasDoctor = staff.some((s) => s.isActive && s.role === 'Doctor' && Boolean(s.prcLicenseNumber?.trim()));
  const hasFrontDesk = staff.some(
    (s) => s.isActive && (s.role === 'Receptionist' || s.role === 'Cashier' || s.role === 'Admin')
  );
  const hasServices = services.some((s) => s.isActive);
  const isFacilityReady =
    hasActiveLicense && hasProfile && hasOperatingHours && hasDohLtoOrProof && hasDoctor && hasFrontDesk && hasServices;

  const showSkeletons = loading && !refreshing;

  const tabs = useMemo<SettingsTabItem[]>(() => {
    const isPhilHealthConfigured = Boolean(settings?.isPhilHealthConfigured);
    const hasAccreditation = Boolean(accreditationNumber?.trim());
    const philHealthBadge = !hasAccreditation
      ? undefined
      : isPhilHealthConfigured
      ? 'Linked'
      : 'Pending';

    const list: SettingsTabItem[] = [];

    for (const group of SETTINGS_SECTION_CATALOG) {
      for (const section of group.sections) {
        if (section.key === 'readiness' && !isAdmin) continue;
        if (section.key === 'staff' && !(isAdmin || canManageStaff)) continue;
        if (section.key === 'rbac' && !(isAdmin || canManageRoles)) continue;
        if (section.key === 'license' && !isAdmin) continue;

        let icon = section.icon;
        let badge: string | number | undefined;

        if (!showSkeletons) {
          if (section.key === 'readiness') {
            icon = isFacilityReady ? 'clipboardCheck' : 'alertCircle';
            badge = isFacilityReady ? undefined : 'Setup Needed';
          } else if (section.key === 'services') {
            badge = services.length;
          } else if (section.key === 'fields') {
            badge = customFields.length > 0 ? customFields.length : undefined;
          } else if (section.key === 'philhealth') {
            badge = philHealthBadge;
          } else if (section.key === 'staff') {
            badge = maxStaffSeats != null ? `${activeStaffCount}/${maxStaffSeats}` : activeStaffCount;
          }
        }

        list.push({
          key: section.key,
          label: section.label,
          icon,
          badge,
          adminOnly: section.adminOnly,
          groupKey: section.groupKey,
          groupLabel: section.groupLabel,
          description: section.description,
          keywords: section.keywords,
        });
      }
    }

    return list;
  }, [
    showSkeletons,
    isAdmin,
    canManageStaff,
    canManageRoles,
    isFacilityReady,
    maxStaffSeats,
    activeStaffCount,
    services.length,
    customFields.length,
    accreditationNumber,
    settings?.isPhilHealthConfigured,
  ]);

  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((t) => t.key === activeTab)) {
      const fallback = tabs.find((t) => t.key === 'general')?.key ?? tabs[0].key;
      lastIncomingTabRef.current = fallback;
      setActiveTab(fallback);
      syncTabToNavigation(fallback);
    }
  }, [tabs, activeTab, syncTabToNavigation]);

  const handleFilterChange = useCallback(
    (nextQuery: string) => {
      setFilterQuery(nextQuery);
      const trimmed = nextQuery.trim();
      if (!trimmed) return;
      const matches = filterSettingsTabs(tabs, trimmed);
      if (matches.length > 0 && !matches.some((m) => m.key === activeTab)) {
        handleSelectTab(matches[0].key);
      }
    },
    [tabs, activeTab, handleSelectTab]
  );

  const handleClearFilter = useCallback(() => {
    setFilterQuery('');
  }, []);

  const handleJumpToSetting = useCallback(
    (entry: SettingSearchEntry) => {
      if (activeTabRef.current !== entry.tab) {
        handleSelectTab(entry.tab);
      }
      scrollAndHighlightSettingAnchor(entry.anchorTestID);
    },
    [handleSelectTab]
  );

  const handleRefreshServices = useCallback(async () => {
    const [fresh, err] = await clinicService.getServices();
    if (err) {
      setServicesLoadError(err.message || 'Unable to load the service catalog.');
      return;
    }
    setServicesLoadError(null);
    setServices(fresh ?? []);
  }, []);

  const handleRefreshStaff = useCallback(async () => {
    const [fresh] = await clinicService.getStaff();
    if (fresh) setStaff(fresh);
  }, []);

  const handleStaffAdded = useCallback(async () => {
    await refreshLicense();
    await reloadStaffContext();
    const [fresh] = await clinicService.getStaff();
    if (fresh) setStaff(fresh);
  }, [refreshLicense, reloadStaffContext]);

  const handleRefreshRoles = useCallback(async () => {
    const [fresh] = await clinicService.getRoles();
    if (fresh) setRoles(fresh);
  }, []);

  const handleRefreshFields = useCallback(async () => {
    const [fresh] = await clinicService.getCustomFields('ClinicPatient');
    if (fresh) setCustomFields(fresh);
  }, []);

  const handleRefreshSettings = useCallback(async () => {
    const [fresh] = await clinicService.getSettings();
    if (fresh) setSettings(fresh);
  }, []);

  const contentPaddingStyle =
    viewportWidth < 768
      ? styles.contentCompact
      : viewportWidth < 1024
        ? styles.contentTablet
        : styles.contentDesktop;

  const shouldAnimateNavSwitch = navModeTransitionCount > 0 && Platform.OS === 'web';

  return (
    <ResponsiveLayout headerTitle="Clinic Settings">
      <View style={effectiveNavMode === 'vertical' ? styles.verticalBody : styles.horizontalBody}>
        {effectiveNavMode === 'vertical' ? (
          <View
            key={`nav-vertical-${navModeTransitionCount}`}
            style={styles.navChromeVertical}
            {...(shouldAnimateNavSwitch ? ({ dataSet: { settingsNavEnter: 'vertical' } } as any) : null)}
          >
            <SettingsVerticalRail
              tabs={tabs}
              activeTab={activeTab}
              onSelectTab={handleSelectTab}
              onJumpToSetting={handleJumpToSetting}
              filterQuery={filterQuery}
              onChangeFilterQuery={handleFilterChange}
              navMode={effectiveNavMode}
              onChangeNavMode={handleChangeNavMode}
            />
          </View>
        ) : (
          <View
            key={`nav-horizontal-${navModeTransitionCount}`}
            style={styles.navChromeHorizontal}
            {...(shouldAnimateNavSwitch ? ({ dataSet: { settingsNavEnter: 'horizontal' } } as any) : null)}
          >
            <SettingsTabBar
              tabs={tabs}
              activeTab={activeTab}
              onSelectTab={handleSelectTab}
              onJumpToSetting={handleJumpToSetting}
              filterQuery={filterQuery}
              onChangeFilterQuery={handleFilterChange}
              navMode={effectiveNavMode}
              onChangeNavMode={handleChangeNavMode}
              canSwitchNavMode={canUseVerticalRail}
            />
          </View>
        )}
        <ScrollView
          ref={scrollViewRef}
          style={styles.container}
          contentContainerStyle={[styles.content, contentPaddingStyle]}
          onScroll={handleCanvasScroll}
          onContentSizeChange={handleCanvasContentSizeChange}
          scrollEventThrottle={100}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={[theme.colors.primary]}
            />
          }
        >
          <View
            key={`canvas-shift-${navModeTransitionCount}`}
            style={styles.canvasShiftWrap}
            {...(shouldAnimateNavSwitch
              ? ({ dataSet: { settingsCanvasShift: effectiveNavMode } } as any)
              : null)}
          >
            <SettingsSectionCanvas
            activeTab={activeTab}
            filterQuery={filterQuery}
            isAdmin={isAdmin}
            showSkeletons={showSkeletons}
            license={license}
            settings={settings}
            setSettings={setSettings}
            readiness={readiness}
            staff={staff}
            setStaff={setStaff}
            roles={roles}
            setRoles={setRoles}
            customFields={customFields}
            setCustomFields={setCustomFields}
            services={services}
            setServices={setServices}
            settingsLoadError={settingsLoadError}
            staffLoadError={staffLoadError}
            fieldsLoadError={fieldsLoadError}
            servicesLoadError={servicesLoadError}
            clinicName={clinicName}
            setClinicName={setClinicName}
            accreditationNumber={accreditationNumber}
            setAccreditationNumber={setAccreditationNumber}
            operatingHours={operatingHours}
            setOperatingHours={setOperatingHours}
            slotDuration={slotDuration}
            setSlotDuration={setSlotDuration}
            consultationFee={consultationFee}
            setConsultationFee={setConsultationFee}
            maxActiveBookings={maxActiveBookings}
            setMaxActiveBookings={setMaxActiveBookings}
            maxAdvanceBookingDays={maxAdvanceBookingDays}
            setMaxAdvanceBookingDays={setMaxAdvanceBookingDays}
            letterheadHeader={letterheadHeader}
            setLetterheadHeader={setLetterheadHeader}
            letterheadAddress={letterheadAddress}
            setLetterheadAddress={setLetterheadAddress}
            letterheadContact={letterheadContact}
            setLetterheadContact={setLetterheadContact}
            latitude={latitude}
            setLatitude={setLatitude}
            longitude={longitude}
            setLongitude={setLongitude}
            preferredChartLayout={preferredChartLayout}
            setPreferredChartLayout={setPreferredChartLayout}
            specialtyMode={specialtyMode}
            setSpecialtyMode={setSpecialtyMode}
            enableDentalModule={enableDentalModule}
            setEnableDentalModule={setEnableDentalModule}
            cashierMode={cashierMode}
            setCashierMode={setCashierMode}
            savingSettings={savingSettings}
            onSavePreferences={handleSavePreferences}
            onRefresh={onRefresh}
            onRetrySettings={loadAll}
            onRefreshServices={handleRefreshServices}
            onRefreshStaff={handleRefreshStaff}
            onStaffAdded={handleStaffAdded}
            onRefreshRoles={handleRefreshRoles}
            onRefreshFields={handleRefreshFields}
            onRefreshSettings={handleRefreshSettings}
            onSettingsUpdated={handleSettingsUpdated}
            onRefreshVerificationState={refreshVerificationState}
            onSelectTab={handleSelectTab}
            onJumpToSetting={handleJumpToSetting}
            onClearFilter={handleClearFilter}
            onNavigateBilling={() => navigation.navigate('Billing')}
            onNavigatePatients={() => navigation.navigate('Patients')}
            onOpenActivationModal={openActivationModal}
            onRefreshLicense={refreshLicense}
            activeStaffCount={activeStaffCount}
            maxStaffSeats={maxStaffSeats}
            showAddStaffModal={showAddStaffModal}
            setShowAddStaffModal={setShowAddStaffModal}
            showAddServiceModal={showAddServiceModal}
            setShowAddServiceModal={setShowAddServiceModal}
            effectiveDohLto={effectiveDohLto}
            effectiveDohLtoExpiryDate={effectiveDohLtoExpiryDate}
            effectiveLtoProofKey={effectiveLtoProofKey}
            effectiveVerificationStatus={effectiveVerificationStatus}
            effectiveRejectionReason={effectiveRejectionReason}
            effectiveLastSubmittedAt={effectiveLastSubmittedAt}
            effectiveIsDirectoryPublished={effectiveIsDirectoryPublished}
            effectiveIsOnlineBookingPaused={effectiveIsOnlineBookingPaused}
            effectiveIsWorkspaceEligible={effectiveIsWorkspaceEligible}
            verification={verification}
          />
          </View>
        </ScrollView>
      </View>
    </ResponsiveLayout>
  );
}

const styles = StyleSheet.create({
  verticalBody: {
    flex: 1,
    width: '100%',
    minWidth: 0,
    flexDirection: 'row',
    backgroundColor: theme.colors.background,
  },
  horizontalBody: {
    flex: 1,
    width: '100%',
    minWidth: 0,
    flexDirection: 'column',
    backgroundColor: theme.colors.background,
  },
  navChromeVertical: {
    flexShrink: 0,
    alignSelf: 'stretch',
    flexDirection: 'row',
  },
  navChromeHorizontal: {
    width: '100%',
    minWidth: 0,
    flexShrink: 0,
  },
  canvasShiftWrap: {
    width: '100%',
    minWidth: 0,
    alignSelf: 'stretch',
  },
  container: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.background,
    ...(Platform.OS === 'web' ? ({ scrollbarGutter: 'stable' } as any) : {}),
  },
  content: {
    width: '100%',
    minWidth: 0,
    alignSelf: 'stretch',
    gap: theme.spacing.lg,
  },
  contentDesktop: {
    padding: theme.spacing.xl,
  },
  contentTablet: {
    padding: theme.spacing.lg,
  },
  contentCompact: {
    padding: theme.spacing.md,
  },
});
