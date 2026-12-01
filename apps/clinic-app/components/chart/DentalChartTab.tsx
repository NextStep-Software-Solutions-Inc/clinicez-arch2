import React, { useState, useMemo, useEffect, useRef } from 'react';
import { View, StyleSheet, ScrollView, Pressable, Platform, Animated } from 'react-native';
import { theme } from '../../constants/theme';
import { prefersReducedMotion, motionDurations } from '../../constants/motion';
import { useBreakpoint } from '../../utils/useBreakpoint';
import { CollapsibleSection, ensureChartMotionStyles } from './chartMotion';
import {
  ThemedText,
  Badge,
  EmptyState,
  Button,
  Card,
  CardHeader,
  Input,
  StatCard,
  Tabs,
} from '../ui';
import MarkdownText from '../ui/MarkdownText';
import {
  clinicService,
  formatClinicDate,
  type ClinicPatient,
  type PatientChart,
  type ClinicalProcedureRecord,
} from '../../services/clinicService';
import {
  ToothSurfaceDiagram,
  DentalToothRecord,
  ToothStatus,
  ToothSurfaceCode,
  getToothStatusLabel,
  sortToothSurfaces,
  getToothDescription,
  normalizeTeethToMultiRecord,
  resolveToothEffectiveState,
  voidConditionOnTooth,
  getDominantToothStatus,
  getConditionDotColor,
  calculateDmftMetrics,
  ADULT_UPPER_RIGHT,
  ADULT_UPPER_LEFT,
  ADULT_LOWER_RIGHT,
  ADULT_LOWER_LEFT,
  CHILD_UPPER_RIGHT,
  CHILD_UPPER_LEFT,
  CHILD_LOWER_RIGHT,
  CHILD_LOWER_LEFT,
} from '../dental';

export interface DentalChartTabProps {
  patient?: ClinicPatient | null;
  patientId?: string;
  chart?: PatientChart | null;
  focusToothNumber?: number;
  onOrderProcedure?: (toothNumber: number, toothSurface?: string) => void;
  onVoidCondition?: (toothNumber: number, recordId: string, reason?: string) => void | Promise<void>;
  onRemoveCondition?: (toothNumber: number, conditionIdOrStatus: string) => void;
  onRefreshChart?: () => void;
  testID?: string;
}

type DentitionMode = 'Adult' | 'Child';

const DENTITION_OPTIONS = [
  { value: 'Adult' as DentitionMode, label: 'Adult (11–48)' },
  { value: 'Child' as DentitionMode, label: 'Child (51–85)' },
];

export function getPlainEnglishToothName(toothNumber: number): string {
  return getToothDescription(toothNumber);
}

export function getStatusBadgeVariant(
  status?: ToothStatus | string
): 'success' | 'emergency' | 'info' | 'neutral' | 'warning' | 'purple' {
  switch (status) {
    case 'Healthy':
    case 'Sealant':
      return 'success';
    case 'Decayed':
    case 'ForExtraction':
      return 'emergency';
    case 'Fractured':
    case 'Impacted':
      return 'warning';
    case 'Filled':
    case 'Implant':
      return 'info';
    case 'Missing':
      return 'neutral';
    case 'Crowned':
    case 'RootCanal':
      return 'purple';
    default:
      return 'neutral';
  }
}

export function getToothStatusColor(status?: ToothStatus | string): {
  bg: string;
  border: string;
  text: string;
} {
  switch (status) {
    case 'Decayed':
      return {
        bg: theme.colors.emergencyBg,
        border: theme.colors.emergencyBorder,
        text: theme.colors.emergencyText,
      };
    case 'Fractured':
      return {
        bg: theme.colors.urgentBg,
        border: theme.colors.urgentBorder,
        text: theme.colors.urgentText,
      };
    case 'Filled':
      return {
        bg: theme.colors.infoBg,
        border: theme.colors.infoBorder,
        text: theme.colors.infoText,
      };
    case 'Sealant':
      return {
        bg: theme.colors.routineBg,
        border: theme.colors.routineBorder,
        text: theme.colors.routineText,
      };
    case 'Implant':
      return {
        bg: theme.colors.primaryLight,
        border: theme.colors.primaryBorder,
        text: theme.colors.primaryDark,
      };
    case 'Impacted':
      return {
        bg: theme.colors.warningBg,
        border: theme.colors.warningBorder,
        text: theme.colors.warningText,
      };
    case 'Missing':
      return {
        bg: theme.colors.surfaceSubtle,
        border: theme.colors.borderDark,
        text: theme.colors.textMuted,
      };
    case 'Crowned':
    case 'RootCanal':
      return {
        bg: theme.colors.purpleBg,
        border: theme.colors.purpleBorder,
        text: theme.colors.purpleText,
      };
    case 'ForExtraction':
      return {
        bg: theme.colors.emergencySubtle,
        border: theme.colors.emergencyBorder,
        text: theme.colors.emergencyText,
      };
    case 'Healthy':
    default:
      return {
        bg: theme.colors.surface,
        border: theme.colors.border,
        text: theme.colors.text,
      };
  }
}

function formatRecordedDate(dateStr?: string | null): string {
  if (!dateStr) return 'Just now';
  return formatClinicDate(dateStr, { fallback: dateStr });
}

