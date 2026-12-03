import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { CommonActions, useNavigation } from '@react-navigation/native';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Chip,
  EmptyState,
  Icon,
  Input,
  ProgressBar,
  SegmentedControl,
  ThemedText,
  type IconName,
} from '@ui';
import { ResponsiveLayout } from '@layout';
import { theme } from '@constants/theme';
import { PERMISSIONS } from '@constants/permissions';
import { notify } from '@utils/feedback';
import { formatDateTime, isPast } from '@utils/formatDateTime';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { useSingleFlight } from '../../hooks/useSingleFlight';
import { usePermission } from '../../context/AuthContext';
import {
  clinicService,
  type PatientQueueItem,
  type ShareImportStatusDto,
  type VisitType,
} from '../../services/clinicService';
import {
  buildRedeemRequest,
  decidePoll,
  DEFAULT_SHARE_PURPOSE,
  describeShareStatus,
  formatAmbiguousShareCodeWarning,
  formatClinicEzIdInput,
  formatShareCodeInput,
  isAutoVerifyShareCode,
  isAutoVerifyShareToken,
  normalizeClinicEzId,
  normalizeShareCode,
  parseSmartShareInput,
  POLL_INTERVAL_MS,
  POLL_TIMEOUT_MS,
  scopeLabels,
  type RedeemMode,
} from '../../services/shareImport';
import { resolveTicketPrefix } from '../../components/patient/ServiceCheckInModal';
import { toneToVariant } from '../../components/interop/InteropBadges';
import CameraQrScannerModal from '../../components/CameraQrScannerModal';

type Phase = 'idle' | 'submitting' | 'polling' | 'timedOut' | 'done';

export type ShareImportReturnTarget = 'Tools' | 'Patients';

export interface InitialShareImportPlan {
  mode: RedeemMode;
  token: string;
  clinicEzId: string;
  code: string;
  autoVerify: boolean;
}

/**
 * Classifies an incoming `initialToken` route handoff (from Tools or deep links)
 * using `parseSmartShareInput` so short 6-character / 8-character share codes or
 * Clinic EZ IDs open directly in `'code'` mode while QR tokens / share links open in `'token'` mode.
 */
export function resolveInitialShareImportInput(
  rawInitial?: string | null
): InitialShareImportPlan {
  const trimmed = rawInitial?.trim() ?? '';
  if (!trimmed) {
    return { mode: 'token', token: '', clinicEzId: '', code: '', autoVerify: false };
  }

  const parsed = parseSmartShareInput(trimmed);
  if (parsed && (parsed.clinicEzId || parsed.code) && !parsed.token) {
    const nextId = parsed.clinicEzId ?? '';
    const nextCode = parsed.code ?? '';
    return {
      mode: 'code',
      token: '',
      clinicEzId: nextId,
      code: nextCode,
      autoVerify: Boolean(normalizeClinicEzId(nextId) && isAutoVerifyShareCode(nextCode)),
    };
  }

  if (parsed?.token || isAutoVerifyShareToken(trimmed)) {
    return {
      mode: 'token',
      token: trimmed,
      clinicEzId: '',
      code: '',
      autoVerify: isAutoVerifyShareToken(trimmed),
    };
  }

  // Fallback for partial Clinic EZ IDs (CE-... / CE + alnum) and bare partial alphanumeric codes
  const isSimpleAlnum =
    !trimmed.includes('://') &&
    !trimmed.includes('.') &&
    !trimmed.startsWith('{') &&
    /^[0-9A-Za-z\s-]+$/.test(trimmed);
  const cleanAlnum = trimmed.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  if (isSimpleAlnum && cleanAlnum.startsWith('CE') && cleanAlnum.length >= 2 && cleanAlnum.length <= 9) {
    return {
      mode: 'code',
      token: '',
      clinicEzId: formatClinicEzIdInput(trimmed),
      code: '',
      autoVerify: false,
    };
  }
  if (isSimpleAlnum && !cleanAlnum.startsWith('CE') && cleanAlnum.length >= 4 && cleanAlnum.length <= 8) {
    return {
      mode: 'code',
      token: '',
      clinicEzId: '',
      code: formatShareCodeInput(trimmed),
      autoVerify: false,
    };
  }

  return {
    mode: 'token',
    token: trimmed,
    clinicEzId: '',
    code: '',
    autoVerify: false,
  };
}

interface ShareImportScreenProps {
  route?: {
    params?: {
      initialToken?: string;
      returnTo?: ShareImportReturnTarget;
    };
  };
}

const MODE_OPTIONS: Array<{ value: RedeemMode; label: string; icon: IconName }> = [
  { value: 'token', label: 'Scan QR', icon: 'scan' },
  { value: 'code', label: 'One-Time Code', icon: 'key' },
];

