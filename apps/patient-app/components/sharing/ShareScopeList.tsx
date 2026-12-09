import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  View,
  type ViewStyle,
} from 'react-native';
import Button from '@ui/Button';
import { AppIcon } from '@ui/Icon';
import ThemedText from '@ui/ThemedText';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import type { SharingScope } from 'services/api/wireEnums';
import {
  SHARING_SCOPES,
  SHARING_SCOPE_GROUPS,
  countSelectedScopes,
  getScopeInfo,
  type ScopeSelection,
  type SharingScopeGroup,
  type SharingScopeGroupId,
} from 'services/sharing/scopes';

export interface ShareScopeListProps {
  selection: ScopeSelection;
  onToggle: (scope: SharingScope, enabled: boolean) => void;
  onToggleGroup?: (scopes: readonly SharingScope[], enabled: boolean) => void;
  onSelectAll?: () => void;
  title?: string;
  subtitle?: string;
  note?: string;
}

const ACCORDION_EXPAND_MS = 220;
const ACCORDION_COLLAPSE_MS = 200;

interface ScopeGroupAccordionProps {
  group: SharingScopeGroup;
  expanded: boolean;
  isLastGroup: boolean;
  selection: ScopeSelection;
  reduceMotion: boolean;
  onToggleExpand: (id: SharingScopeGroupId) => void;
  onToggle: (scope: SharingScope, enabled: boolean) => void;
  onToggleGroup: (scopes: readonly SharingScope[], enabled: boolean) => void;
}