export default function DentalChartTab({
  patient,
  patientId,
  chart,
  focusToothNumber,
  onOrderProcedure,
  onVoidCondition,
  onRemoveCondition,
  onRefreshChart,
  testID = 'dental-chart-tab',
}: DentalChartTabProps) {
  const { width: viewportWidth, isCompact } = useBreakpoint();
  const isTabletOdontogram = !isCompact && viewportWidth < 1024;
  const toothDiagramSize = isTabletOdontogram ? 22 : 28;

  useEffect(() => {
    ensureChartMotionStyles();
  }, []);

  const [dentitionMode, setDentitionMode] = useState<DentitionMode>(() => {
    if (focusToothNumber && focusToothNumber >= 51 && focusToothNumber <= 85) {
      return 'Child';
    }
    return 'Adult';
  });
  const [displayedDentition, setDisplayedDentition] = useState<DentitionMode>(dentitionMode);
  const displayedDentitionRef = useRef<DentitionMode>(dentitionMode);
  const [dentitionPhase, setDentitionPhase] = useState<
    'idle' | 'exiting-left' | 'exiting-right' | 'entering-left' | 'entering-right'
  >('idle');
  const nativeDentitionOpacity = useRef(new Animated.Value(1)).current;
  const nativeDentitionTranslateX = useRef(new Animated.Value(0)).current;

  // Smooth directional slide + fade when switching between Adult (11–48) and Child (51–85)
  useEffect(() => {
    if (dentitionMode === displayedDentitionRef.current) {
      setDentitionPhase('idle');
      return;
    }

    const goingToChild = dentitionMode === 'Child';
    const reduced = prefersReducedMotion();

    if (reduced) {
      displayedDentitionRef.current = dentitionMode;
      setDisplayedDentition(dentitionMode);
      setDentitionPhase('idle');
      return;
    }

    if (Platform.OS === 'web') {
      setDentitionPhase(goingToChild ? 'exiting-left' : 'exiting-right');
      let raf1 = 0;
      let raf2 = 0;

      const swapTimer = setTimeout(() => {
        displayedDentitionRef.current = dentitionMode;
        setDisplayedDentition(dentitionMode);
        setDentitionPhase(goingToChild ? 'entering-right' : 'entering-left');

        if (typeof requestAnimationFrame === 'function') {
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              setDentitionPhase('idle');
            });
          });
        } else {
          setDentitionPhase('idle');
        }
      }, 115);

  return () => {
        clearTimeout(swapTimer);
        if (typeof cancelAnimationFrame === 'function') {
          if (raf1) cancelAnimationFrame(raf1);
          if (raf2) cancelAnimationFrame(raf2);
        }
      };
    }

    // Native iOS / Android directional slide + fade
    if (typeof Animated.parallel === 'function' && typeof Animated.timing === 'function') {
      const exitX = goingToChild ? -16 : 16;
      const enterX = goingToChild ? 16 : -16;
      Animated.parallel([
        Animated.timing(nativeDentitionOpacity, {
          toValue: 0,
          duration: motionDurations.fast,
          useNativeDriver: true,
        }),
        Animated.timing(nativeDentitionTranslateX, {
          toValue: exitX,
          duration: motionDurations.fast,
          useNativeDriver: true,
        }),
      ]).start(() => {
        displayedDentitionRef.current = dentitionMode;
        setDisplayedDentition(dentitionMode);
        nativeDentitionTranslateX.setValue(enterX);
        Animated.parallel([
          Animated.timing(nativeDentitionOpacity, {
            toValue: 1,
            duration: motionDurations.base,
            useNativeDriver: true,
          }),
          Animated.timing(nativeDentitionTranslateX, {
            toValue: 0,
            duration: motionDurations.base,
            useNativeDriver: true,
          }),
        ]).start();
      });
    } else {
      displayedDentitionRef.current = dentitionMode;
      setDisplayedDentition(dentitionMode);
    }
  }, [dentitionMode, nativeDentitionOpacity, nativeDentitionTranslateX]);

  const [selectedToothNumber, setSelectedToothNumber] = useState<number | null>(
    focusToothNumber ?? null
  );
  // Keeps the outgoing tooth mounted while smoothly exiting or cross-fading to another tooth
  const [displayedToothNumber, setDisplayedToothNumber] = useState<number | null>(
    focusToothNumber ?? null
  );
  const displayedToothRef = useRef<number | null>(focusToothNumber ?? null);
  const [inspectorPhase, setInspectorPhase] = useState<'idle' | 'exiting' | 'entering'>('idle');
  const inspectorOuterRef = useRef<any>(null);
  const inspectorInnerRef = useRef<any>(null);
  const nativeStageOpacity = useRef(new Animated.Value(1)).current;
  const [localTeethOverride, setLocalTeethOverride] = useState<Record<number, DentalToothRecord[]> | null>(null);
  const [voidReasonInput, setVoidReasonInput] = useState<string>('');

  // Auto-switch dentition and select tooth if focusToothNumber changes
  useEffect(() => {
    if (focusToothNumber) {
      if (focusToothNumber >= 51 && focusToothNumber <= 85) {
        setDentitionMode('Child');
      } else {
        setDentitionMode('Adult');
      }
      setSelectedToothNumber(focusToothNumber);
    }
  }, [focusToothNumber]);

  // Smoothly orchestrate Tooth Inspector entrance, tooth-to-tooth crossfade (+ height tween), and exit.
  // Uses displayedToothRef (not displayedToothNumber in deps) so updating displayedToothNumber mid-transition
  // never triggers effect cleanup and cancels the entering RAF / height-settle sequence.
  useEffect(() => {
    const prevDisplayed = displayedToothRef.current;
    if (selectedToothNumber === prevDisplayed) {
      setInspectorPhase('idle');
      return;
    }

    const reduced = prefersReducedMotion();

    // Case 1: Entrance from empty state (null -> tooth)
    if (prevDisplayed === null && selectedToothNumber !== null) {
      displayedToothRef.current = selectedToothNumber;
      setDisplayedToothNumber(selectedToothNumber);
      setInspectorPhase('idle');
      return;
    }

    // Case 2: Exit back to empty state (tooth -> null)
    if (selectedToothNumber === null) {
      if (reduced) {
        displayedToothRef.current = null;
        setDisplayedToothNumber(null);
        setInspectorPhase('idle');
        return;
      }
      const exitTimer = setTimeout(() => {
        displayedToothRef.current = null;
        setDisplayedToothNumber(null);
        setInspectorPhase('idle');
      }, 240);
  return () => clearTimeout(exitTimer);
    }

    // Case 3: Switching directly from Tooth A -> Tooth B inside persistent Card shell
    if (reduced) {
      displayedToothRef.current = selectedToothNumber;
      setDisplayedToothNumber(selectedToothNumber);
      setInspectorPhase('idle');
      return;
    }

    if (Platform.OS === 'web') {
      const outerEl = inspectorOuterRef.current as HTMLElement | null;
      const innerEl = inspectorInnerRef.current as HTMLElement | null;
      const startHeight =
        innerEl && typeof innerEl.getBoundingClientRect === 'function'
          ? innerEl.getBoundingClientRect().height
          : 0;

      if (outerEl && startHeight > 0) {
        outerEl.style.transition = 'none';
        outerEl.style.height = `${startHeight}px`;
        outerEl.style.overflow = 'hidden';
      }

      setInspectorPhase('exiting');
      let raf1 = 0;
      let raf2 = 0;
      let settleTimer: ReturnType<typeof setTimeout> | null = null;

      const swapTimer = setTimeout(() => {
        displayedToothRef.current = selectedToothNumber;
        setDisplayedToothNumber(selectedToothNumber);
        setInspectorPhase('entering');

        if (typeof requestAnimationFrame === 'function') {
          raf1 = requestAnimationFrame(() => {
            const currentInner = inspectorInnerRef.current as HTMLElement | null;
            const currentOuter = inspectorOuterRef.current as HTMLElement | null;
            const nextHeight =
              currentInner && typeof currentInner.getBoundingClientRect === 'function'
                ? currentInner.getBoundingClientRect().height
                : 0;
            if (currentOuter && nextHeight > 0) {
              currentOuter.style.transition = 'height 220ms cubic-bezier(0.22, 1, 0.36, 1)';
              currentOuter.style.height = `${nextHeight}px`;
            }
            raf2 = requestAnimationFrame(() => {
              setInspectorPhase('idle');
            });
            settleTimer = setTimeout(() => {
              const latestOuter = inspectorOuterRef.current as HTMLElement | null;
              if (latestOuter) {
                latestOuter.style.transition = '';
                latestOuter.style.height = '';
                latestOuter.style.overflow = '';
              }
            }, 240);
          });
        } else {
          setInspectorPhase('idle');
          if (outerEl) {
            outerEl.style.transition = '';
            outerEl.style.height = '';
            outerEl.style.overflow = '';
          }
        }
      }, 115);

  return () => {
        clearTimeout(swapTimer);
        if (settleTimer) clearTimeout(settleTimer);
        if (typeof cancelAnimationFrame === 'function') {
          if (raf1) cancelAnimationFrame(raf1);
          if (raf2) cancelAnimationFrame(raf2);
        }
        const latestOuter = inspectorOuterRef.current as HTMLElement | null;
        if (latestOuter) {
          latestOuter.style.transition = '';
          latestOuter.style.height = '';
          latestOuter.style.overflow = '';
        }
      };
    }

    // Native iOS / Android crossfade
    if (typeof Animated.timing === 'function') {
      Animated.timing(nativeStageOpacity, {
        toValue: 0,
        duration: motionDurations.fast,
        useNativeDriver: true,
      }).start(() => {
        displayedToothRef.current = selectedToothNumber;
        setDisplayedToothNumber(selectedToothNumber);
        Animated.timing(nativeStageOpacity, {
          toValue: 1,
          duration: motionDurations.base,
          useNativeDriver: true,
        }).start();
      });
    } else {
      displayedToothRef.current = selectedToothNumber;
      setDisplayedToothNumber(selectedToothNumber);
    }
  }, [selectedToothNumber, nativeStageOpacity]);

  const inspectorToothNumber = displayedToothNumber;

  const propMultiTeethMap = useMemo<Record<number, DentalToothRecord[]>>(() => {
    const teethList: DentalToothRecord[] =
      chart?.dentalTeeth || chart?.dentalChart?.teeth || [];
    const normalized = normalizeTeethToMultiRecord(teethList);
    for (const numStr of Object.keys(normalized)) {
      const num = Number(numStr);
      normalized[num] = resolveToothEffectiveState(normalized[num]).allRecords;
    }
    return normalized;
  }, [chart?.dentalTeeth, chart?.dentalChart?.teeth]);

  useEffect(() => {
    setLocalTeethOverride(null);
  }, [propMultiTeethMap]);

  // Aggregate tooth records from chart into multi-condition records
  const multiTeethMap = localTeethOverride ?? propMultiTeethMap;

  // Backward-compatible single-record map for primary record access
  const teethMap = useMemo<Record<number, DentalToothRecord>>(() => {
    const map: Record<number, DentalToothRecord> = {};
    for (const [numStr, recs] of Object.entries(multiTeethMap)) {
      const num = Number(numStr);
      const activeNonVoided = recs.filter((r) => !r.isVoided && r.isCurrent !== false);
      map[num] = activeNonVoided[activeNonVoided.length - 1] || recs[recs.length - 1] || {
        id: `rec-${num}`,
        toothNumber: num,
        status: 'Healthy',
        surface: '',
        notes: '',
        createdAt: new Date().toISOString(),
      };
    }
    return map;
  }, [multiTeethMap]);

  // Compute DMFT metrics counting distinct teeth
  const summary = useMemo(() => {
    return calculateDmftMetrics(multiTeethMap);
  }, [multiTeethMap]);

  // Selected tooth details (anchored to inspectorToothNumber so outgoing tooth stays populated during exit)
  const selectedToothRecords = useMemo<DentalToothRecord[]>(() => {
    if (!inspectorToothNumber) return [];
    return multiTeethMap[inspectorToothNumber] || [];
  }, [multiTeethMap, inspectorToothNumber]);

  const selectedToothRecord = useMemo<DentalToothRecord | null>(() => {
    if (!inspectorToothNumber) return null;
    const currentNonHealthy = selectedToothRecords.filter(
      (r) => !r.isVoided && r.status !== 'Healthy' && r.isCurrent !== false
    );
    if (currentNonHealthy.length > 0) return currentNonHealthy[currentNonHealthy.length - 1];
    const currentAny = selectedToothRecords.filter((r) => !r.isVoided && r.isCurrent !== false);
    if (currentAny.length > 0) return currentAny[currentAny.length - 1];
    return {
      id: `rec-${inspectorToothNumber}`,
      toothNumber: inspectorToothNumber,
      status: 'Healthy',
      surface: '',
      notes: '',
      createdAt: new Date().toISOString(),
    };
  }, [selectedToothRecords, inspectorToothNumber]);

  const handleVoidCondition = async (toothNumber: number, recordIdOrStatus: string) => {
    const currentRecs = multiTeethMap[toothNumber] || [];
    const reason = voidReasonInput.trim() || 'Voided in patient dental chart';
    const nextRecs = voidConditionOnTooth(currentRecs, recordIdOrStatus, {
      voidReason: reason,
    });
    setLocalTeethOverride({
      ...multiTeethMap,
      [toothNumber]: nextRecs,
    });
    setVoidReasonInput('');

    if (onVoidCondition) {
      await onVoidCondition(toothNumber, recordIdOrStatus, reason);
    } else if (onRemoveCondition) {
      onRemoveCondition(toothNumber, recordIdOrStatus);
    } else {
      const resolvedPatientId = patientId || patient?.id || chart?.patientId;
      if (resolvedPatientId) {
        await clinicService.voidDentalToothRecord(resolvedPatientId, recordIdOrStatus, reason);
        onRefreshChart?.();
      }
    }
  };

  // Procedures history for the inspected tooth
  const toothProcedures = useMemo<ClinicalProcedureRecord[]>(() => {
    if (!inspectorToothNumber) return [];
    const rawProcs: ClinicalProcedureRecord[] = [
      ...(chart?.dentalProcedures || []),
      ...(chart?.proceduresHistory || []),
    ];
    const seen = new Set<string>();
    const unique: ClinicalProcedureRecord[] = [];
    for (const p of rawProcs) {
      if (p.toothNumber !== inspectorToothNumber) continue;
      const key = p.id || `${p.procedureName}-${p.scheduledAt || ''}-${p.performedAt || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(p);
      }
    }
    return unique;
  }, [chart?.proceduresHistory, chart?.dentalProcedures, inspectorToothNumber]);

  const upperRight = displayedDentition === 'Adult' ? ADULT_UPPER_RIGHT : CHILD_UPPER_RIGHT;
  const upperLeft = displayedDentition === 'Adult' ? ADULT_UPPER_LEFT : CHILD_UPPER_LEFT;
  const lowerRight = displayedDentition === 'Adult' ? ADULT_LOWER_RIGHT : CHILD_LOWER_RIGHT;
  const lowerLeft = displayedDentition === 'Adult' ? ADULT_LOWER_LEFT : CHILD_LOWER_LEFT;

  const renderToothCell = (toothNum: number) => {
    const records = multiTeethMap[toothNum] || [];
    const activeRecords = records.filter((r) => !r.isVoided && r.isCurrent !== false);
    const status = getDominantToothStatus(activeRecords);
    const isSelected = selectedToothNumber === toothNum;
    const colors = getToothStatusColor(status);

    const nonHealthyStatuses = Array.from(
      new Set(activeRecords.filter((r) => r.status !== 'Healthy').map((r) => r.status))
    );

  return (
      <Pressable
        key={toothNum}
        testID={`tooth-cell-${toothNum}`}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        accessibilityLabel={`Tooth ${toothNum}, status ${status}`}
        onPress={() => setSelectedToothNumber((prev) => (prev === toothNum ? null : toothNum))}
        {...(Platform.OS === 'web'
          ? ({
              dataSet: {
                chartToothCell: 'true',
                selected: isSelected ? 'true' : 'false',
              },
            } as Record<string, unknown>)
          : null)}
        style={[
          styles.toothCell,
          isTabletOdontogram && styles.toothCellTablet,
          {
            backgroundColor: isSelected
              ? theme.colors.primarySubtle
              : status === 'Missing'
                ? theme.colors.surfaceSubtle
                : theme.colors.surface,
            borderColor: isSelected ? theme.colors.primaryDark : colors.border,
          },
          isSelected && styles.toothCellSelected,
        ]}
      >
        <ThemedText
          variant="captionBold"
          color={isSelected ? theme.colors.primaryDark : colors.text}
        >
          {toothNum}
        </ThemedText>

        {/* 5-Surface Trapezoid Diagram on Tooth Cell */}
        <ToothSurfaceDiagram
          toothNumber={toothNum}
          conditions={activeRecords}
          size={toothDiagramSize}
          showLabels={false}
          testID={`cell-diagram-${toothNum}`}
        />

        {/* Multi-Condition Colored Dots */}
        {nonHealthyStatuses.length > 0 ? (
          <View style={styles.multiConditionDots} testID={`multi-dots-${toothNum}`}>
            {nonHealthyStatuses.map((st) => (
              <View
                key={st}
                style={[styles.conditionDot, { backgroundColor: getConditionDotColor(st) }]}
                testID={`dot-${st.toLowerCase()}-${toothNum}`}
              />
            ))}
          </View>
        ) : null}
      </Pressable>
    );
  };

  const activeConditions = selectedToothRecords.filter(
    (r) => !r.isVoided && r.status !== 'Healthy' && r.isCurrent !== false
  );
  const historicalConditions = selectedToothRecords.filter(
    (r) => !r.isVoided && r.status !== 'Healthy' && r.isCurrent === false
  );
  const voidedConditions = selectedToothRecords.filter(
    (r) => r.isVoided === true && r.status !== 'Healthy'
  );
  const canVoidRecords = Boolean(
    onVoidCondition || onRemoveCondition || patientId || patient?.id || chart?.patientId
  );

  const inspectorBody = inspectorToothNumber ? (
    <>
      <CardHeader
        title={`Tooth #${inspectorToothNumber}`}
        subtitle={getPlainEnglishToothName(inspectorToothNumber)}
        rightAction={
          <View style={styles.inspectorHeaderActions}>
            <Badge
              label={getToothStatusLabel(selectedToothRecord?.status || 'Healthy')}
              variant={getStatusBadgeVariant(selectedToothRecord?.status)}
            />
            {onOrderProcedure ? (
              <Button
                title="Order Procedure"
                variant="primary"
                size="sm"
                icon="plus"
                onPress={() =>
                  onOrderProcedure(
                    inspectorToothNumber,
                    selectedToothRecord?.surface || undefined
                  )
                }
              />
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              icon="close"
              iconOnly
              accessibilityLabel="Close tooth inspector"
              testID="close-tooth-inspector-btn"
              onPress={() => setSelectedToothNumber(null)}
            />
          </View>
        }
      />

      <View style={styles.inspectorContent}>
        {/* Visual 5-Surface Diagram */}
        <View style={styles.inspectorDiagramWrapper}>
          <ToothSurfaceDiagram
            toothNumber={inspectorToothNumber}
            conditions={activeConditions}
            size={80}
            showLabels={true}
            testID="tab-inspector-surface-diagram"
          />
        </View>

        {/* Recorded Conditions on Tooth #XX List (Current Active Status) */}
        <View style={styles.conditionsSection} testID="tab-recorded-conditions-list">
          <View style={styles.conditionsSectionHeader}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              RECORDED CONDITIONS ON TOOTH #{inspectorToothNumber} ({activeConditions.length})
            </ThemedText>
            {canVoidRecords && (activeConditions.length > 0 || historicalConditions.length > 0) ? (
              <Input
                value={voidReasonInput}
                onChangeText={setVoidReasonInput}
                placeholder="Optional void reason..."
                containerStyle={styles.voidReasonInputContainer}
                inputStyle={styles.voidReasonInputText}
                testID="tab-void-reason-input"
              />
            ) : null}
          </View>
          {activeConditions.length === 0 ? (
            <View style={styles.healthyBox}>
              <ThemedText variant="small" color={theme.colors.successText}>
                Healthy — No abnormal conditions or restorations recorded.
              </ThemedText>
            </View>
          ) : (
            <View style={styles.conditionsList}>
              {[...activeConditions].reverse().map((cond, idx) => {
                const origSurf = cond.surface ? sortToothSurfaces(cond.surface) : '';
                const actSurf =
                  cond.activeSurface !== undefined && cond.activeSurface !== null
                    ? sortToothSurfaces(cond.activeSurface)
                    : origSurf;
                const hasPartialDiff = Boolean(origSurf && actSurf && origSurf !== actSurf);
                const recKey = cond.id || cond.status.toLowerCase();

  return (
                  <View
                    key={cond.id || `${cond.status}-${idx}`}
                    style={styles.conditionCard}
                    testID={`tab-condition-${recKey}`}
                  >
                    <View style={styles.conditionHeader}>
                      <View style={styles.conditionBadgeRow}>
                        <Badge
                          label={getToothStatusLabel(cond.status)}
                          variant={getStatusBadgeVariant(cond.status)}
                          size="sm"
                        />
                        <Badge
                          label="Current"
                          variant="success"
                          size="sm"
                        />
                        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                          {actSurf ? `Surfaces: ${actSurf}` : 'Full Tooth / Intact'}
                        </ThemedText>
                        {hasPartialDiff ? (
                          <ThemedText variant="smallBold" color={theme.colors.primaryDark}>
                            {`• Originally: ${origSurf}`}
                          </ThemedText>
                        ) : null}
                      </View>
                      {canVoidRecords ? (
                        <Button
                          variant="dangerGhost"
                          size="xs"
                          icon="close"
                          title="Void"
                          accessibilityLabel={`Void ${cond.status} on Tooth #${inspectorToothNumber}`}
                          testID={`tab-void-condition-${recKey}`}
                          onPress={() => handleVoidCondition(inspectorToothNumber, cond.id || cond.status)}
                        />
                      ) : null}
                    </View>

                    {cond.notes ? (
                      <ThemedText variant="small" color={theme.colors.text} style={styles.conditionNotes}>
                        {cond.notes}
                      </ThemedText>
                    ) : null}

                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Recorded: {formatRecordedDate(cond.createdAt)} • By: {cond.recordedBy || 'Attending Clinician'}
                    </ThemedText>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Historical Conditions (Previous Encounters) — Left Screen Longitudinal Stack */}
        <View style={styles.conditionsSection} testID="tab-historical-conditions-list">
          <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
            HISTORICAL CONDITIONS (PREVIOUS ENCOUNTERS) ({historicalConditions.length})
          </ThemedText>
          {historicalConditions.length === 0 ? (
            <View style={styles.emptyTimelineBox}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                No previous encounter history for this tooth.
              </ThemedText>
            </View>
          ) : (
            <View style={styles.conditionsList}>
              {[...historicalConditions].reverse().map((cond, idx) => {
                const origSurf = cond.surface ? sortToothSurfaces(cond.surface) : '';
                const recKey = cond.id || cond.status.toLowerCase();
  return (
                  <View
                    key={cond.id || `hist-${cond.status}-${idx}`}
                    style={[styles.conditionCard, styles.conditionCardHistorical]}
                    testID={`tab-historical-condition-${recKey}`}
                  >
                    <View style={styles.conditionHeader}>
                      <View style={styles.conditionBadgeRow}>
                        <Badge
                          label={getToothStatusLabel(cond.status)}
                          variant={getStatusBadgeVariant(cond.status)}
                          size="sm"
                        />
                        <Badge
                          label="Historical"
                          variant="neutral"
                          size="sm"
                        />
                        <ThemedText variant="smallBold" color={theme.colors.textSecondary}>
                          {origSurf ? `Surfaces: ${origSurf}` : 'Full Tooth / Intact'}
                        </ThemedText>
                      </View>
                      {canVoidRecords ? (
                        <Button
                          variant="dangerGhost"
                          size="xs"
                          icon="close"
                          title="Void"
                          accessibilityLabel={`Void historical ${cond.status} on Tooth #${inspectorToothNumber}`}
                          testID={`tab-void-condition-${recKey}`}
                          onPress={() => handleVoidCondition(inspectorToothNumber, cond.id || cond.status)}
                        />
                      ) : null}
                    </View>

                    {cond.notes ? (
                      <ThemedText variant="small" color={theme.colors.text} style={styles.conditionNotes}>
                        {cond.notes}
                      </ThemedText>
                    ) : null}

                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Recorded: {formatRecordedDate(cond.createdAt)} • By: {cond.recordedBy || 'Attending Clinician'}
                      {cond.supersededAt ? ` • Superseded: ${formatRecordedDate(cond.supersededAt)}` : ''}
                    </ThemedText>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Voided Conditions Audit Trail */}
        {voidedConditions.length > 0 ? (
          <View style={styles.conditionsSection} testID="tab-voided-conditions-list">
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              VOIDED ENTRIES (AUDIT TRAIL) ({voidedConditions.length})
            </ThemedText>
            <View style={styles.conditionsList}>
              {[...voidedConditions].reverse().map((cond, idx) => {
                const origSurf = cond.surface ? sortToothSurfaces(cond.surface) : '';
                const recKey = cond.id || cond.status.toLowerCase();
  return (
                  <View
                    key={cond.id || `void-${cond.status}-${idx}`}
                    style={[styles.conditionCard, styles.conditionCardVoided]}
                    testID={`tab-voided-condition-${recKey}`}
                  >
                    <View style={styles.conditionHeader}>
                      <View style={styles.conditionBadgeRow}>
                        <Badge
                          label={getToothStatusLabel(cond.status)}
                          variant="neutral"
                          size="sm"
                        />
                        <Badge
                          label="Voided"
                          variant="emergency"
                          size="sm"
                        />
                        <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                          {origSurf ? `Surfaces: ${origSurf}` : 'Full Tooth / Intact'}
                        </ThemedText>
                      </View>
                    </View>

                    {cond.notes ? (
                      <ThemedText variant="small" color={theme.colors.textMuted} style={styles.conditionNotes}>
                        {cond.notes}
                      </ThemedText>
                    ) : null}

                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Recorded: {formatRecordedDate(cond.createdAt)} • Voided: {formatRecordedDate(cond.voidedAt)} • By: {cond.voidedBy || 'Attending Clinician'}
                      {cond.voidReason ? ` • Reason: ${cond.voidReason}` : ''}
                    </ThemedText>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Tooth Findings & Surfaces Details (Preserved for tests) */}
        <View style={styles.detailRow}>
          <View style={styles.detailCol}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              AFFECTED SURFACES
            </ThemedText>
            <ThemedText variant="body" color={theme.colors.text}>
              {selectedToothRecord?.surface
                ? sortToothSurfaces(selectedToothRecord.surface)
                : 'None / Intact'}
            </ThemedText>
          </View>

          <View style={styles.detailCol}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              CLINICAL NOTES
            </ThemedText>
            <MarkdownText size="small" compact emptyText="No remarks recorded.">
              {selectedToothRecord?.notes}
            </MarkdownText>
          </View>
        </View>

        {/* Tooth Procedure History Timeline */}
        <View style={styles.procedureTimelineSection}>
          <ThemedText variant="captionBold" color={theme.colors.textSecondary} style={styles.timelineTitle}>
            PROCEDURE HISTORY FOR TOOTH #{inspectorToothNumber} ({toothProcedures.length})
          </ThemedText>

          {toothProcedures.length === 0 ? (
            <View style={styles.emptyTimelineBox}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                No clinical procedures on record for this tooth.
              </ThemedText>
            </View>
          ) : (
            <View style={styles.timelineList}>
              {toothProcedures.map((proc, index) => (
                <View key={proc.id || index} style={styles.timelineItem}>
                  <View style={styles.timelineLeftBar}>
                    <View style={styles.timelineDot} />
                    {index < toothProcedures.length - 1 && <View style={styles.timelineLine} />}
                  </View>
                  <View style={styles.timelineBody}>
                    <View style={styles.timelineHeader}>
                      <ThemedText variant="bodyBold" color={theme.colors.text}>
                        {proc.procedureName}
                      </ThemedText>
                      <Badge
                        label={proc.status || 'Completed'}
                        variant={proc.status === 'Completed' ? 'success' : 'neutral'}
                        size="sm"
                      />
                    </View>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      {proc.performedAt || proc.scheduledAt
                        ? formatClinicDate(proc.performedAt || proc.scheduledAt)
                        : 'Date recorded'}
                      {proc.orderedByDoctorName ? ` • Provider: ${proc.orderedByDoctorName}` : ''}
                    </ThemedText>
                    {proc.clinicalNotes ? (
                      <MarkdownText size="small" compact style={styles.procNotes}>
                        {proc.clinicalNotes}
                      </MarkdownText>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </View>
    </>
  ) : null;

  const odontogramGridContent = (
    <>
      {/* Maxillary Arch (Upper) */}
      <View style={styles.archContainer}>
        <View style={[styles.archRow, isTabletOdontogram && styles.archRowTablet]}>
          {/* Upper Right Quadrant */}
          <View style={styles.quadrantCol}>
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.quadrantLabel}>
              {displayedDentition === 'Adult' ? 'Q1 • Upper Right' : 'Q5 • Upper Right'}
            </ThemedText>
            <View style={[styles.teethRow, isTabletOdontogram && styles.teethRowTablet]}>
              {upperRight.map((t) => renderToothCell(t))}
            </View>
          </View>

          {/* Arch Midline Divider */}
          <View style={[styles.midline, isTabletOdontogram && styles.midlineTablet]} />

          {/* Upper Left Quadrant */}
          <View style={styles.quadrantCol}>
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.quadrantLabel}>
              {displayedDentition === 'Adult' ? 'Q2 • Upper Left' : 'Q6 • Upper Left'}
            </ThemedText>
            <View style={[styles.teethRow, isTabletOdontogram && styles.teethRowTablet]}>
              {upperLeft.map((t) => renderToothCell(t))}
            </View>
          </View>
        </View>
      </View>

      {/* Horizontal Occlusal Plane Separator */}
      <View style={styles.occlusalPlane} />

      {/* Mandibular Arch (Lower) */}
      <View style={styles.archContainer}>
        <View style={[styles.archRow, isTabletOdontogram && styles.archRowTablet]}>
          {/* Lower Right Quadrant */}
          <View style={styles.quadrantCol}>
            <View style={[styles.teethRow, isTabletOdontogram && styles.teethRowTablet]}>
              {lowerRight.map((t) => renderToothCell(t))}
            </View>
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.quadrantLabel}>
              {displayedDentition === 'Adult' ? 'Q4 • Lower Right' : 'Q8 • Lower Right'}
            </ThemedText>
          </View>

          {/* Arch Midline Divider */}
          <View style={[styles.midline, isTabletOdontogram && styles.midlineTablet]} />

          {/* Lower Left Quadrant */}
          <View style={styles.quadrantCol}>
            <View style={[styles.teethRow, isTabletOdontogram && styles.teethRowTablet]}>
              {lowerLeft.map((t) => renderToothCell(t))}
            </View>
            <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.quadrantLabel}>
              {displayedDentition === 'Adult' ? 'Q3 • Lower Left' : 'Q7 • Lower Left'}
            </ThemedText>
          </View>
        </View>
      </View>
    </>
  );

  return (
    <ScrollView
      testID={testID}
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
    >
      {/* ========================================================================= */}
      {/* 1. SUMMARY METRIC CARDS (DMFT / DMFS CLINICAL EPIDEMIOLOGY)              */}
      {/* ========================================================================= */}
      <View style={styles.metricsRow} testID="dmft-metric-cards">
        <StatCard
          label="TOTAL CHARTED"
          value={summary.totalCharted}
          subtext="Active teeth recorded"
          icon="tooth"
          valueColor={theme.colors.primaryDark}
          compact
          style={[styles.metricStatCard, isCompact && styles.metricStatCardCompact]}
        />
        <StatCard
          label="DECAYED (D)"
          value={summary.decayedCount}
          subtext="Carious lesions"
          icon="alertCircle"
          valueColor={summary.decayedCount > 0 ? theme.colors.emergency : theme.colors.textMuted}
          compact
          style={[styles.metricStatCard, isCompact && styles.metricStatCardCompact]}
        />
        <StatCard
          label="MISSING (M)"
          value={summary.missingCount}
          subtext="Extracted or absent"
          icon="close"
          valueColor={summary.missingCount > 0 ? theme.colors.textSecondary : theme.colors.textMuted}
          compact
          style={[styles.metricStatCard, isCompact && styles.metricStatCardCompact]}
        />
        <StatCard
          label="FILLED (F)"
          value={summary.filledCount}
          subtext="Restorations"
          icon="checkCircle"
          valueColor={summary.filledCount > 0 ? theme.colors.info : theme.colors.textMuted}
          compact
          style={[styles.metricStatCard, isCompact && styles.metricStatCardCompact]}
        />
        <StatCard
          label="DMFT INDEX"
          value={summary.dmftScore}
          subtext="D + M + F total"
          icon="gauge"
          valueColor={theme.colors.primaryDark}
          compact
          style={[styles.metricStatCard, isCompact && styles.metricStatCardCompact]}
        />
      </View>

      {/* ========================================================================= */}
      {/* 2. ODONTOGRAM VISUALIZER CARD                                             */}
      {/* ========================================================================= */}
      <Card style={styles.odontogramCard} testID="odontogram-visualizer-card">
        <CardHeader
          icon="tooth"
          title="Odontogram Visualizer"
          subtitle="Interactive FDI two-digit notation chart"
          rightAction={
            <View style={styles.dentitionSwitcher} testID="dentition-switcher">
              <Tabs<DentitionMode>
                variant="segmented"
                size="sm"
                options={DENTITION_OPTIONS}
                value={dentitionMode}
                onChange={setDentitionMode}
              />
            </View>
          }
        />

        {/* Odontogram Grid (Arch titles anchored cleanly to viewport above/below horizontal scroll) */}
        <View style={[styles.odontogramFrame, isTabletOdontogram && styles.odontogramFrameTablet]}>
          <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.archTitle}>
            MAXILLARY ARCH (UPPER)
          </ThemedText>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={isCompact}
            style={styles.gridScrollViewport}
            contentContainerStyle={[
              styles.gridScrollContent,
              isCompact && styles.gridScrollContentCompact,
            ]}
          >
            {Platform.OS === 'web' ? (
              <View
                style={styles.quadrantGrid}
                testID="odontogram-grid"
                {...({
                  dataSet: {
                    odontogramStage: 'true',
                    phase: dentitionPhase,
                  },
                } as Record<string, unknown>)}
              >
                {odontogramGridContent}
              </View>
            ) : (
              <Animated.View
                style={[
                  styles.quadrantGrid,
                  {
                    opacity: nativeDentitionOpacity,
                    transform: [{ translateX: nativeDentitionTranslateX }],
                  },
                ]}
                testID="odontogram-grid"
              >
                {odontogramGridContent}
              </Animated.View>
            )}
          </ScrollView>

          <ThemedText variant="captionBold" color={theme.colors.textMuted} style={styles.archTitle}>
            MANDIBULAR ARCH (LOWER)
          </ThemedText>
        </View>

        {/* Legend */}
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]} />
            <ThemedText variant="caption" color={theme.colors.textSecondary}>Healthy</ThemedText>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: theme.colors.emergencyBg, borderColor: theme.colors.emergencyBorder }]} />
            <ThemedText variant="caption" color={theme.colors.emergencyText}>Decayed</ThemedText>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: theme.colors.infoBg, borderColor: theme.colors.infoBorder }]} />
            <ThemedText variant="caption" color={theme.colors.infoText}>Filled</ThemedText>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: theme.colors.surfaceSubtle, borderColor: theme.colors.borderDark }]} />
            <ThemedText variant="caption" color={theme.colors.textMuted}>Missing</ThemedText>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: theme.colors.purpleBg, borderColor: theme.colors.purpleBorder }]} />
            <ThemedText variant="caption" color={theme.colors.purpleText}>Crowned</ThemedText>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: theme.colors.emergencySubtle, borderColor: theme.colors.emergency }]} />
            <ThemedText variant="caption" color={theme.colors.emergencyText}>For Extraction</ThemedText>
          </View>
        </View>
      </Card>

      {/* ========================================================================= */}
      {/* 3. TOOTH INSPECTOR & PROCEDURE HISTORY PANE (SMOOTH ENTER / SWITCH / EXIT) */}
      {/* ========================================================================= */}
      <View style={styles.inspectorRegion}>
        <CollapsibleSection expanded={Boolean(selectedToothNumber)}>
          {inspectorBody ? (
            <Card style={styles.inspectorCard} testID="tooth-inspector-pane">
              <View ref={inspectorOuterRef}>
                {Platform.OS === 'web' ? (
                  <View
                    ref={inspectorInnerRef}
                    {...({
                      dataSet: {
                        toothInspectorStage: 'true',
                        phase: inspectorPhase,
                      },
                    } as Record<string, unknown>)}
                  >
                    {inspectorBody}
                  </View>
                ) : (
                  <Animated.View style={{ opacity: nativeStageOpacity }}>
                    {inspectorBody}
                  </Animated.View>
                )}
              </View>
            </Card>
          ) : null}
        </CollapsibleSection>

        <CollapsibleSection expanded={!selectedToothNumber} testID="tooth-inspector-prompt">
          <EmptyState
            icon="tooth"
            title="Select a Tooth"
            description="Tap any tooth on the odontogram above to view its clinical findings, surfaces, and historical procedures."
          />
        </CollapsibleSection>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.background,
  },
  contentContainer: {
    paddingBottom: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  metricStatCard: {
    flex: 1,
    minWidth: 112,
  },
  metricStatCardCompact: {
    minWidth: 140,
  },
  odontogramCard: {
    padding: theme.spacing.lg,
    gap: theme.spacing.md,
  },
  dentitionSwitcher: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  odontogramFrame: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    alignItems: 'center',
    gap: theme.spacing.sm,
    width: '100%',
    overflow: 'hidden',
  },
  odontogramFrameTablet: {
    paddingHorizontal: theme.spacing.sm,
  },
  gridScrollViewport: {
    width: '100%',
  },
  gridScrollContent: {
    flexGrow: 1,
    minWidth: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridScrollContentCompact: {
    justifyContent: 'flex-start',
  },
  quadrantGrid: {
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  archContainer: {
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  archTitle: {
    letterSpacing: 0.8,
    textAlign: 'center',
  },
  archRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing.md,
  },
  archRowTablet: {
    gap: theme.spacing.sm,
  },
  quadrantCol: {
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  quadrantLabel: {
    letterSpacing: 0.5,
  },
  teethRow: {
    flexDirection: 'row',
    gap: 4,
  },
  teethRowTablet: {
    gap: 2,
  },
  midline: {
    width: 2,
    height: 70,
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radii.full,
  },
  midlineTablet: {
    height: 56,
  },
  occlusalPlane: {
    alignSelf: 'stretch',
    height: 1,
    backgroundColor: theme.colors.border,
    marginVertical: theme.spacing.xs,
  },
  toothCell: {
    width: 44,
    minHeight: 64,
    borderRadius: theme.radii.sm,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 2,
    gap: 2,
  },
  toothCellTablet: {
    width: 35,
    minHeight: 54,
    padding: 1,
  },
  toothCellSelected: {
    ...theme.shadows.sm,
  },
  multiConditionDots: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  conditionDot: {
    width: 5,
    height: 5,
    borderRadius: theme.radii.full,
  },
  surfaceLabel: {
    letterSpacing: 0.5,
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    paddingTop: theme.spacing.xs,
    justifyContent: 'center',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  legendDot: {
    width: 12,
    height: 12,
    borderRadius: theme.radii.xs,
    borderWidth: 1,
  },
  inspectorRegion: {
    width: '100%',
  },
  inspectorCard: {
    padding: theme.spacing.lg,
  },
  inspectorHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  inspectorContent: {
    gap: theme.spacing.md,
  },
  inspectorDiagramWrapper: {
    alignItems: 'center',
    paddingVertical: theme.spacing.xs,
  },
  conditionsSection: {
    gap: theme.spacing.xs,
  },
  conditionsSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  voidReasonInputContainer: {
    minWidth: 200,
    maxWidth: 280,
    flexShrink: 1,
  },
  voidReasonInputText: {
    ...theme.typography.small,
    paddingVertical: theme.spacing.xs,
  },
  healthyBox: {
    backgroundColor: theme.colors.successBg,
    borderColor: theme.colors.successBorder,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
  },
  conditionsList: {
    gap: theme.spacing.xs,
  },
  conditionCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: 1,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  conditionCardHistorical: {
    opacity: 0.72,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  conditionCardVoided: {
    opacity: 0.56,
    backgroundColor: theme.colors.surfaceSubtle,
    borderStyle: 'dashed',
  },
  conditionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  conditionBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  conditionNotes: {
    fontStyle: 'italic',
  },
  detailRow: {
    flexDirection: 'row',
    gap: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  detailCol: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  procedureTimelineSection: {
    gap: theme.spacing.sm,
  },
  timelineTitle: {
    letterSpacing: 0.5,
  },
  emptyTimelineBox: {
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.md,
    alignItems: 'center',
  },
  timelineList: {
    gap: theme.spacing.sm,
  },
  timelineItem: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
  },
  timelineLeftBar: {
    alignItems: 'center',
    width: 16,
  },
  timelineDot: {
    width: 10,
    height: 10,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
  },
  timelineLine: {
    width: 2,
    flex: 1,
    backgroundColor: theme.colors.border,
    marginVertical: 2,
  },
  timelineBody: {
    flex: 1,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    gap: 2,
  },
  timelineHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  procNotes: {
    marginTop: 2,
  },
});
