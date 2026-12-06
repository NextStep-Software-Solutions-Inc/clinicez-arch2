import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { addDays, differenceInCalendarDays, format } from 'date-fns';
import { useAuth as useClerkAuth, useUser } from '@clerk/expo';
import { safeAwait } from '@shared/safe';
import { usePatientId } from '../../hooks/usePatientId';
import { useNetworkOnline } from '../../hooks/useNetworkOnline';
import { dialog } from '../../utils/dialog';
import {
  createBookingDraftOnline,
  getClinicDetail,
  joinClinic,
  saveBookingDraft,
  submitBookingDraftOnline,
  unlockClinicAccess,
} from '../../services/discovery/discoveryService';
import type { ConsentSelection, ShareableFieldKey } from '../../services/discovery/types';
import { fetchAvailableSlots } from '../../services/appointments/appointmentsService';
import {
  filterOpenFutureSlots,
  formatSlotSummary,
  getManilaTodayDate,
  isPastManilaSlot,
  resolveExplicitSelectedService,
  selectRecommendedSlot,
} from '../../services/appointments/slotUtils';
import { ApiError } from '../../services/api/apiClient';
import {
  applyDoctorAffiliation,
  isDirectoryBookingPaused,
  queryDirectorySearchCatalog,
  resolveDefaultAffiliation,
} from '../../services/search/directorySearchService';
import {
  getClinicBookingCapabilities,
  type ClinicBookingCapabilitiesDto,
  type DirectoryClinicDto,
  type DirectoryDoctorDto,
  type DirectoryServiceDto,
} from '../../services/api/homeApi';
import type { AvailableSlot } from '../../services/appointments/types';
import { loadBookingCatalogData } from './bookingCatalogLoader';
import {
  doctorHasTelehealthTag,
  formatDoctorDisplayName,
  formatPesoAmount,
  getClinicDoctors,
  resolveMembershipRestriction,
  sortBookingClinics,
  sortBookingDoctors,
  type BookingFlowStep,
  type BookingRouteParams,
  type BookingStep,
  type ConsultationMode,
} from './bookingUtils';