function ScopeGroupAccordion({
  group,
  expanded,
  isLastGroup,
  selection,
  reduceMotion,
  onToggleExpand,
  onToggle,
  onToggleGroup,
}: ScopeGroupAccordionProps) {
  const { colors, radii, spacing } = useAppTheme();
  const [isRendered, setIsRendered] = useState(expanded);
  const [isAnimating, setIsAnimating] = useState(false);
  const [contentHeight, setContentHeight] = useState(0);
  const progress = useRef(new Animated.Value(expanded ? 1 : 0)).current;
  const activeAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  const groupSelected = group.scopes.filter((key) => selection[key]).length;
  const groupTotal = group.scopes.length;
  const groupAllOn = groupSelected === groupTotal;

  useEffect(() => {
    activeAnimRef.current?.stop();
    activeAnimRef.current = null;

    if (expanded) {
      if (!isRendered) {
        setIsRendered(true);
        return;
      }
      if (contentHeight === 0) {
        return;
      }
      if (reduceMotion) {
        progress.setValue(1);
        setIsAnimating(false);
        return;
      }
      setIsAnimating(true);
      const anim = Animated.timing(progress, {
        toValue: 1,
        duration: ACCORDION_EXPAND_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      });
      activeAnimRef.current = anim;
      anim.start(({ finished }) => {
        if (finished) {
          activeAnimRef.current = null;
          setIsAnimating(false);
        }
      });
      return;
    }

    if (!isRendered) {
      progress.setValue(0);
      setIsAnimating(false);
      return;
    }
    if (contentHeight === 0 || reduceMotion) {
      progress.setValue(0);
      setIsAnimating(false);
      setIsRendered(false);
      return;
    }

    setIsAnimating(true);
    const anim = Animated.timing(progress, {
      toValue: 0,
      duration: ACCORDION_COLLAPSE_MS,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: false,
    });
    activeAnimRef.current = anim;
    anim.start(({ finished }) => {
      if (finished) {
        activeAnimRef.current = null;
        setIsAnimating(false);
        setIsRendered(false);
      }
    });
  }, [contentHeight, expanded, isRendered, progress, reduceMotion]);

  useEffect(() => {
    return () => {
      activeAnimRef.current?.stop();
    };
  }, []);

  const chevronRotate = progress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });

  const isMeasuringInitial = expanded && contentHeight === 0;
  const bodyAnimatedStyle: Animated.WithAnimatedObject<ViewStyle> | ViewStyle = isMeasuringInitial
    ? styles.measuringHidden
    : isAnimating
      ? {
          height: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, contentHeight],
          }),
          opacity: progress,
          overflow: 'hidden',
        }
      : styles.expandedNatural;

  return (
    <View
      style={{
        borderBottomWidth: isLastGroup ? 0 : StyleSheet.hairlineWidth,
        borderBottomColor: colors.borderLight,
      }}
    >
      <View
        style={[
          styles.groupHeaderRow,
          {
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
            gap: spacing.sm,
            backgroundColor: expanded ? colors.surfaceSubtle : colors.transparent,
          },
          Platform.OS === 'web'
            ? ({ transition: 'background-color 180ms ease' } as unknown as ViewStyle)
            : null,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={`${group.title}, ${groupSelected} of ${groupTotal} selected`}
          onPress={() => onToggleExpand(group.id)}
          style={({ pressed }) => [
            styles.groupTrigger,
            { gap: spacing.xs, opacity: pressed ? 0.78 : 1 },
            Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
          ]}
        >
          <Animated.View style={{ transform: [{ rotate: chevronRotate }] }}>
            <AppIcon name="chevronDown" size={16} color="textSecondary" />
          </Animated.View>
          <View style={[styles.scopeCopy, { gap: spacing.xxs }]}>
            <View style={[styles.groupTitleRow, { gap: spacing.xs }]}>
              <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>
                {group.title}
              </ThemedText>
              <View
                style={[
                  styles.countBadge,
                  {
                    backgroundColor:
                      groupSelected > 0 ? colors.primarySubtle : colors.surfaceSubtle,
                    borderRadius: radii.full,
                    paddingHorizontal: spacing.xs + 2,
                    paddingVertical: 1,
                  },
                ]}
              >
                <ThemedText
                  variant="captionBold"
                  color={groupSelected > 0 ? 'primaryText' : 'textMuted'}
                >
                  {`${groupSelected}/${groupTotal}`}
                </ThemedText>
              </View>
            </View>
            <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
              {group.description}
            </ThemedText>
          </View>
        </Pressable>

        <Switch
          value={groupAllOn}
          accessibilityLabel={`Toggle all ${group.title}`}
          onValueChange={(enabled) => onToggleGroup(group.scopes, enabled)}
          trackColor={{ true: colors.primary, false: colors.border }}
          thumbColor={Platform.OS === 'android' ? colors.surface : undefined}
        />
      </View>

      {isRendered ? (
        <Animated.View pointerEvents={isMeasuringInitial ? 'none' : 'auto'} style={bodyAnimatedStyle}>
          <View
            onLayout={(e) => {
              const h = Math.round(e.nativeEvent.layout.height);
              if (h > 0 && h !== contentHeight) {
                setContentHeight(h);
              }
            }}
            style={{
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.borderLight,
              backgroundColor: colors.card,
            }}
          >
            {group.scopes.map((scopeKey, subIndex) => {
              const info = getScopeInfo(scopeKey);
              if (!info) return null;
              const checked = selection[scopeKey];
              const isLastSub = subIndex === group.scopes.length - 1;
              return (
                <Pressable
                  key={scopeKey}
                  accessibilityRole="switch"
                  accessibilityState={{ checked }}
                  accessibilityLabel={info.label}
                  onPress={() => onToggle(scopeKey, !checked)}
                  style={(s) => {
                    const state = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
                    return [
                      styles.subScopeRow,
                      {
                        paddingLeft: spacing['2xl'] + spacing.sm,
                        paddingRight: spacing.lg,
                        paddingVertical: spacing.sm + spacing.xxs,
                        gap: spacing.md,
                        backgroundColor: state.hovered
                          ? colors.surfaceSubtle
                          : colors.transparent,
                        borderBottomWidth: isLastSub ? 0 : StyleSheet.hairlineWidth,
                        borderBottomColor: colors.borderLight,
                        opacity: state.pressed ? 0.85 : 1,
                      },
                      Platform.OS === 'web'
                        ? ({
                            cursor: 'pointer',
                            transition: 'background-color 140ms ease',
                          } as unknown as ViewStyle)
                        : null,
                      Platform.OS === 'web' && state.focused
                        ? ({
                            outlineColor: colors.focusRing,
                            outlineWidth: 2,
                            outlineOffset: -2,
                            outlineStyle: 'solid',
                          } as unknown as ViewStyle)
                        : null,
                    ];
                  }}
                >
                  <View style={[styles.scopeCopy, { gap: spacing.xxs }]}>
                    <ThemedText variant="smallBold" color="text">
                      {info.label}
                    </ThemedText>
                    <ThemedText
                      variant="caption"
                      color="textSecondary"
                      style={editorialType.subtitle}
                    >
                      {info.description}
                    </ThemedText>
                  </View>
                  <Switch
                    value={checked}
                    onValueChange={(enabled) => onToggle(scopeKey, enabled)}
                    trackColor={{ true: colors.primary, false: colors.border }}
                    thumbColor={Platform.OS === 'android' ? colors.surface : undefined}
                  />
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

/**
 * Grouped Clinical Empathy accordion card exposing all 24 granular shareable record sub-options
 * across 6 clinical/identity categories, so the patient chooses exactly what reaches the clinic.
 */
export default function ShareScopeList({
  selection,
  onToggle,
  onToggleGroup,
  onSelectAll,
  title = 'What to share',
  subtitle,
  note,
}: ShareScopeListProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const [reduceMotion, setReduceMotion] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<SharingScopeGroupId, boolean>>({
    personal: true,
    safety: false,
    history: false,
    specialized: false,
    diagnostics: false,
    preventive: false,
  });

  useEffect(() => {
    let active = true;
    AccessibilityInfo?.isReduceMotionEnabled?.()
      .then((enabled) => {
        if (active) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo?.addEventListener?.('reduceMotionChanged', (enabled) => {
      if (active) setReduceMotion(Boolean(enabled));
    });
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);

  const selectedCount = countSelectedScopes(selection);
  const allSelected = selectedCount === SHARING_SCOPES.length;

  const toggleExpandedGroup = useCallback((id: SharingScopeGroupId) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleGroupSwitch = useCallback(
    (scopes: readonly SharingScope[], enabled: boolean) => {
      if (onToggleGroup) {
        onToggleGroup(scopes, enabled);
        return;
      }
      for (const scope of scopes) {
        onToggle(scope, enabled);
      }
    },
    [onToggle, onToggleGroup],
  );

  const resolvedSubtitle =
    subtitle ??
    `${selectedCount} of ${SHARING_SCOPES.length} options selected. Expand any category to fine-tune sub-options.`;

  return (
    <View style={{ gap: spacing.md }}>
      <View style={[styles.headerRow, { gap: spacing.sm }]}>
        <View style={[styles.headerCopy, { gap: spacing.xxs }]}>
          <ThemedText variant="h3" style={editorialType.sectionTitle}>
            {title}
          </ThemedText>
          <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
            {resolvedSubtitle}
          </ThemedText>
        </View>

        {onSelectAll && !allSelected ? (
          <View style={[styles.headerActions, { gap: spacing.xs }]}>
            <Button label="Select all" variant="ghost" size="xs" shape="pill" onPress={onSelectAll} />
          </View>
        ) : null}
      </View>

      {note ? (
        <ThemedText variant="caption" color="textMuted">
          {note}
        </ThemedText>
      ) : null}

      <View
        style={[
          styles.groupCard,
          {
            backgroundColor: colors.card,
            borderColor: colors.borderLight,
            borderWidth: sizes.borderWidth,
            borderRadius: radii.xl,
          },
        ]}
      >
        {SHARING_SCOPE_GROUPS.map((group, groupIndex) => (
          <ScopeGroupAccordion
            key={group.id}
            group={group}
            expanded={expandedGroups[group.id]}
            isLastGroup={groupIndex === SHARING_SCOPE_GROUPS.length - 1}
            selection={selection}
            reduceMotion={reduceMotion}
            onToggleExpand={toggleExpandedGroup}
            onToggle={onToggle}
            onToggleGroup={handleGroupSwitch}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
  },
  headerCopy: {
    flex: 1,
    minWidth: 200,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    flexShrink: 0,
  },
  groupCard: {
    overflow: 'hidden',
  },
  measuringHidden: {
    position: 'absolute',
    left: 0,
    right: 0,
    opacity: 0,
  },
  expandedNatural: {
    opacity: 1,
  },
  groupHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  groupTrigger: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  groupTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  countBadge: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  subScopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scopeCopy: {
    flex: 1,
    minWidth: 0,
  },
});
