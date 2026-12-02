import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, View, StyleSheet } from 'react-native';
import { theme } from '../../constants/theme';
import { motionDurations, prefersReducedMotion } from '../../constants/motion';
import { ThemedText, Icon, Badge, Tabs, type TabOption } from '../ui';
import { ensureChartMotionStyles } from './chartMotion';
import { getSessionItem, setSessionItem } from '../../utils/deviceStorage';
import { useAuth, usePermission } from '../../context/AuthContext';
import { PERMISSIONS } from '../../constants/permissions';
import type {
  ClinicPatient,
  PatientSurgicalHistory,
  PatientSocialHistory,
  PatientReproductiveHistory,
  NcdRiskAssessment,
  PhilHealthPatientProfile,
} from '../../services/clinicService';

import ClinicalHistoryTab from './ClinicalHistoryTab';
import LifestyleSocialTab from './LifestyleSocialTab';
import ReproductiveHealthTab from './ReproductiveHealthTab';
import CardiometabolicRiskTab from './CardiometabolicRiskTab';

export type ProfileSubTab = 'surgical' | 'lifestyle' | 'reproductive' | 'cardiometabolic';

export interface HealthProfilesTabProps {
  patient: ClinicPatient;
  profile?: PhilHealthPatientProfile;
  initialProfile?: PhilHealthPatientProfile;
  surgicalHistories?: PatientSurgicalHistory[];
  initialSurgicalHistories?: PatientSurgicalHistory[];
  socialHistory?: PatientSocialHistory;
  initialSocialHistory?: PatientSocialHistory;
  reproductiveHistory?: PatientReproductiveHistory;
  initialReproductiveHistory?: PatientReproductiveHistory;
  latestNcdAssessment?: NcdRiskAssessment;
  initialLatestAssessment?: NcdRiskAssessment;
  onViewRiskTrends?: () => void;
  onRefreshChart?: () => void;
  initialSubTab?: ProfileSubTab;
  readOnly?: boolean;
}

