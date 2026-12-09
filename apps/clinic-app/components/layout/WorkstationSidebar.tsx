import React, { useMemo, useState, useEffect, useRef } from 'react';
import * as ReactNative from 'react-native';
import {
  View,
  StyleSheet,
  Pressable,
  ScrollView,
  PressableStateCallbackType,
  Image,
  Platform,
  Animated,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import Badge from '../ui/Badge';
import Icon, { IconName } from '../ui/Icon';
import { ClinicEzMark } from '../ui/ClinicEzLogo';
import { buildWebTooltipProps } from '../ui/textUtils';
import UserMenu from './UserMenu';
import { subscribeActiveTheme, theme } from '../../constants/theme';
import { motionDurations, prefersReducedMotion } from '../../constants/motion';
import { useClinic } from '../../context/ClinicContext';
import { useAuth } from '../../context/AuthContext';
import { PERMISSIONS } from '../../constants/permissions';
import { SidebarMode } from '../../context/SidebarContext';
import { useSafeInsets } from '../../utils/useSafeInsets';
import { useUiDensity } from '../../context/UiDensityContext';
import { TourTarget } from '@clinicez/guided-tour';

export type NavSectionKey = 'clinical' | 'operations' | 'admin';

export interface NavItem {
  key: string;
  label: string;
  icon: IconName;
  badge?: string | number;
  permission?: string;
  roles?: string[];
}

const NAV_SECTIONS: ReadonlyArray<{ key: NavSectionKey; label: string }> = [
  { key: 'clinical', label: 'Clinical' },
  { key: 'operations', label: 'Operations' },
  { key: 'admin', label: 'Administration' },
];

const NAV_ITEM_SECTION: Record<string, NavSectionKey> = {
  Dashboard: 'clinical',
  Patients: 'clinical',
  Consultations: 'clinical',
  Appointments: 'clinical',
  ResultReview: 'clinical',
  Billing: 'operations',
  Tools: 'operations',
  Audit: 'admin',
  Settings: 'admin',
};

export const WORKSTATION_NAV_ITEMS: NavItem[] = [
  { key: 'Dashboard', label: 'Dashboard', icon: 'dashboard' },
  { key: 'Patients', label: 'Patients', icon: 'patients', permission: PERMISSIONS.patientsRead, roles: ['Doctor', 'Nurse', 'Receptionist', 'Admin'] },
  { key: 'Consultations', label: 'Consultations', icon: 'consultations', permission: PERMISSIONS.consultationsRead, roles: ['Doctor', 'Nurse', 'Admin'] },
  { key: 'Appointments', label: 'Appointments', icon: 'appointments', permission: PERMISSIONS.appointmentsRead, roles: ['Doctor', 'Nurse', 'Receptionist', 'Admin'] },
  { key: 'Billing', label: 'Billing', icon: 'billing', permission: PERMISSIONS.billingRead, roles: ['Cashier', 'Receptionist', 'Admin'] },
  { key: 'ResultReview', label: 'Result Review', icon: 'lab', permission: PERMISSIONS.labOrdersRead, roles: ['Doctor', 'Admin'] },
  { key: 'Tools', label: 'Tools', icon: 'tools' },
  { key: 'Audit', label: 'Audit Log', icon: 'scroll', permission: PERMISSIONS.auditRead, roles: ['Admin'] },
  { key: 'Settings', label: 'Settings', icon: 'settings', permission: PERMISSIONS.settingsRead, roles: ['Admin'] },
];

export interface WorkstationSidebarProps {
  currentRoute?: string;
  onNavigate: (route: string) => void;
  width?: number;
  mode?: SidebarMode;
  onToggleMode?: () => void;
}

type InteractionState = PressableStateCallbackType & { hovered?: boolean };

export default function WorkstationSidebar({
  currentRoute = 'Dashboard',
  onNavigate,
  width,
  mode = 'open',
  onToggleMode,
}: WorkstationSidebarProps) {
  const { facilityName, planTier, clinicLogo } = useClinic();
  const { user, can } = useAuth();
  const insets = useSafeInsets();
  const { sidebarWidth: densitySidebarWidth, multiplier } = useUiDensity();

  const isIconMode = mode === 'icon' || width === theme.sizes.sidebarCollapsedWidth;
  const collapsedWidth = theme.sizes.sidebarCollapsedWidth;
  const expandedWidth = width && width > collapsedWidth ? width : densitySidebarWidth;
  const resolvedWidth = width ?? (isIconMode ? collapsedWidth : densitySidebarWidth);

  const widthAnim = useRef(new Animated.Value(resolvedWidth)).current;
  const [, setThemeTick] = useState(0);

  useEffect(() => subscribeActiveTheme(() => setThemeTick((t) => t + 1)), []);

  // Smooth deterministic width interpolation:
  // - Web uses native CSS width/opacity transitions (compositor-driven, immune to JS frame stalls)
  // - Native uses Animated.timing
  useEffect(() => {
    if (Platform.OS === 'web') {
      widthAnim.setValue(resolvedWidth);
      return;
    }
    if (prefersReducedMotion() || typeof Animated.timing !== 'function') {
      widthAnim.setValue(resolvedWidth);
      return;
    }
    const rnEasing = (ReactNative as { Easing?: typeof ReactNative.Easing }).Easing;
    const anim = Animated.timing(widthAnim, {
      toValue: resolvedWidth,
      duration: motionDurations.sidebar,
      easing: rnEasing?.bezier ? rnEasing.bezier(0.2, 0, 0, 1) : undefined,
      useNativeDriver: false,
    });
    anim.start();
    return () => {
      anim.stop();
    };
  }, [resolvedWidth, widthAnim]);

  const labelOpacity = useMemo(
    () =>
      widthAnim.interpolate({
        inputRange: [collapsedWidth + 24, Math.max(collapsedWidth + 60, expandedWidth - 36)],
        outputRange: [0, 1],
        extrapolate: 'clamp',
      }),
    [widthAnim, collapsedWidth, expandedWidth]
  );

  const visibleNavItems = useMemo(() => {
    return WORKSTATION_NAV_ITEMS.filter((item) => {
      if (!user) return true;
      if (user.role === 'Admin') return true;
      if (item.permission && can(item.permission)) return true;
      if (item.roles && item.roles.includes(user.role)) return true;
      return !item.permission && !item.roles;
    });
  }, [user, can]);

  const groupedNavSections = useMemo(() => {
    return NAV_SECTIONS.map((sec) => ({
      ...sec,
      items: visibleNavItems.filter(
        (item) => (NAV_ITEM_SECTION[item.key] ?? 'clinical') === sec.key,
      ),
    })).filter((sec) => sec.items.length > 0);
  }, [visibleNavItems]);

  const displayName = facilityName || 'Clinic EZ';

  const densityNavItemStyle =
    multiplier !== 1
      ? {
          minHeight: Math.max(30, Math.round(theme.sizes.controlMd * multiplier)),
          paddingHorizontal: Math.max(8, Math.round(theme.spacing.md * multiplier)),
          gap: Math.max(6, Math.round(theme.spacing.md * multiplier)),
        }
      : null;

  const baseHeaderMinH =
    multiplier !== 1
      ? Math.max(46, Math.round(theme.sizes.headerHeight * multiplier))
      : theme.sizes.headerHeight;

  const webContainerTransitionStyle =
    Platform.OS === 'web'
      ? ({
          width: resolvedWidth,
          transitionProperty: 'width',
          transitionDuration: '220ms',
          transitionTimingFunction: 'cubic-bezier(0.2, 0, 0, 1)',
          willChange: 'width',
        } as any)
      : { width: widthAnim };

  const webLabelTransitionStyle =
    Platform.OS === 'web'
      ? ({
          opacity: isIconMode ? 0 : 1,
          transitionProperty: 'opacity',
          transitionDuration: '180ms',
          transitionTimingFunction: 'ease',
          transitionDelay: isIconMode ? '0ms' : '50ms',
        } as any)
      : { opacity: labelOpacity };

  const ContainerComponent: any = Platform.OS === 'web' ? View : Animated.View;
  const LabelFadeComponent: any = Platform.OS === 'web' ? View : Animated.View;

  return (
    <ContainerComponent
      style={[
        styles.container,
        webContainerTransitionStyle,
        {
          backgroundColor: theme.colors.surface,
          borderRightColor: theme.colors.border,
        },
        isIconMode && styles.containerIconMode,
      ]}
    >
      <View style={styles.sidebarInner}>
        {/* Brand Header (single unified DOM tree so logo stays anchored while text fades smoothly) */}
        <View
          style={[
            styles.brandHeader,
            { borderBottomColor: theme.colors.border },
            multiplier !== 1 && {
              minHeight: baseHeaderMinH,
            },
            insets.top > 0 && {
              paddingTop: insets.top,
              minHeight: baseHeaderMinH + insets.top,
            },
          ]}
        >
          <Pressable
            onPress={() => {
              if (isIconMode && onToggleMode) onToggleMode();
            }}
            disabled={!isIconMode}
            accessibilityRole={isIconMode ? 'button' : undefined}
            accessibilityLabel={isIconMode ? 'Expand sidebar' : `${displayName} logo`}
            style={(state: InteractionState) => [
              styles.logoBadge,
              { backgroundColor: clinicLogo ? theme.colors.transparent : theme.colors.primary },
              isIconMode && styles.logoBadgeClickable,
              isIconMode && state.hovered && styles.logoBadgeHover,
              isIconMode && state.pressed && styles.logoBadgePressed,
            ]}
            {...(isIconMode
              ? buildWebTooltipProps({
                  slot: 'sidebar-logo',
                  tooltipText: 'Expand sidebar',
                  triggerMode: 'always',
                })
              : {})}
          >
            {clinicLogo ? (
              <Image
                source={{ uri: clinicLogo }}
                style={styles.logoImage}
                resizeMode="contain"
                accessibilityLabel={`${displayName} logo`}
              />
            ) : (
              <ClinicEzMark
                size={theme.sizes.controlMd}
                variant="squircle"
                bgColor={theme.colors.primary}
              />
            )}
          </Pressable>

          <LabelFadeComponent
            style={[styles.brandText, webLabelTransitionStyle]}
            pointerEvents={isIconMode ? 'none' : 'auto'}
          >
            <ThemedText
              variant="bodyBold"
              color={theme.colors.text}
              style={styles.brandTitle}
              numberOfLines={1}
            >
              {displayName}
            </ThemedText>
            {planTier ? (
              <Badge
                label={planTier.toUpperCase()}
                variant="primary"
                size="xs"
                style={styles.planTierBadge}
              />
            ) : null}
          </LabelFadeComponent>
        </View>

        {/* Grouped Nav Items (icons stay anchored in a fixed left column while labels fade) */}
        <TourTarget id="clinic.nav.sidebar" style={styles.navList}>
          <ScrollView
            style={styles.navList}
            contentContainerStyle={styles.navContent}
            scrollEventThrottle={16}
          >
          {groupedNavSections.map((section, sectionIdx) => (
            <View
              key={section.key}
              style={[
                styles.navSectionGroup,
                sectionIdx > 0 && styles.navSectionGroupSpaced,
              ]}
            >
              {isIconMode ? (
                sectionIdx > 0 ? (
                  <View
                    style={[
                      styles.iconModeSectionDivider,
                      { backgroundColor: theme.colors.border },
                    ]}
                  />
                ) : null
              ) : (
                <LabelFadeComponent
                  style={[styles.navSectionHeader, webLabelTransitionStyle]}
                  pointerEvents="none"
                >
                  <ThemedText
                    variant="captionBold"
                    color={theme.colors.textLight}
                    style={styles.navSectionLabel}
                    numberOfLines={1}
                  >
                    {section.label.toUpperCase()}
                  </ThemedText>
                </LabelFadeComponent>
              )}

              {section.items.map((item) => {
                const isActive = currentRoute === item.key;

                return (
                  <Pressable
                    key={item.key}
                    onPress={() => {
                      onNavigate(item.key);
                    }}
                    accessibilityRole="link"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected: isActive }}
                    style={(state: InteractionState) => [
                      styles.navItem,
                      densityNavItemStyle,
                      state.hovered && !isActive && [
                        styles.navItemHover,
                        { backgroundColor: theme.colors.surfaceSubtle },
                      ],
                      isActive && [
                        styles.navItemActive,
                        {
                          backgroundColor: theme.colors.primarySubtle,
                          borderColor: theme.colors.transparent,
                        },
                      ],
                      state.pressed && styles.navItemPressed,
                    ]}
                    {...buildWebTooltipProps({
                      slot: 'sidebar-nav',
                      tooltipText: item.badge ? `${item.label} (${item.badge})` : item.label,
                      triggerMode: isIconMode ? 'always' : 'auto',
                    })}
                  >
                    <View style={styles.iconSlot}>
                      <Icon
                        name={item.icon}
                        size={theme.sizes.iconSm + 2}
                        color={isActive ? theme.colors.primary : theme.colors.textMuted}
                      />
                      {isIconMode && item.badge ? (
                        <View style={[styles.badgeDot, { backgroundColor: theme.colors.primary }]} />
                      ) : null}
                    </View>
                    <LabelFadeComponent
                      style={[styles.navLabelWrap, webLabelTransitionStyle]}
                      pointerEvents="none"
                    >
                      <ThemedText
                        variant={isActive ? 'smallBold' : 'small'}
                        color={isActive ? theme.colors.primaryDark : theme.colors.textSecondary}
                        style={[styles.navLabel, !isActive && styles.navLabelMedium]}
                        numberOfLines={1}
                      >
                        {item.label}
                      </ThemedText>
                      {item.badge ? (
                        <Badge label={String(item.badge)} variant={isActive ? 'primary' : 'neutral'} size="sm" />
                      ) : null}
                    </LabelFadeComponent>
                  </Pressable>
                );
              })}
            </View>
          ))}
          </ScrollView>
        </TourTarget>

        {/* Sleek Footer: User Profile (Theme toggle moved to top header utility bar) */}
        <View
          style={[
            styles.footer,
            { borderTopColor: theme.colors.border },
            isIconMode && styles.footerIconMode,
            insets.bottom > 0 && { paddingBottom: insets.bottom + theme.spacing.xs },
          ]}
        >
          <UserMenu
            variant="card"
            compact={isIconMode}
            hideThemeToggle
            hideSubtitle
            onNavigate={onNavigate}
            currentRoute={currentRoute}
          />
        </View>
      </View>
    </ContainerComponent>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    height: '100%',
    backgroundColor: theme.colors.surface,
    borderRightWidth: theme.sizes.borderWidth,
    borderRightColor: theme.colors.border,
    flexDirection: 'column',
    overflow: 'hidden',
    zIndex: 100,
  },
  containerIconMode: {
    overflow: 'hidden',
  },
  sidebarInner: {
    flex: 1,
    width: '100%',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  brandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: theme.spacing.lg,
    paddingRight: theme.spacing.lg,
    paddingVertical: theme.spacing.xs,
    minHeight: theme.sizes.headerHeight,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    gap: theme.spacing.md,
    overflow: 'hidden',
  },
  logoBadge: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    flexShrink: 0,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.transparent,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  logoBadgeClickable: {
    ...Platform.select({
      web: {
        cursor: 'pointer',
      } as any,
    }),
  },
  logoBadgeHover: {
    opacity: 0.9,
    transform: [{ scale: 1.04 }],
  },
  logoBadgePressed: {
    opacity: 0.8,
    transform: [{ scale: 0.96 }],
  },
  logoImage: {
    width: '100%',
    height: '100%',
  },
  brandText: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 2,
    ...Platform.select({
      web: {
        whiteSpace: 'nowrap',
      } as any,
    }),
  },
  brandTitle: {
    width: '100%',
    letterSpacing: -0.3,
    flexShrink: 1,
  },
  planTierBadge: {
    alignSelf: 'flex-start',
    flexShrink: 0,
  },
  navList: {
    flex: 1,
  },
  navContent: {
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    gap: theme.spacing.xs,
  },
  navSectionGroup: {
    gap: theme.spacing.xs,
  },
  navSectionGroupSpaced: {
    marginTop: theme.spacing.sm,
  },
  navSectionHeader: {
    paddingHorizontal: theme.spacing.md,
    paddingTop: theme.spacing.xs,
    paddingBottom: 2,
    overflow: 'hidden',
  },
  navSectionLabel: {
    letterSpacing: 0.6,
    ...Platform.select({
      web: {
        whiteSpace: 'nowrap',
      } as any,
    }),
  },
  iconModeSectionDivider: {
    height: theme.sizes.borderWidth,
    width: 24,
    alignSelf: 'center',
    marginBottom: theme.spacing.xs,
    backgroundColor: theme.colors.border,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm + 2,
    paddingHorizontal: 13,
    minHeight: 38,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.transparent,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          cursor: 'pointer',
          transition: 'background-color 130ms ease, border-color 130ms ease',
        } as any)
      : {}),
  },
  iconSlot: {
    width: theme.sizes.iconMd,
    height: theme.sizes.iconMd,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  navLabelWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    minWidth: 0,
    overflow: 'hidden',
  },
  badgeDot: {
    position: 'absolute',
    top: -2,
    right: -4,
    width: theme.spacing.sm,
    height: theme.spacing.sm,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
  },
  navItemHover: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  navItemActive: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.transparent,
    ...theme.shadows.brandSubtle,
  },
  navItemPressed: {
    opacity: 0.88,
  },
  navLabel: {
    flex: 1,
    overflow: 'hidden',
    ...Platform.select({
      web: {
        whiteSpace: 'nowrap',
      } as any,
    }),
  },
  navLabelMedium: {
    fontWeight: '500',
  },
  footer: {
    padding: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.border,
    gap: theme.spacing.xs,
    overflow: 'hidden',
  },
  footerIconMode: {
    padding: theme.spacing.xs,
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
});