/** Shared booking state machine, catalog/slot loaders, and submission handler for Web and Native. */
export function useBookingFlow(routeParams: BookingRouteParams) {
  const navigation = useNavigation<any>();
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const hasLoadedCatalogRef = useRef(false);
  const { user } = useUser();
  const { isOnline } = useNetworkOnline();

  const initialClinicId = routeParams?.clinicId;
  const initialProviderId = routeParams?.providerId;
  const initialPractitionerId = routeParams?.practitionerId;
  const initialServiceId = routeParams?.serviceId;
  const initialReason = routeParams?.reason;

  const scrollY = useRef(new Animated.Value(0)).current;
  const scrollRef = useRef<any>(null);

  const [currentStep, setCurrentStep] = useState<BookingFlowStep>(
    initialProviderId || initialPractitionerId ? 3 : initialClinicId ? 2 : 1,
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [doctors, setDoctors] = useState<DirectoryDoctorDto[]>([]);
  const [clinics, setClinics] = useState<DirectoryClinicDto[]>([]);
  const [services, setServices] = useState<DirectoryServiceDto[]>([]);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string | undefined>(
    initialProviderId ?? initialPractitionerId,
  );
  const [selectedClinicId, setSelectedClinicId] = useState<string | undefined>(initialClinicId);
  const [clinicAssignsProvider, setClinicAssignsProvider] = useState<boolean>(false);
  const [selectedDate, setSelectedDate] = useState<Date>(() => getManilaTodayDate());
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(null);
  const [availableSlots, setAvailableSlots] = useState<AvailableSlot[]>([]);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);
  const [checkedSlotCountsByDate, setCheckedSlotCountsByDate] = useState<Map<string, number>>(
    () => new Map(),
  );
  const [slotRefreshTick, setSlotRefreshTick] = useState(0);
  const [consultationMode, setConsultationMode] = useState<ConsultationMode>('in_person');
  const [reasonForVisit, setReasonForVisit] = useState<string>(initialReason ?? '');
  const [chiefComplaint, setChiefComplaint] = useState<string>('');
  const [termsAccepted, setTermsAccepted] = useState<boolean>(false);
  const [hasEditedReason, setHasEditedReason] = useState(Boolean(initialReason));
  const [sendReminders, setSendReminders] = useState(true);
  const [bookingReference, setBookingReference] = useState('');
  const [capabilities, setCapabilities] = useState<ClinicBookingCapabilitiesDto | null>(null);
  const [isLoadingCapabilities, setIsLoadingCapabilities] = useState(false);
  const capabilitiesClinicIdRef = useRef<string | null>(null);
  capabilitiesClinicIdRef.current = capabilities?.clinicId ?? null;
  const [capabilitiesRefreshTick, setCapabilitiesRefreshTick] = useState(0);
  const [clinicPrivacyUrl, setClinicPrivacyUrl] = useState<string | null>(null);
  const [clinicTermsUrl, setClinicTermsUrl] = useState<string | null>(null);
  const [showJoinCodeModal, setShowJoinCodeModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showJoinConsentModal, setShowJoinConsentModal] = useState(false);
  const [isRequestingJoin, setIsRequestingJoin] = useState(false);
  const [joinConsent, setJoinConsent] = useState<ConsentSelection>({
    acceptedPrivacyPolicy: false,
    acceptedTermsAndConditions: false,
    acceptedDataSharing: false,
  });

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (!hasLoadedCatalogRef.current) setIsLoading(true);
        const loaded = await loadBookingCatalogData({
          getToken: () => getTokenRef.current(),
          patientId,
          clinicId: initialClinicId,
          providerId: initialProviderId,
          practitionerId: initialPractitionerId,
        });
        if (!active) return;

        hasLoadedCatalogRef.current = true;
        setCurrentStep(loaded.initialStep);
        setSelectedDoctorId(loaded.initialDoctorId);
        setSelectedClinicId(loaded.initialClinicId);
        setDoctors(loaded.doctors);
        setClinics(loaded.clinics);
        setServices(loaded.services);
        if (!initialProviderId && !initialPractitionerId && loaded.initialClinicId) {
          const clinicDocs = getClinicDoctors(loaded.initialClinicId, loaded.doctors);
          if (clinicDocs.length > 1) {
            setClinicAssignsProvider(true);
          } else if (clinicDocs.length === 1) {
            setClinicAssignsProvider(false);
            setSelectedDoctorId(clinicDocs[0].id);
          }
        }
        if (loaded.initialClinicId || loaded.initialDoctorId) {
          setIsLoadingCapabilities(true);
        }
      } catch {
        // Rendered cleanly via empty catalog state
      } finally {
        if (active) setIsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [initialClinicId, initialPractitionerId, initialProviderId, patientId]);

  const rawSelectedDoctor = useMemo(
    () =>
      selectedDoctorId
        ? doctors.find(
            (d) =>
              d.id === selectedDoctorId ||
              d.practitionerId === selectedDoctorId ||
              Boolean(d.affiliations?.some((a) => a.providerId === selectedDoctorId)),
          ) ?? null
        : null,
    [doctors, selectedDoctorId],
  );
  const matchedAffiliation = useMemo(
    () => (rawSelectedDoctor ? resolveDefaultAffiliation(rawSelectedDoctor, selectedClinicId) : null),
    [rawSelectedDoctor, selectedClinicId],
  );
  const resolvedDoctor = useMemo(
    () => (rawSelectedDoctor ? applyDoctorAffiliation(rawSelectedDoctor, matchedAffiliation) : null),
    [rawSelectedDoctor, matchedAffiliation],
  );
  const selectedClinic = useMemo(() => {
    const clinicId = clinicAssignsProvider
      ? (selectedClinicId ?? resolvedDoctor?.clinicId)
      : (selectedClinicId ?? resolvedDoctor?.clinicId);
    if (!clinicId) return null;
    return clinics.find((c) => c.id === clinicId) ?? null;
  }, [clinicAssignsProvider, clinics, resolvedDoctor?.clinicId, selectedClinicId]);
  const clinicProviderCount = useMemo(() => {
    const targetClinicId = selectedClinic?.id ?? selectedClinicId ?? resolvedDoctor?.clinicId;
    if (!targetClinicId) return 0;
    return getClinicDoctors(targetClinicId, doctors).length;
  }, [doctors, resolvedDoctor?.clinicId, selectedClinic?.id, selectedClinicId]);
  const canChooseAnyProvider = Boolean(selectedClinic && clinicProviderCount > 1);
  const isClinicAssigned = Boolean(clinicAssignsProvider && canChooseAnyProvider);
  const selectedDoctor = isClinicAssigned ? null : resolvedDoctor;

  useEffect(() => {
    if (clinicAssignsProvider && !canChooseAnyProvider) {
      setClinicAssignsProvider(false);
    }
  }, [canChooseAnyProvider, clinicAssignsProvider]);

  useEffect(() => {
    setShowJoinCodeModal(false);
    setShowQrModal(false);
  }, [selectedClinic?.id]);

  const isBookingPaused = useMemo(
    () =>
      (selectedDoctor
        ? isDirectoryBookingPaused(selectedDoctor, selectedClinic)
        : Boolean(
            selectedClinic &&
              (selectedClinic.isClinicOnline === false || !selectedClinic.supportsAppointments),
          )) ||
      Boolean(
        capabilities &&
          selectedClinic &&
          capabilities.clinicId === selectedClinic.id &&
          capabilities.isClinicOnline &&
          !(capabilities.isGated && !capabilities.isUnlocked) &&
          !capabilities.isOnlineBookingEnabled,
      ),
    [capabilities, selectedClinic, selectedDoctor],
  );
  const membershipRestriction = useMemo(
    () =>
      resolveMembershipRestriction(
        selectedClinic,
        capabilities,
        selectedDoctor?.clinicId ?? selectedClinic?.id,
      ),
    [capabilities, selectedClinic, selectedDoctor?.clinicId],
  );
  const supportsTeleconsult = useMemo(() => {
    if (selectedDoctor) {
      return doctorHasTelehealthTag(selectedDoctor, selectedClinic, capabilities);
    }
    if (!selectedClinic) return false;
    if (capabilities && capabilities.clinicId === selectedClinic.id) {
      return Boolean(capabilities.supportsTeleconsult);
    }
    return Boolean(selectedClinic.supportsTeleconsult);
  }, [capabilities, selectedClinic, selectedDoctor]);
  const isClinicOffline = useMemo(() => {
    const cid = selectedDoctor?.clinicId ?? selectedClinic?.id;
    if (capabilities && cid && capabilities.clinicId === cid) {
      return !capabilities.isClinicOnline;
    }
    return selectedClinic?.isClinicOnline === false;
  }, [capabilities, selectedClinic, selectedDoctor?.clinicId]);
  const quotaLimitReason = useMemo(() => {
    const cid = selectedDoctor?.clinicId ?? selectedClinic?.id;
    if (capabilities && cid && capabilities.clinicId === cid && !capabilities.canBookAtClinic) {
      return capabilities.limitReason || 'Active booking limit reached for this clinic.';
    }
    return null;
  }, [capabilities, selectedClinic?.id, selectedDoctor?.clinicId]);
  const isQuotaBlocked = Boolean(quotaLimitReason);
  const selectedService = useMemo(
    () =>
      resolveExplicitSelectedService(
        services,
        selectedDoctor?.clinicId ?? selectedClinic?.id,
        initialServiceId,
      ),
    [initialServiceId, selectedClinic?.id, selectedDoctor?.clinicId, services],
  );
  const maxAdvanceBookingDays = useMemo(() => {
    const cid = selectedDoctor?.clinicId ?? selectedClinic?.id;
    const raw =
      capabilities && cid && capabilities.clinicId === cid
        ? capabilities.maxAdvanceBookingDays
        : selectedClinic?.maxAdvanceBookingDays;
    return typeof raw === 'number' && raw >= 1 && raw <= 365 ? Math.floor(raw) : 30;
  }, [
    capabilities,
    selectedClinic?.id,
    selectedClinic?.maxAdvanceBookingDays,
    selectedDoctor?.clinicId,
  ]);

  useEffect(() => {
    const today = getManilaTodayDate();
    const offset = differenceInCalendarDays(selectedDate, today);
    if (offset >= maxAdvanceBookingDays) {
      setSelectedDate(addDays(today, maxAdvanceBookingDays - 1));
    }
  }, [maxAdvanceBookingDays, selectedDate]);

  useEffect(() => {
    if (!supportsTeleconsult && consultationMode === 'telehealth') {
      setConsultationMode('in_person');
    }
  }, [consultationMode, supportsTeleconsult]);

  useEffect(() => {
    if (hasEditedReason) return;
    if (isClinicAssigned) {
      setReasonForVisit(
        selectedClinic?.primarySpecialty
          ? `${selectedClinic.primarySpecialty} Consultation`
          : 'General Consultation',
      );
    } else if (selectedDoctor?.specialty) {
      setReasonForVisit(`${selectedDoctor.specialty} Consultation`);
    } else if (selectedDoctor) {
      setReasonForVisit('Routine Checkup');
    }
  }, [hasEditedReason, isClinicAssigned, selectedClinic?.primarySpecialty, selectedDoctor]);

  useEffect(() => {
    scrollY.setValue(0);
    scrollRef.current?.scrollTo?.({ y: 0, animated: false });
  }, [currentStep, scrollY]);

  const selectedDateKey = useMemo(() => format(selectedDate, 'yyyy-MM-dd'), [selectedDate]);
  const slotDoctorId = isClinicAssigned ? '' : (selectedDoctor?.id ?? '');
  const slotClinicId = selectedClinic?.id ?? selectedDoctor?.clinicId ?? '';
  const isReviewOrEarlier = currentStep <= 4;

  useEffect(() => {
    setCheckedSlotCountsByDate(new Map());
  }, [slotClinicId, slotDoctorId]);

  useEffect(() => {
    if (!slotClinicId || isLoading) {
      if (!isLoading) setIsLoadingCapabilities(false);
      return;
    }
    let active = true;
    setIsLoadingCapabilities(true);
    (async () => {
      try {
        try {
          const caps = await getClinicBookingCapabilities(
            () => getTokenRef.current(),
            slotClinicId,
            {
              providerId: slotDoctorId || undefined,
              forPatientId: patientId,
            },
          );
          if (!active) return;
          setCapabilities(caps);
          const canUpdateBookingEnabled =
            caps.isClinicOnline && !(caps.isGated && !caps.isUnlocked);
          setClinics((prev) =>
            prev.map((c) =>
              c.id === caps.clinicId
                ? {
                    ...c,
                    isGated: caps.isGated,
                    isUnlocked: caps.isUnlocked,
                    isClinicOnline: caps.isClinicOnline,
                    supportsAppointments: canUpdateBookingEnabled
                      ? caps.isOnlineBookingEnabled
                      : c.supportsAppointments,
                    supportsTeleconsult: caps.supportsTeleconsult,
                    maxAdvanceBookingDays: caps.maxAdvanceBookingDays ?? c.maxAdvanceBookingDays,
                  }
                : c,
            ),
          );
          setDoctors((prev) =>
            prev.map((doc) => {
              const nextAffiliations = doc.affiliations?.map((aff) =>
                aff.clinicId === caps.clinicId
                  ? {
                      ...aff,
                      isClinicOnline: caps.isClinicOnline,
                      supportsAppointments: canUpdateBookingEnabled
                        ? caps.isOnlineBookingEnabled
                        : aff.supportsAppointments,
                      supportsTeleconsult: caps.supportsTeleconsult,
                    }
                  : aff,
              );
              const matchesPrimary = doc.clinicId === caps.clinicId;
              if (!matchesPrimary && !nextAffiliations?.some((a) => a.clinicId === caps.clinicId)) {
                return doc;
              }
              return {
                ...doc,
                ...(matchesPrimary
                  ? {
                      clinicIsOnline: caps.isClinicOnline,
                      clinicSupportsAppointments: canUpdateBookingEnabled
                        ? caps.isOnlineBookingEnabled
                        : doc.clinicSupportsAppointments,
                      clinicSupportsTeleconsult: caps.supportsTeleconsult,
                    }
                  : {}),
                ...(nextAffiliations ? { affiliations: nextAffiliations } : {}),
              };
            }),
          );
          if (!caps.supportsTeleconsult) {
            setConsultationMode('in_person');
          }
        } catch {
          // Non-fatal: slot query still performs live check and surfaces status
        }
        try {
          const detail = await getClinicDetail(patientId, slotClinicId);
          if (!active) return;
          setClinicPrivacyUrl(detail?.privacyPolicyUrl ?? null);
          setClinicTermsUrl(detail?.termsAndConditionsUrl ?? null);
        } catch {
          if (active) {
            setClinicPrivacyUrl(null);
            setClinicTermsUrl(null);
          }
        }
      } finally {
        if (active) setIsLoadingCapabilities(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [capabilitiesRefreshTick, isLoading, patientId, slotClinicId, slotDoctorId]);

  useEffect(() => {
    if (isClinicAssigned || !slotDoctorId || !slotClinicId || !isReviewOrEarlier) {
      if (isClinicAssigned) {
        setAvailableSlots([]);
        setSelectedSlot(null);
        setIsLoadingSlots(false);
      }
      return;
    }
    if (membershipRestriction.isRestricted || isBookingPaused || isClinicOffline) {
      setAvailableSlots([]);
      setSelectedSlot(null);
      return;
    }

    let active = true;
    (async () => {
      try {
        setIsLoadingSlots(true);
        const res = await fetchAvailableSlots(
          slotClinicId,
          slotDoctorId,
          selectedDateKey,
          getTokenRef.current,
          patientId,
        );
        if (!active) return;

        setCapabilities((prev) => ({
          clinicId: slotClinicId,
          isClinicOnline: res.isClinicOnline ?? prev?.isClinicOnline ?? true,
          isOnlineBookingEnabled:
            res.isOnlineBookingEnabled ?? prev?.isOnlineBookingEnabled ?? true,
          isGated: res.isGated ?? prev?.isGated ?? Boolean(selectedClinic?.isGated),
          isUnlocked: res.isUnlocked ?? prev?.isUnlocked ?? true,
          membershipStatus: res.membershipStatus ?? prev?.membershipStatus ?? null,
          unavailableReason: res.unavailableReason ?? prev?.unavailableReason ?? null,
          supportsInPerson: prev?.supportsInPerson ?? true,
          supportsTeleconsult:
            res.supportsTeleconsult ??
            prev?.supportsTeleconsult ??
            Boolean(selectedClinic?.supportsTeleconsult),
          teleconsultDefaultFee: prev?.teleconsultDefaultFee ?? null,
          teleconsultPaymentPolicy: prev?.teleconsultPaymentPolicy ?? null,
          defaultSlotDurationMinutes:
            res.defaultSlotDurationMinutes ?? prev?.defaultSlotDurationMinutes ?? 30,
          maxActiveBookingsPerPatient:
            res.maxActiveBookingsPerPatient ?? prev?.maxActiveBookingsPerPatient ?? 2,
          maxAdvanceBookingDays:
            res.maxAdvanceBookingDays ??
            prev?.maxAdvanceBookingDays ??
            selectedClinic?.maxAdvanceBookingDays ??
            30,
          deploymentMode: prev?.deploymentMode ?? selectedClinic?.deploymentMode ?? 'SharedCloud',
          doctorFound: prev?.doctorFound ?? true,
          doctorIsBookable: prev?.doctorIsBookable ?? true,
          isDoctorOnDuty: res.doctorIsOnDuty ?? prev?.isDoctorOnDuty ?? true,
          nonAvailabilityReason: res.nonAvailabilityReason ?? prev?.nonAvailabilityReason ?? null,
          activeGlobalBookings: res.activeGlobalBookings ?? prev?.activeGlobalBookings ?? null,
          maxGlobalBookings: res.maxGlobalBookings ?? prev?.maxGlobalBookings ?? null,
          activeClinicBookings: res.activeClinicBookings ?? prev?.activeClinicBookings ?? null,
          canBookAtClinic: res.canBookAtClinic ?? prev?.canBookAtClinic ?? true,
          limitReason: res.limitReason ?? prev?.limitReason ?? null,
          activeServices: prev?.activeServices ?? [],
          slots: prev?.slots ?? [],
          evaluatedAtUtc: prev?.evaluatedAtUtc ?? new Date().toISOString(),
        }));

        if (res.supportsTeleconsult === false) {
          setConsultationMode('in_person');
        }

        const openSlots =
          res.isClinicOnline === false || res.isUnlocked === false
            ? []
            : filterOpenFutureSlots(res.slots || [], selectedDateKey);
        setAvailableSlots(openSlots);
        setSelectedSlot(selectRecommendedSlot(openSlots));
        setCheckedSlotCountsByDate((prev) => {
          const next = new Map(prev);
          next.set(selectedDateKey, openSlots.length);
          return next;
        });
      } catch {
        if (active) {
          setAvailableSlots([]);
          setSelectedSlot(null);
        }
      } finally {
        if (active) setIsLoadingSlots(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [
    capabilitiesRefreshTick,
    isBookingPaused,
    isClinicAssigned,
    isClinicOffline,
    isReviewOrEarlier,
    membershipRestriction.isRestricted,
    patientId,
    selectedClinic?.deploymentMode,
    selectedClinic?.isGated,
    selectedClinic?.maxAdvanceBookingDays,
    selectedClinic?.supportsTeleconsult,
    selectedDateKey,
    slotClinicId,
    slotDoctorId,
    slotRefreshTick,
  ]);

  const navigateBackToTabs = useCallback(
    (tabScreen: 'AppointmentsScreen' | 'HomeScreen') => {
      navigation.navigate('BottomTabs', { screen: tabScreen });
    },
    [navigation],
  );

  const handleBack = useCallback(() => {
    if (currentStep === 2) return setCurrentStep(1);
    if (currentStep === 3) return setCurrentStep(2);
    if (currentStep === 4) return setCurrentStep(3);
    if (navigation.canGoBack()) return navigation.goBack();
    navigateBackToTabs('AppointmentsScreen');
  }, [currentStep, navigateBackToTabs, navigation]);

  const handleSelectStep = useCallback(
    (step: BookingStep) => {
      if (step >= currentStep) return;
      setCurrentStep(step);
    },
    [currentStep],
  );

  const handleOpenJoinClinicModal = useCallback(() => {
    const targetClinicId = selectedClinic?.id ?? selectedDoctor?.clinicId;
    if (!targetClinicId) return;
    setShowQrModal(false);
    setShowJoinCodeModal(true);
  }, [selectedClinic?.id, selectedDoctor?.clinicId]);

  const handleCloseJoinCodeModal = useCallback(() => {
    setShowJoinCodeModal(false);
  }, []);

  const handleOpenQrModalFromJoin = useCallback(() => {
    setShowJoinCodeModal(false);
    setShowQrModal(true);
  }, []);

  const handleCloseQrModal = useCallback(() => {
    setShowQrModal(false);
  }, []);

  const handleSwitchQrToManualCode = useCallback(() => {
    setShowQrModal(false);
    setShowJoinCodeModal(true);
  }, []);

  const handleOpenJoinRequestFromModal = useCallback(() => {
    setShowJoinCodeModal(false);
    setShowQrModal(false);
    setJoinConsent({
      acceptedPrivacyPolicy: false,
      acceptedTermsAndConditions: false,
      acceptedDataSharing: false,
    });
    setShowJoinConsentModal(true);
  }, []);

  const handleCloseJoinConsentModal = useCallback(() => {
    if (!isRequestingJoin) setShowJoinConsentModal(false);
  }, [isRequestingJoin]);

  const handleToggleJoinConsent = useCallback((field: keyof ConsentSelection) => {
    setJoinConsent((prev) => ({ ...prev, [field]: !prev[field] }));
  }, []);

  const handleSubmitJoinRequest = useCallback(async () => {
    const targetClinicId = selectedClinic?.id ?? selectedDoctor?.clinicId;
    if (!targetClinicId || isRequestingJoin) return;
    setIsRequestingJoin(true);
    const [, err] = await safeAwait(
      joinClinic(patientId, { clinicId: targetClinicId, consent: joinConsent }, () => getTokenRef.current()),
    );
    setIsRequestingJoin(false);
    if (err) {
      dialog.alert(
        'Join Request Failed',
        err.message === 'OFFLINE_ERROR'
          ? 'Please connect to the internet to submit a clinic join request.'
          : err.message || 'Unable to submit join request right now.',
      );
      return;
    }

    setCapabilities((prev) =>
      prev && prev.clinicId === targetClinicId
        ? {
            ...prev,
            isUnlocked: false,
            membershipStatus: 'Pending',
          }
        : prev,
    );
    setShowJoinConsentModal(false);
    setCapabilitiesRefreshTick((prev) => prev + 1);
    dialog.alert(
      'Request Submitted',
      `Your membership request for ${selectedClinic?.name || 'this clinic'} has been sent for staff approval.`,
    );
  }, [isRequestingJoin, joinConsent, patientId, selectedClinic?.id, selectedClinic?.name, selectedDoctor?.clinicId]);

  const handleUnlockSelectedClinic = useCallback(
    async (joinCode: string) => {
      const targetClinicId = selectedClinic?.id ?? selectedDoctor?.clinicId;
      if (!targetClinicId) return;

      const unlocked = await unlockClinicAccess(
        patientId,
        targetClinicId,
        joinCode,
        () => getTokenRef.current(),
      );

      setClinics((prev) =>
        prev.map((c) =>
          c.id === targetClinicId
            ? {
                ...c,
                isUnlocked: true,
                isClinicOnline: unlocked.isClinicOnline ?? c.isClinicOnline,
                supportsAppointments: unlocked.supportsAppointments ?? c.supportsAppointments,
                supportsTeleconsult: unlocked.supportsTeleconsult ?? c.supportsTeleconsult,
              }
            : c,
        ),
      );
      setCapabilities((prev) =>
        prev && prev.clinicId === targetClinicId
          ? {
              ...prev,
              isUnlocked: true,
              membershipStatus: 'Active',
              isOnlineBookingEnabled: unlocked.supportsAppointments ?? true,
            }
          : prev,
      );

      const [freshCatalog] = await safeAwait(
        queryDirectorySearchCatalog(() => getTokenRef.current(), patientId, {
          q: '',
          category: 'all',
          take: 200,
        }),
      );
      if (freshCatalog?.data) {
        const clinicsMap = new Map(freshCatalog.data.clinics.map((c) => [c.id, c]));
        const doctorCountByClinic = new Map<string, number>();
        for (const c of freshCatalog.data.clinics) {
          doctorCountByClinic.set(c.id, getClinicDoctors(c.id, freshCatalog.data.doctors).length);
        }
        setClinics(
          sortBookingClinics(
            freshCatalog.data.clinics.map((c) =>
              c.id === targetClinicId
                ? {
                    ...c,
                    isUnlocked: true,
                    isClinicOnline: unlocked.isClinicOnline ?? c.isClinicOnline,
                    supportsAppointments: unlocked.supportsAppointments ?? c.supportsAppointments,
                    supportsTeleconsult: unlocked.supportsTeleconsult ?? c.supportsTeleconsult,
                  }
                : c,
            ),
            'availability',
            doctorCountByClinic,
          ),
        );
        setDoctors(sortBookingDoctors(freshCatalog.data.doctors, 'availability', clinicsMap));
        setServices(freshCatalog.data.services);
      }

      setCapabilitiesRefreshTick((prev) => prev + 1);
      setSlotRefreshTick((prev) => prev + 1);
    },
    [patientId, selectedClinic?.id, selectedDoctor?.clinicId],
  );

  const handleSelectLocationClinic = useCallback((clinic: DirectoryClinicDto) => {
    if (capabilitiesClinicIdRef.current !== clinic.id) {
      setCapabilities(null);
      setIsLoadingCapabilities(true);
    }
    setSelectedClinicId(clinic.id);
    setClinicAssignsProvider(false);
    setSelectedDoctorId(undefined);
    setSelectedSlot(null);
    setAvailableSlots([]);
  }, []);

  const handleSelectDoctor = useCallback(
    (doc: DirectoryDoctorDto) => {
      setClinicAssignsProvider(false);
      setSelectedDoctorId(doc.id);
      const keepClinicId =
        selectedClinicId &&
        (doc.clinicId === selectedClinicId ||
          Boolean(doc.affiliations?.some((a) => a.clinicId === selectedClinicId)))
          ? selectedClinicId
          : undefined;
      const defAff = resolveDefaultAffiliation(doc, keepClinicId);
      const targetClinicId = keepClinicId ?? defAff?.clinicId ?? doc.clinicId;
      if (targetClinicId && capabilitiesClinicIdRef.current !== targetClinicId) {
        setCapabilities(null);
        setIsLoadingCapabilities(true);
      }
      setSelectedClinicId(targetClinicId);
    },
    [selectedClinicId],
  );

  const handleSelectAnyProvider = useCallback(
    (clinicId?: string) => {
      const targetClinicId = clinicId ?? selectedClinic?.id ?? selectedClinicId;
      if (!targetClinicId) return;
      if (capabilitiesClinicIdRef.current !== targetClinicId) {
        setCapabilities(null);
        setIsLoadingCapabilities(true);
      }
      setSelectedClinicId(targetClinicId);
      setClinicAssignsProvider(true);
      setSelectedSlot(null);
      setAvailableSlots([]);
    },
    [selectedClinic?.id, selectedClinicId],
  );

  const handleSelectClinic = useCallback((clinicId: string, doc?: DirectoryDoctorDto) => {
    if (doc) {
      setClinicAssignsProvider(false);
      setSelectedDoctorId(doc.id);
    }
    if (capabilitiesClinicIdRef.current !== clinicId) {
      setCapabilities(null);
      setIsLoadingCapabilities(true);
    }
    setSelectedClinicId(clinicId);
  }, []);

  const handleProceedStep1 = useCallback(() => {
    if (!selectedClinic) return;
    if (membershipRestriction.isRestricted) {
      dialog.alert(
        'Membership Required',
        membershipRestriction.reason ||
          'You must join this clinic first before viewing doctor schedules or booking an appointment.',
      );
      return;
    }
    if (isClinicOffline) {
      dialog.alert(
        'Clinic Currently Offline',
        capabilities?.unavailableReason ||
          'This clinic is currently offline and cannot accept online bookings.',
      );
      return;
    }
    if (!isBookingPaused) {
      const clinicDocs = getClinicDoctors(selectedClinic.id, doctors);
      if (clinicDocs.length === 1) {
        setSelectedDoctorId(clinicDocs[0].id);
        setClinicAssignsProvider(false);
      } else if (clinicDocs.length > 1) {
        setSelectedDoctorId(undefined);
        setClinicAssignsProvider(true);
        setSelectedSlot(null);
        setAvailableSlots([]);
      } else {
        setSelectedDoctorId(undefined);
        setClinicAssignsProvider(false);
      }
      setCurrentStep(2);
    }
  }, [
    capabilities?.unavailableReason,
    doctors,
    isBookingPaused,
    isClinicOffline,
    membershipRestriction.isRestricted,
    membershipRestriction.reason,
    selectedClinic,
  ]);

  const handleProceedStep2 = useCallback(() => {
    if (!selectedDoctor && !isClinicAssigned) return;
    if (membershipRestriction.isRestricted) {
      dialog.alert(
        'Membership Required',
        membershipRestriction.reason ||
          'You must join this clinic first before viewing doctor schedules or booking an appointment.',
      );
      return;
    }
    if (isClinicOffline) {
      dialog.alert(
        'Clinic Currently Offline',
        capabilities?.unavailableReason ||
          'This clinic is currently offline and cannot accept online bookings.',
      );
      return;
    }
    if (!isBookingPaused) {
      setCurrentStep(3);
    }
  }, [
    capabilities?.unavailableReason,
    isBookingPaused,
    isClinicAssigned,
    isClinicOffline,
    membershipRestriction.isRestricted,
    membershipRestriction.reason,
    selectedDoctor,
  ]);

  const handleProceedStep3 = useCallback(() => {
    if (
      membershipRestriction.isRestricted ||
      isClinicOffline ||
      isBookingPaused ||
      (!isClinicAssigned && !selectedSlot)
    ) {
      return;
    }
    if (isClinicAssigned) {
      const today = getManilaTodayDate();
      if (differenceInCalendarDays(selectedDate, today) < 0) {
        setSelectedDate(today);
        dialog.alert('Preferred Date Unavailable', 'Please select today or a future preferred date.');
        return;
      }
      setCurrentStep(4);
      return;
    }
    if (selectedSlot && isPastManilaSlot(selectedDateKey, selectedSlot.time)) {
      const remaining = filterOpenFutureSlots(availableSlots, selectedDateKey);
      setAvailableSlots(remaining);
      setSelectedSlot(selectRecommendedSlot(remaining));
      setSlotRefreshTick((prev) => prev + 1);
      dialog.alert(
        'Time Slot Unavailable',
        'This time slot has already passed. Please select an upcoming time slot.',
      );
      return;
    }
    setCurrentStep(4);
  }, [
    availableSlots,
    isBookingPaused,
    isClinicAssigned,
    isClinicOffline,
    membershipRestriction.isRestricted,
    selectedDate,
    selectedDateKey,
    selectedSlot,
  ]);

  const handleConfirmAndBook = useCallback(async () => {
    if ((!selectedDoctor && !isClinicAssigned) || (!isClinicAssigned && !selectedSlot) || !selectedClinic) {
      return;
    }
    if (membershipRestriction.isRestricted) {
      dialog.alert(
        'Membership Required',
        membershipRestriction.reason ||
          'You cannot book at this clinic because you are not an active member.',
      );
      return;
    }
    if (isClinicOffline) {
      dialog.alert(
        'Clinic Currently Offline',
        capabilities?.unavailableReason ||
          'This clinic is offline right now and cannot receive online bookings.',
      );
      return;
    }
    if (isQuotaBlocked) {
      dialog.alert(
        'Booking Limit Reached',
        quotaLimitReason ||
          'You have reached the maximum number of active upcoming appointments.',
      );
      return;
    }
    if (!termsAccepted) {
      dialog.alert(
        'Terms & Conditions Required',
        'Please accept the clinic booking terms and conditions before confirming.',
      );
      return;
    }
    if (isBookingPaused) {
      dialog.alert('Booking Paused', 'Online booking is currently paused for this clinic.');
      return;
    }
    if (!isOnline) {
      dialog.alert('Offline', 'An internet connection is required to submit a booking request.');
      return;
    }

    const dateStr = format(selectedDate, 'yyyy-MM-dd');
    const timeStr = !isClinicAssigned ? selectedSlot?.time || '10:30' : null;
    if (isClinicAssigned) {
      const today = getManilaTodayDate();
      if (differenceInCalendarDays(selectedDate, today) < 0) {
        setSelectedDate(today);
        setCurrentStep(2);
        dialog.alert(
          'Preferred Date Unavailable',
          'Please select today or a future preferred date.',
        );
        return;
      }
    } else if (timeStr && isPastManilaSlot(dateStr, timeStr)) {
      const remaining = filterOpenFutureSlots(availableSlots, dateStr);
      setAvailableSlots(remaining);
      setSelectedSlot(selectRecommendedSlot(remaining));
      setSlotRefreshTick((prev) => prev + 1);
      setCurrentStep(2);
      dialog.alert(
        'Time Slot Unavailable',
        'This time slot has already passed. Please select an upcoming time slot.',
      );
      return;
    }

    setIsSubmitting(true);
    const targetClinicId = selectedDoctor?.clinicId ?? selectedClinic.id;
    const effectiveReason =
      reasonForVisit.trim() ||
      (selectedDoctor?.specialty
        ? `${selectedDoctor.specialty} Consultation`
        : selectedClinic.primarySpecialty
          ? `${selectedClinic.primarySpecialty} Consultation`
          : 'General Consultation');
    const effectiveMode: 'InPerson' | 'Teleconsult' =
      supportsTeleconsult && consultationMode === 'telehealth' ? 'Teleconsult' : 'InPerson';
    const notesPayload = [
      isClinicAssigned
        ? 'Provider: Any Available Provider (Clinic Assigns)'
        : `Provider: ${selectedDoctor!.name}`,
      `Mode: ${effectiveMode === 'Teleconsult' ? 'Telehealth Video' : 'In-Person Visit'}`,
      `Reminders: ${sendReminders ? 'In-App & Push reminders enabled' : 'Disabled'}`,
    ].join('\n');

    let consentedShareFields: ShareableFieldKey[] = ['fullName', 'dateOfBirth', 'mobile', 'email'];
    try {
      const clinicDetail = await getClinicDetail(patientId, targetClinicId);
      if (clinicDetail?.requiredShareFields?.length) {
        consentedShareFields = clinicDetail.requiredShareFields;
      }
    } catch {
      // Fall back to baseline share fields
    }

    try {
      const draftPayload = !isClinicAssigned && selectedDoctor
        ? {
            clinicId: targetClinicId,
            providerId: selectedDoctor.id,
            providerName: selectedDoctor.name,
            preferredDate: dateStr,
            preferredTime: timeStr,
            appointmentType: effectiveMode,
            reason: effectiveReason,
            chiefComplaint: chiefComplaint.trim() || null,
            notes: notesPayload,
            termsAccepted: true,
            shareFieldsJson: JSON.stringify(consentedShareFields),
          }
        : {
            clinicId: targetClinicId,
            providerId: null,
            providerName: null,
            preferredDate: dateStr,
            preferredTime: null,
            appointmentType: effectiveMode,
            reason: effectiveReason,
            chiefComplaint: chiefComplaint.trim() || null,
            notes: notesPayload,
            termsAccepted: true,
            shareFieldsJson: JSON.stringify(consentedShareFields),
          };
      const [serverDraftId, onlineErr] = await safeAwait(
        createBookingDraftOnline(getTokenRef.current, patientId, draftPayload),
      );
      if (onlineErr || !serverDraftId) {
        if (onlineErr instanceof ApiError && (onlineErr.status === 400 || onlineErr.status === 409)) {
          setCapabilitiesRefreshTick((prev) => prev + 1);
          setSlotRefreshTick((prev) => prev + 1);
        }
        if (onlineErr instanceof ApiError && onlineErr.status === 400) {
          setCurrentStep(3);
        }
        dialog.alert(
          'Booking Failed',
          onlineErr?.message || 'Unable to create booking request on server. Please try again.',
        );
        return;
      }

      const [refResult, submitErr] = await safeAwait(
        submitBookingDraftOnline(getTokenRef.current, patientId, serverDraftId),
      );
      if (submitErr) {
        if (submitErr instanceof ApiError && (submitErr.status === 400 || submitErr.status === 409)) {
          setCapabilitiesRefreshTick((prev) => prev + 1);
          setSlotRefreshTick((prev) => prev + 1);
        }
        if (submitErr instanceof ApiError && submitErr.status === 400) {
          setCurrentStep(3);
        }
        dialog.alert(
          'Booking Failed',
          submitErr?.message || 'Unable to submit booking request to the clinic. Please try again.',
        );
        return;
      }

      await safeAwait(
        saveBookingDraft(
          patientId,
          {
            clinicId: targetClinicId,
            providerId: isClinicAssigned ? undefined : selectedDoctor!.id,
            providerName: isClinicAssigned ? undefined : selectedDoctor!.name,
            preferredDate: dateStr,
            preferredTime: timeStr ?? undefined,
            reason: effectiveReason,
            notes: notesPayload,
            shareFields: consentedShareFields,
            shareSections: [],
          },
          serverDraftId,
        ),
      );

      const normalizedRef = refResult
        ? refResult.replace(/^PENDING-/, 'EZ-').slice(0, 10).toUpperCase()
        : `EZ-${serverDraftId.replace(/-/g, '').slice(0, 6).toUpperCase()}`;
      setBookingReference(normalizedRef.startsWith('EZ-') ? normalizedRef : `EZ-${normalizedRef}`);
      setCurrentStep(5);
    } finally {
      setIsSubmitting(false);
    }
  }, [
    availableSlots,
    capabilities?.unavailableReason,
    chiefComplaint,
    consultationMode,
    isBookingPaused,
    isClinicAssigned,
    isClinicOffline,
    isOnline,
    isQuotaBlocked,
    membershipRestriction.isRestricted,
    membershipRestriction.reason,
    patientId,
    quotaLimitReason,
    reasonForVisit,
    selectedClinic,
    selectedDate,
    selectedDoctor,
    selectedSlot,
    sendReminders,
    supportsTeleconsult,
    termsAccepted,
  ]);

  const selectedSlotSummary = useMemo(
    () =>
      isClinicAssigned
        ? `${format(selectedDate, 'EEE, MMM d, yyyy')} · Clinic assigns time`
        : formatSlotSummary(
            selectedSlot,
            selectedDate,
            selectedDoctor?.name ? formatDoctorDisplayName(selectedDoctor.name) : undefined,
          ),
    [isClinicAssigned, selectedDate, selectedDoctor?.name, selectedSlot],
  );
  const unitPrice =
    typeof selectedService?.price === 'number' && selectedService.price > 0
      ? selectedService.price
      : 0;
  const formattedCopay = formatPesoAmount(unitPrice);

  return {
    navigation,
    scrollY,
    scrollRef,
    isOnline,
    patientEmail: user?.primaryEmailAddress?.emailAddress,
    currentStep,
    setCurrentStep,
    handleSelectStep,
    isLoading,
    isSubmitting,
    doctors,
    clinics,
    selectedDoctor,
    rawSelectedDoctor,
    selectedClinic,
    clinicProviderCount,
    canChooseAnyProvider,
    isClinicAssigned,
    selectedService,
    capabilities,
    isLoadingCapabilities,
    clinicPrivacyUrl,
    clinicTermsUrl,
    isBookingPaused,
    isClinicOffline,
    isMembershipRestricted: membershipRestriction.isRestricted,
    isMembershipPending: membershipRestriction.membershipStatus === 'Pending',
    membershipRestriction,
    supportsTeleconsult,
    isQuotaBlocked,
    quotaLimitReason,
    refreshLiveState: useCallback(() => {
      setCapabilitiesRefreshTick((prev) => prev + 1);
      setSlotRefreshTick((prev) => prev + 1);
    }, []),
    selectedDate,
    setSelectedDate,
    selectedSlot,
    setSelectedSlot,
    availableSlots,
    isLoadingSlots,
    checkedSlotCountsByDate,
    consultationMode,
    setConsultationMode,
    reasonForVisit,
    onChangeReasonForVisit: useCallback((text: string) => {
      setHasEditedReason(true);
      setReasonForVisit(text);
    }, []),
    chiefComplaint,
    onChangeChiefComplaint: useCallback((text: string) => {
      setChiefComplaint(text);
    }, []),
    termsAccepted,
    onToggleTermsAccepted: useCallback(() => setTermsAccepted((prev) => !prev), []),
    sendReminders,
    onToggleSendReminders: useCallback(() => setSendReminders((prev) => !prev), []),
    bookingReference,
    selectedSlotSummary,
    formattedCopay,
    showJoinCodeModal,
    showQrModal,
    showJoinConsentModal,
    isRequestingJoin,
    joinConsent,
    handleOpenJoinClinicModal,
    handleCloseJoinCodeModal,
    handleOpenQrModalFromJoin,
    handleCloseQrModal,
    handleSwitchQrToManualCode,
    handleOpenJoinRequestFromModal,
    handleCloseJoinConsentModal,
    handleToggleJoinConsent,
    handleSubmitJoinRequest,
    handleUnlockSelectedClinic,
    handleBack,
    handleSelectLocationClinic,
    handleSelectDoctor,
    handleSelectAnyProvider,
    handleSelectClinic,
    handleProceedStep1,
    handleProceedStep2,
    handleProceedStep3,
    handleConfirmAndBook,
    navigateBackToTabs,
  };
}