const VISIT_TYPE_OPTIONS: Array<{
  visitType: VisitType;
  label: string;
  icon: IconName;
}> = [
  { visitType: 'RoutineCheckup', label: 'Consultation', icon: 'stethoscope' },
  { visitType: 'AcuteIllnessConsultation', label: 'Sick Visit', icon: 'thermometer' },
  { visitType: 'ChronicDiseaseFollowUp', label: 'Follow-Up', icon: 'calendarCheck' },
  { visitType: 'PreventiveHealthAssessment', label: 'Health Screening', icon: 'heartPulse' },
  { visitType: 'UrgentCareVisit', label: 'Urgent Care', icon: 'emergency' },
];

const POLL_TIMEOUT_SECONDS = Math.round(POLL_TIMEOUT_MS / 1000);

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <ThemedText variant="caption" color={theme.colors.textMuted}>
        {label}
      </ThemedText>
      <ThemedText variant="bodyBold">{value}</ThemedText>
    </View>
  );
}

export default function ShareImportScreen({ route }: ShareImportScreenProps = {}) {
  const navigation = useNavigation();
  const { isCompact } = useBreakpoint();
  const canImport = usePermission(PERMISSIONS.patientsWrite);
  const submitFlight = useSingleFlight();
  const checkInFlight = useSingleFlight();

  const returnTo: ShareImportReturnTarget =
    route?.params?.returnTo === 'Tools' ? 'Tools' : 'Patients';

  // Step 1: Verify patient identity via QR or One-Time Code
  const initialPlan = useMemo(
    () => resolveInitialShareImportInput(route?.params?.initialToken),
    [route?.params?.initialToken]
  );
  const [mode, setMode] = useState<RedeemMode>(initialPlan.mode);
  const [token, setToken] = useState(initialPlan.token);
  const [clinicEzId, setClinicEzId] = useState(initialPlan.clinicEzId);
  const [code, setCode] = useState(initialPlan.code);
  const [formError, setFormError] = useState<string | null>(null);
  const [cameraScannerVisible, setCameraScannerVisible] = useState(false);
  const codeInputRef = useRef<any>(null);
  const pollGenerationRef = useRef(0);
  const phaseRef = useRef<Phase>('idle');
  const lastAutoAttemptKeyRef = useRef<string | null>(null);
  const lastAppliedInitialRef = useRef<string | null>(null);
  const tokenAutoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [phase, setPhase] = useState<Phase>('idle');
  const [correlationId, setCorrelationId] = useState<string | null>(null);
  const [status, setStatus] = useState<ShareImportStatusDto | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Step 2: Optional visit check-in after patient identity is verified
  const [visitType, setVisitType] = useState<VisitType>('RoutineCheckup');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [checkedInTicket, setCheckedInTicket] = useState<PatientQueueItem | null>(null);
  const [checkInError, setCheckInError] = useState<string | null>(null);

  const setPhaseTracked = useCallback((nextPhase: Phase) => {
    phaseRef.current = nextPhase;
    setPhase(nextPhase);
  }, []);

  const clearAutoTimer = useCallback(() => {
    if (tokenAutoTimerRef.current) {
      clearTimeout(tokenAutoTimerRef.current);
      tokenAutoTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearAutoTimer(), [clearAutoTimer]);

  // Poll the import status every ~2s until a terminal state, giving up after timeout.
  useEffect(() => {
    if (!correlationId || phase !== 'polling') return undefined;

    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    const generation = ++pollGenerationRef.current;
    const startedAt = Date.now();
    setElapsedSeconds(0);

    const progressTimer = setInterval(() => {
      if (cancelled) return;
      const secs = Math.min(POLL_TIMEOUT_SECONDS, Math.floor((Date.now() - startedAt) / 1000));
      setElapsedSeconds(secs);
    }, 1000);

    const tick = async () => {
      const [dto, err] = await clinicService.getShareImportStatus(correlationId);
      if (cancelled || generation !== pollGenerationRef.current) return;

      if (dto) {
        setStatus(dto);
        setPollError(null);
      } else if (err) {
        setPollError(err.message || 'Could not check verification status.');
      }

      const decision = decidePoll(dto?.status ?? null, Date.now() - startedAt);
      if (decision === 'stop') {
        setElapsedSeconds(POLL_TIMEOUT_SECONDS);
        setPhaseTracked('done');
      } else if (decision === 'timeout') {
        setElapsedSeconds(POLL_TIMEOUT_SECONDS);
        setPhaseTracked('timedOut');
      } else {
        pollTimer = setTimeout(tick, POLL_INTERVAL_MS);
      }
    };

    void tick();
    return () => {
      cancelled = true;
      clearInterval(progressTimer);
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [correlationId, phase, setPhaseTracked]);

  const reset = useCallback(() => {
    clearAutoTimer();
    pollGenerationRef.current += 1;
    lastAutoAttemptKeyRef.current = null;
    lastAppliedInitialRef.current = null;
    setToken('');
    setClinicEzId('');
    setCode('');
    setFormError(null);
    setCorrelationId(null);
    setStatus(null);
    setPollError(null);
    setElapsedSeconds(0);
    setPhaseTracked('idle');
    setVisitType('RoutineCheckup');
    setChiefComplaint('');
    setCheckedInTicket(null);
    setCheckInError(null);
  }, [clearAutoTimer, setPhaseTracked]);

  // Step 1 always redeems with addToQueue=false so staff confirm identity BEFORE starting a visit
  const verifyWithValues = useCallback(
    async (
      overrides?: {
        mode?: RedeemMode;
        token?: string;
        clinicEzId?: string;
        code?: string;
      },
      options?: { auto?: boolean }
    ) => {
      clearAutoTimer();
      await submitFlight.run(async () => {
        if (phaseRef.current === 'submitting' || phaseRef.current === 'polling') return;
        const effectiveMode = overrides?.mode ?? mode;
        const effectiveToken = overrides?.token ?? token;
        const effectiveClinicEzId = overrides?.clinicEzId ?? clinicEzId;
        const effectiveCode = overrides?.code ?? code;

        if (effectiveMode === 'code') {
          const ambiguousWarning = formatAmbiguousShareCodeWarning(effectiveCode);
          if (ambiguousWarning) {
            if (!options?.auto) {
              setFormError(ambiguousWarning);
            }
            return;
          }
        }

        const built = buildRedeemRequest({
          mode: effectiveMode,
          token: effectiveToken,
          clinicEzId: effectiveClinicEzId,
          code: effectiveCode,
          purpose: DEFAULT_SHARE_PURPOSE,
          addToQueue: false,
          chiefComplaint: '',
        });
        if (!built.ok) {
          if (!options?.auto) {
            setFormError(built.error);
          }
          return;
        }

        const attemptKey = built.request.shareToken
          ? `token:${built.request.shareToken}`
          : `code:${built.request.clinicEzId}:${built.request.code}`;
        if (options?.auto && lastAutoAttemptKeyRef.current === attemptKey) {
          return;
        }
        lastAutoAttemptKeyRef.current = attemptKey;

        setFormError(null);
        setStatus(null);
        setPollError(null);
        setCheckedInTicket(null);
        setCheckInError(null);
        setElapsedSeconds(0);
        setPhaseTracked('submitting');

        const [result, err] = await clinicService.redeemShareToken(built.request);
        if (err || !result?.correlationId) {
          setPhaseTracked('idle');
          setFormError(
            err?.message ||
              (effectiveMode === 'code'
                ? 'Could not verify that code. Check the ID and code and try again.'
                : 'Could not verify that QR code. Scan again or try a one-time code.')
          );
          return;
        }
        setCorrelationId(result.correlationId);
        setPhaseTracked('polling');
      });
    },
    [clearAutoTimer, submitFlight, mode, token, clinicEzId, code, setPhaseTracked]
  );

  const verifyWithValuesRef = useRef(verifyWithValues);
  verifyWithValuesRef.current = verifyWithValues;

  // Parse & route deep-linked / Tools-handed-off initialToken on arrival or param change
  useEffect(() => {
    const initial = route?.params?.initialToken?.trim();
    if (!initial) {
      lastAppliedInitialRef.current = null;
      return;
    }
    if (lastAppliedInitialRef.current === initial) return;
    lastAppliedInitialRef.current = initial;

    const plan = resolveInitialShareImportInput(initial);
    setMode(plan.mode);
    setToken(plan.token);
    setClinicEzId(plan.clinicEzId);
    setCode(plan.code);
    setFormError(null);

    if (plan.autoVerify) {
      if (plan.mode === 'code' && plan.clinicEzId && plan.code) {
        void verifyWithValuesRef.current(
          { mode: 'code', clinicEzId: plan.clinicEzId, code: plan.code },
          { auto: true }
        );
      } else if (plan.mode === 'token' && plan.token) {
        void verifyWithValuesRef.current({ mode: 'token', token: plan.token }, { auto: true });
      }
    }
  }, [route?.params]);

  const handleVerify = useCallback(() => {
    void verifyWithValues(undefined, { auto: false });
  }, [verifyWithValues]);

  // Step 2: Continue with Visit (Check In verified patient to today's queue)
  const handleContinueWithVisit = useCallback(
    async (allowDuplicateActive = false) => {
      if (!status?.patientId) return;
      await checkInFlight.run(async () => {
        setCheckInError(null);
        const seriesPrefix = resolveTicketPrefix(visitType, false);
        const [ticket, err] = await clinicService.checkInPatient({
          patientId: status.patientId as string,
          patientName: status.patientName || undefined,
          visitType,
          priority: visitType === 'UrgentCareVisit' ? 'Urgent' : 'Routine',
          chiefComplaint: chiefComplaint.trim() || undefined,
          seriesPrefix,
          allowDuplicateActive,
        });
        if (err || !ticket) {
          setCheckInError(
            err?.message || 'Could not add patient to today’s queue. You can open their chart directly.'
          );
          return;
        }
        setCheckedInTicket(ticket);
        notify.success(
          ticket.queueNumber
            ? `Checked in — Queue ${ticket.queueNumber}`
            : 'Patient added to today’s queue.'
        );
      });
    },
    [checkInFlight, status?.patientId, status?.patientName, visitType, chiefComplaint]
  );

  const handleTokenChange = (value: string) => {
    clearAutoTimer();
    if (formError) setFormError(null);
    const prevLength = token.length;
    const trimmed = value.trim();

    if (!trimmed) {
      lastAutoAttemptKeyRef.current = null;
      setToken('');
      return;
    }

    const parsed = parseSmartShareInput(value);
    if (parsed && (parsed.clinicEzId || parsed.code) && !parsed.token) {
      setMode('code');
      const nextId = parsed.clinicEzId ?? clinicEzId;
      const nextCode = parsed.code ?? code;
      if (parsed.clinicEzId) setClinicEzId(parsed.clinicEzId);
      if (parsed.code) setCode(parsed.code);
      setToken('');
      if (normalizeClinicEzId(nextId) && isAutoVerifyShareCode(nextCode)) {
        void verifyWithValues({ mode: 'code', clinicEzId: nextId, code: nextCode }, { auto: true });
      } else if (formatAmbiguousShareCodeWarning(nextCode)) {
        notify.warning(formatAmbiguousShareCodeWarning(nextCode)!);
      } else {
        notify.info('Switched to One-Time Code — enter the remaining field to verify.');
      }
      return;
    }

    setToken(value);

    const looksLikePasteOrScan = value.length - prevLength >= 6 || /[\r\n]/.test(value);
    if (isAutoVerifyShareToken(trimmed)) {
      if (looksLikePasteOrScan) {
        void verifyWithValues({ mode: 'token', token: trimmed }, { auto: true });
      } else {
        tokenAutoTimerRef.current = setTimeout(() => {
          tokenAutoTimerRef.current = null;
          void verifyWithValues({ mode: 'token', token: trimmed }, { auto: true });
        }, 450);
      }
    } else if (looksLikePasteOrScan) {
      setFormError('Paste a valid Clinic EZ share link or scan a patient QR code.');
    }
  };

  const handleClinicEzIdChange = (value: string) => {
    clearAutoTimer();
    if (formError) setFormError(null);
    if (isAutoVerifyShareToken(value)) {
      const trimmed = value.trim();
      setMode('token');
      setToken(trimmed);
      void verifyWithValues({ mode: 'token', token: trimmed }, { auto: true });
      return;
    }
    const parsed = parseSmartShareInput(value);
    if (parsed?.clinicEzId && parsed?.code) {
      setClinicEzId(parsed.clinicEzId);
      setCode(parsed.code);
      if (isAutoVerifyShareCode(parsed.code)) {
        void verifyWithValues(
          { mode: 'code', clinicEzId: parsed.clinicEzId, code: parsed.code },
          { auto: true }
        );
      }
      return;
    }
    const formatted = formatClinicEzIdInput(value);
    setClinicEzId(formatted);
    if (!formatted) {
      lastAutoAttemptKeyRef.current = null;
      return;
    }
    if (normalizeClinicEzId(formatted) && isAutoVerifyShareCode(code)) {
      void verifyWithValues({ mode: 'code', clinicEzId: formatted, code }, { auto: true });
    } else if (normalizeClinicEzId(formatted) && !code.trim()) {
      codeInputRef.current?.focus?.();
    }
  };

  const handleCodeChange = (value: string) => {
    clearAutoTimer();
    if (formError) setFormError(null);
    if (isAutoVerifyShareToken(value)) {
      const trimmed = value.trim();
      setMode('token');
      setToken(trimmed);
      void verifyWithValues({ mode: 'token', token: trimmed }, { auto: true });
      return;
    }
    const parsed = parseSmartShareInput(value);
    if (parsed?.clinicEzId && parsed?.code) {
      setClinicEzId(parsed.clinicEzId);
      setCode(parsed.code);
      if (isAutoVerifyShareCode(parsed.code)) {
        void verifyWithValues(
          { mode: 'code', clinicEzId: parsed.clinicEzId, code: parsed.code },
          { auto: true }
        );
      }
      return;
    }
    const formatted = formatShareCodeInput(value);
    setCode(formatted);
    if (!formatted) {
      lastAutoAttemptKeyRef.current = null;
      return;
    }
    if (normalizeClinicEzId(clinicEzId) && isAutoVerifyShareCode(formatted)) {
      void verifyWithValues({ mode: 'code', clinicEzId, code: formatted }, { auto: true });
    }
  };

  const handleCameraScanned = (scannedCode: string) => {
    clearAutoTimer();
    setFormError(null);
    const trimmed = scannedCode.trim();
    const parsed = parseSmartShareInput(trimmed);

    if (parsed && (parsed.clinicEzId || parsed.code) && !parsed.token) {
      setMode('code');
      const nextId = parsed.clinicEzId ?? clinicEzId;
      const nextCode = parsed.code ?? code;
      if (parsed.clinicEzId) setClinicEzId(parsed.clinicEzId);
      if (parsed.code) setCode(parsed.code);
      setToken('');
      if (normalizeClinicEzId(nextId) && isAutoVerifyShareCode(nextCode)) {
        notify.info('QR captured — verifying patient…');
        void verifyWithValues({ mode: 'code', clinicEzId: nextId, code: nextCode }, { auto: true });
      } else if (formatAmbiguousShareCodeWarning(nextCode)) {
        notify.warning(formatAmbiguousShareCodeWarning(nextCode)!);
      } else {
        notify.info('Code captured — enter the remaining field to verify.');
      }
      return;
    }

    setMode('token');
    setToken(trimmed);
    if (isAutoVerifyShareToken(trimmed)) {
      notify.info('QR captured — verifying patient…');
      void verifyWithValues({ mode: 'token', token: trimmed }, { auto: true });
    } else {
      setFormError('That QR code is not a valid Clinic EZ patient share code.');
    }
  };

  const openPatient = useCallback(
    (patientId: string) => {
      navigation.dispatch(CommonActions.navigate('Patients', { openPatientId: patientId }));
    },
    [navigation]
  );

  const busy = phase === 'submitting' || phase === 'polling';
  const isVerifiedStep2 = phase === 'done' && status?.status === 'Imported';
  const isDeniedOrFailed = phase === 'done' && Boolean(status) && status?.status !== 'Imported';

  const clinicEzIdValid = useMemo(() => normalizeClinicEzId(clinicEzId) !== null, [clinicEzId]);
  const ambiguousCodeWarning = useMemo(() => formatAmbiguousShareCodeWarning(code), [code]);
  const shareCodeValid = useMemo(() => isAutoVerifyShareCode(code), [code]);
  const canVerify = useMemo(
    () =>
      !busy &&
      (mode === 'code'
        ? clinicEzIdValid && shareCodeValid
        : isAutoVerifyShareToken(token) ||
          Boolean(
            (() => {
              const p = parseSmartShareInput(token);
              return p?.clinicEzId && p?.code && isAutoVerifyShareCode(p.code);
            })()
          )),
    [busy, mode, token, clinicEzIdValid, shareCodeValid]
  );
  const hasAnyInput = Boolean(token.trim() || clinicEzId.trim() || code.trim());

  const idError = formError
    ? formError.includes('Clinic EZ ID')
      ? formError.includes('one-time code')
        ? 'Clinic EZ ID is required'
        : formError
      : undefined
    : undefined;

  const codeError = formError
    ? formError.includes('one-time code')
      ? formError.includes('Clinic EZ ID')
        ? 'One-time code is required'
        : formError
      : formError.includes('code') && !formError.includes('Clinic EZ ID')
        ? formError
        : undefined
    : undefined;

  const generalError = formError && !idError && !codeError ? formError : undefined;

  const pollProgressPercent =
    phase === 'submitting'
      ? 20
      : phase === 'polling'
        ? Math.min(92, Math.max(25, Math.round((elapsedSeconds / POLL_TIMEOUT_SECONDS) * 85) + 15))
        : 100;

  const activeQueueNumber = checkedInTicket?.queueNumber || status?.queueNumber || null;

  const renderStepIndicator = () => (
    <View style={styles.stepperBar} testID="share-import-stepper">
      <View style={styles.stepPill}>
        <View
          style={[
            styles.stepCircle,
            isVerifiedStep2 ? styles.stepCircleDone : styles.stepCircleActive,
          ]}
        >
          {isVerifiedStep2 ? (
            <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.onPrimary} />
          ) : (
            <ThemedText variant="captionBold" color={theme.colors.onPrimary}>
              1
            </ThemedText>
          )}
        </View>
        <View style={styles.stepLabels}>
          <ThemedText
            variant="smallBold"
            color={isVerifiedStep2 ? theme.colors.successText : theme.colors.primary}
          >
            Verify Patient
          </ThemedText>
          {!isCompact ? (
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Scan QR or enter code
            </ThemedText>
          ) : null}
        </View>
      </View>

      <View style={[styles.stepConnector, isVerifiedStep2 && styles.stepConnectorDone]} />

      <View style={styles.stepPill}>
        <View
          style={[
            styles.stepCircle,
            activeQueueNumber
              ? styles.stepCircleDone
              : isVerifiedStep2
                ? styles.stepCircleActive
                : styles.stepCircleIdle,
          ]}
        >
          {activeQueueNumber ? (
            <Icon name="check" size={theme.sizes.iconSm} color={theme.colors.onPrimary} />
          ) : (
            <ThemedText
              variant="captionBold"
              color={isVerifiedStep2 ? theme.colors.onPrimary : theme.colors.textMuted}
            >
              2
            </ThemedText>
          )}
        </View>
        <View style={styles.stepLabels}>
            <ThemedText
              variant="smallBold"
              color={
                activeQueueNumber
                  ? theme.colors.successText
                  : isVerifiedStep2
                    ? theme.colors.primary
                    : theme.colors.textMuted
              }
            >
              Confirm &amp; Continue
            </ThemedText>
            {!isCompact ? (
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Check in or open chart
              </ThemedText>
            ) : null}
          </View>
        </View>
      </View>
    );

    const renderStep1 = () => {
      if (
        phase === 'submitting' ||
        phase === 'polling' ||
        (phase === 'timedOut' && (!status || status.status === 'Pending'))
      ) {
        const timedOut = phase === 'timedOut';
        const remainingSeconds = Math.max(0, POLL_TIMEOUT_SECONDS - elapsedSeconds);
        return (
          <Card style={styles.card} testID="share-import-progress-card">
            <CardHeader
              title={
                phase === 'submitting'
                  ? 'Verifying patient…'
                  : timedOut
                    ? 'Still waiting for patient approval'
                    : 'Waiting for patient approval'
              }
              subtitle={
                timedOut
                  ? 'No response from the patient’s app yet.'
                  : `Checking every 2 seconds · ${remainingSeconds}s left`
              }
              icon={timedOut ? 'hourglass' : 'clock'}
              rightAction={
                !timedOut ? <ActivityIndicator size="small" color={theme.colors.primary} /> : undefined
              }
            />
            <ProgressBar
              progress={pollProgressPercent}
              variant={timedOut ? 'linear' : 'shimmer'}
              color={timedOut ? theme.colors.warning : theme.colors.primary}
              height={6}
            />
            <ThemedText variant="small" color={theme.colors.textSecondary}>
              {timedOut
                ? 'Ask the patient to check their phone or generate a new QR code.'
                : 'Waiting for the patient record to arrive so you can confirm their identity before starting a visit.'}
            </ThemedText>
            {pollError ? (
              <View style={styles.warningNote}>
                <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flexOne}>
                  {pollError} Retrying automatically…
                </ThemedText>
              </View>
            ) : null}
            <View style={styles.actionRow}>
              {timedOut ? (
                <Button title="Keep Waiting" icon="refresh" onPress={() => setPhaseTracked('polling')} />
              ) : null}
              <Button title="Cancel" variant="outline" onPress={reset} />
            </View>
          </Card>
        );
      }

      const deniedDisplay = isDeniedOrFailed && status ? describeShareStatus(status) : null;

      return (
        <>
          {deniedDisplay && status ? (
            <Card style={styles.card} testID="share-import-error-card">
              <CardHeader
                title={deniedDisplay.title}
                icon="alertCircle"
                rightAction={<Badge label={status.status} variant={toneToVariant(deniedDisplay.tone)} />}
              />
              <ThemedText variant="body" color={theme.colors.textSecondary}>
                {deniedDisplay.detail}
              </ThemedText>
              <View style={styles.actionRow}>
                <Button
                  title={mode === 'code' ? 'Try Another Code' : 'Scan Again'}
                  icon={mode === 'code' ? 'refresh' : 'scan'}
                  onPress={reset}
                  testID="retry-after-denied-btn"
                />
                {mode === 'token' ? (
                  <Button
                    title="Use One-Time Code"
                    variant="outline"
                    icon="key"
                    onPress={() => {
                      reset();
                      setMode('code');
                    }}
                    testID="switch-to-code-after-denied-btn"
                  />
                ) : null}
              </View>
            </Card>
          ) : null}

          <Card style={styles.card} testID="share-import-form-card">
            <View style={styles.fieldGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Import Method
              </ThemedText>
              <SegmentedControl
                options={MODE_OPTIONS}
                value={mode}
                onChange={(nextMode) => {
                  clearAutoTimer();
                  setMode(nextMode);
                  setFormError(null);
                }}
              />
            </View>

            {mode === 'token' ? (
              <View style={styles.fieldGroup}>
                <Input
                  label="QR Code or Share Link"
                  required
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Scan QR or paste share link"
                  helperText="Verifies automatically when a valid QR code or share link is scanned or pasted."
                  value={token}
                  onChangeText={handleTokenChange}
                  onSubmitEditing={handleVerify}
                  returnKeyType="go"
                  editable={!busy}
                  error={formError ?? undefined}
                  testID="share-token-input"
                  rightElement={
                    <View style={styles.inlineInputActions}>
                      {token.trim() && !busy ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          icon="close"
                          iconOnly
                          tooltip="Clear"
                          accessibilityLabel="Clear QR or share link"
                          onPress={reset}
                          testID="clear-share-import-btn"
                        />
                      ) : null}
                      <Button
                        variant="ghost"
                        size="xs"
                        icon="camera"
                        iconOnly
                        disabled={busy}
                        tooltip="Open Camera Scanner"
                        accessibilityLabel="Open Camera Scanner"
                        onPress={() => setCameraScannerVisible(true)}
                        testID="open-camera-scanner-btn"
                      />
                    </View>
                  }
                />
                {formError && canVerify ? (
                  <View style={styles.captureActionsRow}>
                    <Button
                      title="Retry"
                      variant="outline"
                      size="sm"
                      icon="refresh"
                      onPress={handleVerify}
                      testID="retry-verify-patient-btn"
                    />
                  </View>
                ) : null}
              </View>
            ) : (
              <View style={styles.fieldGroup}>
                <View style={styles.codePairRow}>
                  <View style={styles.codePairCell}>
                    <Input
                      label="Clinic EZ ID"
                      required
                      autoFocus
                      autoCapitalize="characters"
                      autoCorrect={false}
                      placeholder="CE-ABCD-1234"
                      helperText={clinicEzIdValid ? 'Valid ID format' : 'Format: CE-XXXX-XXXX'}
                      value={clinicEzId}
                      onChangeText={handleClinicEzIdChange}
                      onSubmitEditing={() => {
                        if (codeInputRef.current?.focus) {
                          codeInputRef.current.focus();
                        } else if (shareCodeValid) {
                          handleVerify();
                        }
                      }}
                      returnKeyType="next"
                      editable={!busy}
                      error={idError}
                      testID="share-clinicez-id-input"
                    />
                  </View>
                  <View style={styles.codePairCell}>
                    <Input
                      inputRef={codeInputRef}
                      label="One-Time Code"
                      required
                      autoCapitalize="characters"
                      autoCorrect={false}
                      placeholder="WXYZ-5678"
                      helperText={
                        shareCodeValid ? 'Complete 8-character code' : '8-character code from patient’s app'
                      }
                      value={code}
                      onChangeText={handleCodeChange}
                      onSubmitEditing={handleVerify}
                      returnKeyType="go"
                      editable={!busy}
                      error={codeError ?? ambiguousCodeWarning ?? undefined}
                      testID="share-one-time-code-input"
                    />
                  </View>
                </View>

                <View style={styles.autoHintRow}>
                  <ThemedText variant="caption" color={theme.colors.textMuted} style={styles.flexOne}>
                    Verifies automatically once both fields are complete.
                  </ThemedText>
                  <View style={styles.captureActionsRow}>
                    {hasAnyInput && !busy ? (
                      <Button
                        title="Clear"
                        variant="ghost"
                        size="sm"
                        onPress={reset}
                        testID="clear-share-import-btn"
                      />
                    ) : null}
                    {formError && canVerify ? (
                      <Button
                        title="Retry"
                        variant="outline"
                        size="sm"
                        icon="refresh"
                        onPress={handleVerify}
                        testID="retry-verify-patient-btn"
                      />
                    ) : null}
                  </View>
                </View>
              </View>
            )}

            {generalError ? (
              <View style={styles.errorBanner} testID="share-import-form-error">
                <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flexOne}>
                  {generalError}
                </ThemedText>
              </View>
            ) : null}
          </Card>
        </>
      );
    };

    const renderStep2 = () => {
      if (!status) return null;
      const sharedSections = scopeLabels(status.scopes);
      const expired = isPast(status.expiresAtUtc, Date.now());

      return (
        <>
          {/* Verified Identity Summary Card */}
          <Card style={styles.card} testID="share-import-success-card">
            <CardHeader
              title={status.patientName || 'Verified Patient'}
              subtitle="Confirm this is the right patient before continuing."
              icon="patientVerified"
              rightAction={<Badge label="Verified" variant="success" icon="checkCircle" />}
            />

          <View style={styles.infoGrid}>
            <InfoRow label="Clinic EZ ID" value={status.clinicEzId || '--'} />
            <InfoRow label="Records imported" value={String(status.itemsImported)} />
            <InfoRow label="Access until" value={formatDateTime(status.expiresAtUtc)} />
          </View>

          {expired ? <Badge label="Access has expired" variant="warning" icon="alert" /> : null}

          <View style={styles.fieldGroup}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Shared Records
            </ThemedText>
            {sharedSections.length > 0 ? (
              <View style={styles.chipRow}>
                {sharedSections.map((label) => (
                  <Badge key={label} label={label} variant="primary" size="sm" />
                ))}
              </View>
            ) : (
              <ThemedText variant="small" color={theme.colors.textMuted}>
                No medical sections shared.
              </ThemedText>
            )}
          </View>

          {activeQueueNumber ? (
            <>
              <View style={styles.queueBanner} testID="share-import-queue-banner">
                <Badge label={`Queue ${activeQueueNumber}`} variant="success" icon="ticket" />
                <ThemedText variant="small" color={theme.colors.successText} style={styles.flexOne}>
                  Checked in for today&apos;s visit.
                </ThemedText>
              </View>
              <View style={styles.actionRow}>
                {status.patientId ? (
                  <Button
                    title="Open Patient Chart"
                    icon="patient"
                    onPress={() => openPatient(status.patientId as string)}
                    testID="open-imported-patient-btn"
                  />
                ) : null}
                <Button
                  title="Scan Next Patient"
                  variant="outline"
                  icon="scan"
                  onPress={reset}
                  testID="import-another-btn"
                />
              </View>
            </>
          ) : null}
        </Card>

        {/* Next Action Choice: Continue with Visit OR Just Import */}
        {!activeQueueNumber ? (
          <Card style={styles.card} testID="share-import-step2-visit-card">
            <CardHeader
              title="Continue with a visit?"
              subtitle="Confirm this is the right patient, then check them into today’s queue or finish with just their imported chart."
              icon="ticketPlus"
            />

            <View style={styles.fieldGroup}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Visit Type
              </ThemedText>
              <View style={styles.chipRow}>
                {VISIT_TYPE_OPTIONS.map((opt) => (
                  <Chip
                    key={opt.visitType}
                    label={opt.label}
                    icon={opt.icon}
                    size="md"
                    tone="primary"
                    selected={visitType === opt.visitType}
                    role="radio"
                    accessibilityRole="radio"
                    disabled={checkInFlight.busy}
                    onPress={() => setVisitType(opt.visitType)}
                  />
                ))}
              </View>
            </View>

            <Input
              label="Reason for Visit (Optional)"
              placeholder="e.g. Fever, cough, follow-up, lab review"
              value={chiefComplaint}
              onChangeText={setChiefComplaint}
              editable={!checkInFlight.busy}
              testID="share-chief-complaint-input"
            />

            {checkInError ? (
              <View style={styles.errorBanner} testID="share-checkin-error">
                <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flexOne}>
                  {checkInError}
                </ThemedText>
              </View>
            ) : null}

            <View style={styles.actionRow}>
              <Button
                title={checkInFlight.busy ? 'Checking In…' : 'Continue with Visit'}
                icon="ticketPlus"
                loading={checkInFlight.busy}
                disabled={checkInFlight.busy || !status.patientId}
                onPress={() => void handleContinueWithVisit(false)}
                testID="continue-with-visit-btn"
              />
              {status.patientId ? (
                <Button
                  title="Just Import · Open Chart"
                  variant="outline"
                  icon="patient"
                  disabled={checkInFlight.busy}
                  onPress={() => openPatient(status.patientId as string)}
                  testID="just-import-open-chart-btn"
                />
              ) : null}
              <Button
                title="Scan Another"
                variant="ghost"
                icon="scan"
                disabled={checkInFlight.busy}
                onPress={reset}
                testID="import-another-btn"
              />
            </View>
          </Card>
        ) : null}
      </>
    );
  };

  return (
    <ResponsiveLayout
      headerTitle="Import Patient"
      actions={[
        {
          id: returnTo === 'Tools' ? 'back-to-tools' : 'back-to-patients',
          label: returnTo === 'Tools' ? 'Back to Tools' : 'Back to Patients',
          shortLabel: 'Back',
          icon: 'arrowLeft',
          variant: 'secondary',
          onPress: () => {
            lastAppliedInitialRef.current = null;
            lastAutoAttemptKeyRef.current = null;
            if (returnTo === 'Tools') {
              navigation.dispatch(
                CommonActions.navigate('Tools', { tab: 'operations', tool: 'share-import' })
              );
              return;
            }
            navigation.dispatch(CommonActions.navigate('Patients'));
          },
        },
      ]}
    >
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {!canImport ? (
          <EmptyState
            icon="lock"
            title="Not available for your role"
            description="Importing a patient requires patient editing access. Ask a clinic administrator for help."
          />
        ) : (
          <View style={styles.centeredWorkspace}>
            {renderStepIndicator()}
            {isVerifiedStep2 ? renderStep2() : renderStep1()}
          </View>
        )}
      </ScrollView>

      <CameraQrScannerModal
        visible={cameraScannerVisible}
        title="Scan Patient QR Code"
        subtitle="Align the patient’s QR code inside the frame"
        onScanned={handleCameraScanned}
        onClose={() => setCameraScannerVisible(false)}
        onSwitchToManual={() => {
          clearAutoTimer();
          setMode('code');
          setFormError(null);
        }}
      />
    </ResponsiveLayout>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.surfaceMuted,
  },
  content: {
    padding: theme.spacing.xl,
    gap: theme.spacing.lg,
    width: '100%',
    alignItems: 'center',
  },
  centeredWorkspace: {
    width: '100%',
    maxWidth: 640,
    gap: theme.spacing.lg,
  },
  stepperBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  stepPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  stepCircle: {
    width: 26,
    height: 26,
    borderRadius: theme.radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleActive: {
    backgroundColor: theme.colors.primary,
  },
  stepCircleDone: {
    backgroundColor: theme.colors.success,
  },
  stepCircleIdle: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
  },
  stepLabels: {
    gap: 1,
  },
  stepConnector: {
    flex: 1,
    height: 2,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.border,
  },
  stepConnectorDone: {
    backgroundColor: theme.colors.success,
  },
  card: {
    gap: theme.spacing.lg,
  },
  fieldGroup: {
    gap: theme.spacing.sm,
  },
  captureActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  inlineInputActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  autoHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  codePairRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
  },
  codePairCell: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 220,
    minWidth: 200,
  },
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  warningNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    backgroundColor: theme.colors.warningBg,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
    backgroundColor: theme.colors.emergencyBg,
  },
  queueBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.successBorder,
    backgroundColor: theme.colors.successBg,
  },
  infoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  infoRow: {
    minWidth: 140,
    flex: 1,
    gap: theme.spacing.xs,
  },
});