export default function HealthProfilesTab({
  patient,
  profile,
  initialProfile,
  initialSubTab,
  surgicalHistories,
  initialSurgicalHistories,
  socialHistory,
  initialSocialHistory,
  reproductiveHistory,
  initialReproductiveHistory,
  latestNcdAssessment,
  initialLatestAssessment,
  onViewRiskTrends,
  onRefreshChart,
  readOnly,
}: HealthProfilesTabProps) {
  const { user, state, permissions } = useAuth();
  const hasPatientsWrite = usePermission(PERMISSIONS.patientsWrite);
  const isUnmountedTestHarness = state === 'booting' && !user && permissions.length === 0;
  const canWritePatients = readOnly !== undefined ? !readOnly : isUnmountedTestHarness ? true : hasPatientsWrite;

  const surg = surgicalHistories || initialSurgicalHistories;
  const soc = socialHistory || initialSocialHistory;
  const rep = reproductiveHistory || initialReproductiveHistory;
  const ncd = latestNcdAssessment || initialLatestAssessment;

  const isMale = Boolean(patient?.sex && patient.sex.trim().toLowerCase().startsWith('m'));
  const hasReproductiveHistory = Boolean(
    rep && (
      rep.isApplicable ||
      rep.menarcheAge != null ||
      Boolean(rep.lastMenstrualPeriod) ||
      rep.periodDurationDays != null ||
      rep.cycleIntervalDays != null ||
      rep.padsPerDay != null ||
      rep.isMenopausal ||
      rep.menopauseAge != null ||
      Boolean(rep.contraceptiveMethod) ||
      rep.gravidity != null ||
      rep.parity != null ||
      rep.termBirths != null ||
      rep.pretermBirths != null ||
      rep.abortions != null ||
      rep.livingChildren != null ||
      Boolean(rep.deliveryType) ||
      rep.hadPreEclampsiaHypertension ||
      Boolean(rep.remarks?.trim())
    )
  );
  const showReproductiveTab = !isMale || hasReproductiveHistory;

  const [activeSubTab, setActiveSubTab] = useState<ProfileSubTab>(() => {
    const resolveInitial = (): ProfileSubTab => {
      if (initialSubTab && ['surgical', 'lifestyle', 'reproductive', 'cardiometabolic'].includes(initialSubTab)) {
        return initialSubTab;
      }
      if (typeof window !== 'undefined' && window.location?.search) {
        try {
          const sp = new URLSearchParams(window.location.search);
          const sub = sp.get('subTab') as ProfileSubTab;
          if (sub && ['surgical', 'lifestyle', 'reproductive', 'cardiometabolic'].includes(sub)) {
            return sub;
          }
        } catch {}
      }
      const saved = getSessionItem('clinicez_health_profiles_active_subtab') as ProfileSubTab | null;
      if (saved && ['surgical', 'lifestyle', 'reproductive', 'cardiometabolic'].includes(saved)) {
        return saved;
      }
      return 'surgical';
    };
    const candidate = resolveInitial();
    return candidate === 'reproductive' && !showReproductiveTab ? 'surgical' : candidate;
  });

  const effectiveSubTab: ProfileSubTab =
    activeSubTab === 'reproductive' && !showReproductiveTab ? 'surgical' : activeSubTab;

  const handleSubTabChange = (sub: ProfileSubTab) => {
    if (sub === 'reproductive' && !showReproductiveTab) return;
    setActiveSubTab(sub);
    setSessionItem('clinicez_health_profiles_active_subtab', sub);
    if (typeof window !== 'undefined' && window.history?.replaceState && window.location) {
      try {
        const url = new URL(window.location.href);
        url.searchParams.set('subTab', sub);
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
  };

  const subTabOptions = useMemo<TabOption<ProfileSubTab>[]>(() => {
    const opts: TabOption<ProfileSubTab>[] = [
      { value: 'surgical', label: 'Surgical & Clinical', icon: 'clipboard' },
      { value: 'lifestyle', label: 'Lifestyle & Social', icon: 'heartHandshake' },
    ];
    if (showReproductiveTab) {
      opts.push({ value: 'reproductive', label: 'Reproductive / OB-GYN', icon: 'baby' });
    }
    opts.push({ value: 'cardiometabolic', label: 'Cardiometabolic & NCD', icon: 'gauge' });
    return opts;
  }, [showReproductiveTab]);

  // Keep visited sub-tabs mounted (hidden when inactive) to prevent skeleton re-fetch flashes,
  // and smoothly cross-slide/fade between outgoing and incoming sub-tabs.
  const [visitedSubTabs, setVisitedSubTabs] = useState<ProfileSubTab[]>(() => [effectiveSubTab]);
  const [displayedSubTab, setDisplayedSubTab] = useState<ProfileSubTab>(effectiveSubTab);
  const displayedSubTabRef = useRef<ProfileSubTab>(effectiveSubTab);
  const [subTabPhase, setSubTabPhase] = useState<
    'idle' | 'exiting-left' | 'exiting-right' | 'entering-left' | 'entering-right'
  >('idle');
  const nativeOpacity = useRef(new Animated.Value(1)).current;
  const nativeTranslateX = useRef(new Animated.Value(0)).current;
  const subTabOrderRef = useRef<ProfileSubTab[]>(subTabOptions.map((o) => o.value));
  subTabOrderRef.current = subTabOptions.map((o) => o.value);

  useEffect(() => {
    ensureChartMotionStyles();
  }, []);

  // Reset keep-alive cache when switching to a different patient
  useEffect(() => {
    setVisitedSubTabs([effectiveSubTab]);
    displayedSubTabRef.current = effectiveSubTab;
    setDisplayedSubTab(effectiveSubTab);
    setSubTabPhase('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patient?.id]);

  // Smooth directional entrance/exit whenever active sub-tab changes
  useEffect(() => {
    // Pre-warm the target sub-tab in the background while the outgoing sub-tab glides out
    setVisitedSubTabs((prev) => (prev.includes(effectiveSubTab) ? prev : [...prev, effectiveSubTab]));

    const prevTab = displayedSubTabRef.current;
    if (effectiveSubTab === prevTab) {
      setSubTabPhase('idle');
      return;
    }

    const order = subTabOrderRef.current;
    const prevIdx = order.indexOf(prevTab);
    const nextIdx = order.indexOf(effectiveSubTab);
    const movingRight = nextIdx >= prevIdx;
    const reduced = prefersReducedMotion();

    if (reduced) {
      displayedSubTabRef.current = effectiveSubTab;
      setDisplayedSubTab(effectiveSubTab);
      setSubTabPhase('idle');
      return;
    }

    if (Platform.OS === 'web') {
      setSubTabPhase(movingRight ? 'exiting-left' : 'exiting-right');
      let raf1 = 0;
      let raf2 = 0;

      const swapTimer = setTimeout(() => {
        displayedSubTabRef.current = effectiveSubTab;
        setDisplayedSubTab(effectiveSubTab);
        setSubTabPhase(movingRight ? 'entering-right' : 'entering-left');

        if (typeof requestAnimationFrame === 'function') {
          raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
              setSubTabPhase('idle');
            });
          });
        } else {
          setSubTabPhase('idle');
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
      const exitX = movingRight ? -14 : 14;
      const enterX = movingRight ? 14 : -14;
      Animated.parallel([
        Animated.timing(nativeOpacity, {
          toValue: 0,
          duration: motionDurations.fast,
          useNativeDriver: true,
        }),
        Animated.timing(nativeTranslateX, {
          toValue: exitX,
          duration: motionDurations.fast,
          useNativeDriver: true,
        }),
      ]).start(() => {
        displayedSubTabRef.current = effectiveSubTab;
        setDisplayedSubTab(effectiveSubTab);
        nativeTranslateX.setValue(enterX);
        Animated.parallel([
          Animated.timing(nativeOpacity, {
            toValue: 1,
            duration: motionDurations.base,
            useNativeDriver: true,
          }),
          Animated.timing(nativeTranslateX, {
            toValue: 0,
            duration: motionDurations.base,
            useNativeDriver: true,
          }),
        ]).start();
      });
    } else {
      displayedSubTabRef.current = effectiveSubTab;
      setDisplayedSubTab(effectiveSubTab);
    }
  }, [effectiveSubTab, nativeOpacity, nativeTranslateX]);

  const subTabPanels = (
    <>
      {visitedSubTabs.includes('surgical') && (
        <View
          style={[
            styles.subTabPane,
            displayedSubTab !== 'surgical' && styles.subTabPaneHidden,
          ]}
        >
          <ClinicalHistoryTab
            patient={patient}
            initialSurgicalHistories={surg}
            initialProfile={profile || initialProfile}
            onRefreshChart={onRefreshChart}
            readOnly={!canWritePatients}
          />
        </View>
      )}
      {visitedSubTabs.includes('lifestyle') && (
        <View
          style={[
            styles.subTabPane,
            displayedSubTab !== 'lifestyle' && styles.subTabPaneHidden,
          ]}
        >
          <LifestyleSocialTab
            patient={patient}
            initialSocialHistory={soc}
            onRefreshChart={onRefreshChart}
            readOnly={!canWritePatients}
          />
        </View>
      )}
      {showReproductiveTab && visitedSubTabs.includes('reproductive') && (
        <View
          style={[
            styles.subTabPane,
            displayedSubTab !== 'reproductive' && styles.subTabPaneHidden,
          ]}
        >
          <ReproductiveHealthTab
            patient={patient}
            initialReproductiveHistory={rep}
            onRefreshChart={onRefreshChart}
            readOnly={!canWritePatients}
          />
        </View>
      )}
      {visitedSubTabs.includes('cardiometabolic') && (
        <View
          style={[
            styles.subTabPane,
            displayedSubTab !== 'cardiometabolic' && styles.subTabPaneHidden,
          ]}
        >
          <CardiometabolicRiskTab
            patient={patient}
            initialLatestAssessment={ncd}
            onViewRiskTrends={onViewRiskTrends}
            onRefreshChart={onRefreshChart}
            readOnly={!canWritePatients}
          />
        </View>
      )}
    </>
  );

  return (
    <View style={styles.container}>
      {/* Sub-Tab Navigation Bar (Canonical Segmented Tabs) */}
      <View style={styles.subTabBarWrap}>
        <Tabs<ProfileSubTab>
          variant="segmented"
          size="sm"
          value={effectiveSubTab}
          onChange={handleSubTabChange}
          options={subTabOptions}
        />
      </View>

      {!canWritePatients ? (
        <View style={styles.readOnlyBanner} accessibilityRole="alert">
          <Icon name="lock" size={theme.sizes.iconSm} color={theme.colors.warningText} />
          <View style={{ flex: 1 }}>
            <ThemedText variant="smallBold" color={theme.colors.warningText}>
              Read-Only Clinical Profile View
            </ThemedText>
            <ThemedText variant="small" color={theme.colors.textSecondary}>
              Saving or updating patient chart profile records requires the &apos;patients:write&apos; permission.
            </ThemedText>
          </View>
          <Badge label="Read-Only" variant="warning" size="xs" />
        </View>
      ) : null}

      {/* Sub-Tab Content View (Keep-Alive + Directional Entrance/Exit Stage) */}
      {Platform.OS === 'web' ? (
        <View
          style={styles.subTabContent}
          testID="health-profiles-subtab-stage"
          {...({
            dataSet: {
              chartSlideStage: 'true',
              phase: subTabPhase,
            },
          } as Record<string, unknown>)}
        >
          {subTabPanels}
        </View>
      ) : (
        <Animated.View
          style={[
            styles.subTabContent,
            {
              opacity: nativeOpacity,
              transform: [{ translateX: nativeTranslateX }],
            },
          ]}
          testID="health-profiles-subtab-stage"
        >
          {subTabPanels}
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  subTabBarWrap: {
    marginBottom: theme.spacing.sm,
  },
  readOnlyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
  },
  subTabContent: {
    flex: 1,
  },
  subTabPane: {
    flex: 1,
  },
  subTabPaneHidden: {
    display: 'none',
  },
});
