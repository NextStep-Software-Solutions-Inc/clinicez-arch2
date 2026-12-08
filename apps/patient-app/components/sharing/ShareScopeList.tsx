import React from 'react';
import { Platform, Pressable, StyleSheet, Switch, View, type ViewStyle } from 'react-native';
import Button from '@ui/Button';
import ThemedText from '@ui/ThemedText';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import type { SharingScope } from 'services/api/wireEnums';
import {
  SHARING_SCOPES,
  countSelectedScopes,
  defaultScopeSelection,
  type ScopeSelection,
} from 'services/sharing/scopes';

export interface ShareScopeListProps {
  selection: ScopeSelection;
  onToggle: (scope: SharingScope, enabled: boolean) => void;
  onSelectAll?: () => void;
  onResetDefaults?: () => void;
  title?: string;
  subtitle?: string;
  note?: string;
}

function matchesDefaults(selection: ScopeSelection): boolean {
  const defaults = defaultScopeSelection();
  return SHARING_SCOPES.every((scope) => selection[scope.key] === defaults[scope.key]);
}

/** Grouped Clinical Empathy switch card for the 8 shareable health record sections. */
export default function ShareScopeList({
  selection,
  onToggle,
  onSelectAll,
  onResetDefaults,
  title = 'What to share',
  subtitle,
  note,
}: ShareScopeListProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const selectedCount = countSelectedScopes(selection);
  const allSelected = selectedCount === SHARING_SCOPES.length;
  const isDefault = matchesDefaults(selection);

  const resolvedSubtitle =
    subtitle ??
    `${selectedCount} of ${SHARING_SCOPES.length} selected. The code only releases what is switched on.`;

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

        {(onSelectAll && !allSelected) || (onResetDefaults && !isDefault) ? (
          <View style={[styles.headerActions, { gap: spacing.xs }]}>
            {onSelectAll && !allSelected ? (
              <Button label="Select all" variant="ghost" size="xs" shape="pill" onPress={onSelectAll} />
            ) : null}
            {onResetDefaults && !isDefault ? (
              <Button label="Defaults" variant="ghost" size="xs" shape="pill" onPress={onResetDefaults} />
            ) : null}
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
        {SHARING_SCOPES.map((scope, index) => {
          const checked = selection[scope.key];
          const isLast = index === SHARING_SCOPES.length - 1;
          return (
            <Pressable
              key={scope.key}
              accessibilityRole="switch"
              accessibilityState={{ checked }}
              accessibilityLabel={scope.label}
              onPress={() => onToggle(scope.key, !checked)}
              style={(s) => {
                const state = s as { pressed: boolean; hovered?: boolean; focused?: boolean };
                return [
                  styles.scopeRow,
                  {
                    paddingHorizontal: spacing.lg,
                    paddingVertical: spacing.md,
                    gap: spacing.md,
                    backgroundColor: state.hovered ? colors.surfaceSubtle : colors.transparent,
                    borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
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
                <ThemedText variant="bodyMedium" style={editorialType.rowTitle}>
                  {scope.label}
                </ThemedText>
                <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
                  {scope.description}
                </ThemedText>
              </View>
              <Switch
                value={checked}
                onValueChange={(enabled) => onToggle(scope.key, enabled)}
                trackColor={{ true: colors.primary, false: colors.border }}
              />
            </Pressable>
          );
        })}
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
    flexShrink: 0,
  },
  groupCard: {
    overflow: 'hidden',
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scopeCopy: {
    flex: 1,
    minWidth: 0,
  },
});
