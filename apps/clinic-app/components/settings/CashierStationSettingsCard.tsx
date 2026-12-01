import React from 'react';
import { View, StyleSheet, Pressable, type PressableStateCallbackType } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Icon from '../ui/Icon';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { SkeletonList } from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { webTransition } from '../../constants/motion';

type HoverablePressableState = PressableStateCallbackType & { hovered?: boolean };

export interface CashierModeOption {
  id: 'ClinicDesk' | 'CashierCounter';
  label: string;
  badge: string;
  icon: 'billing' | 'clinic';
  description: string;
}

export const CASHIER_MODE_OPTIONS: CashierModeOption[] = [
  {
    id: 'ClinicDesk',
    label: 'Clinic Desk Collection',
    badge: 'Standalone / In-Clinic',
    icon: 'billing',
    description:
      'Payments, Senior/PWD discounts, and official receipts are handled directly at your clinic desk.',
  },
  {
    id: 'CashierCounter',
    label: 'Centralized Cashier Counter',
    badge: 'Hospital / Multi-Department',
    icon: 'clinic',
    description:
      'Bills are sent to the central Cashier App where payments and official receipts are processed.',
  },
];

export interface CashierStationSettingsCardProps {
  cashierMode: 'ClinicDesk' | 'CashierCounter';
  savedCashierMode?: 'ClinicDesk' | 'CashierCounter' | null;
  onChangeCashierMode: (mode: 'ClinicDesk' | 'CashierCounter') => void;
  onSave?: () => Promise<void> | void;
  saving?: boolean;
  showSkeletons?: boolean;
}

export default function CashierStationSettingsCard({
  cashierMode,
  savedCashierMode,
  onChangeCashierMode,
  onSave,
  saving = false,
  showSkeletons = false,
}: CashierStationSettingsCardProps) {
  const isDirty =
    savedCashierMode !== undefined && savedCashierMode !== null
      ? cashierMode !== savedCashierMode
      : false;

  return (
    <Card testID="cashier-station-settings-card">
      <CardHeader
        icon="receipt"
        title="Billing & Cashier Station"
        subtitle="Choose where payments and official receipts are collected"
      />
      <CardContent>
        {showSkeletons ? (
          <SkeletonList rows={2} />
        ) : (
          <View style={styles.cardContainer}>
            <View style={styles.selectorGrid}>
              {CASHIER_MODE_OPTIONS.map((opt) => {
                const isSelected = cashierMode === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => onChangeCashierMode(opt.id)}
                    style={({ pressed, hovered }: HoverablePressableState) => [
                      styles.modeCard,
                      isSelected && styles.modeCardSelected,
                      hovered && !isSelected && styles.modeCardHovered,
                      pressed && styles.modeCardPressed,
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected }}
                    accessibilityLabel={`${opt.label} (${opt.badge})`}
                  >
                    <View style={styles.modeCardHeader}>
                      <View style={styles.modeCardIconTitle}>
                        <View
                          style={[
                            styles.modeIconWrap,
                            isSelected && styles.modeIconWrapSelected,
                          ]}
                        >
                          <Icon
                            name={opt.icon}
                            size={theme.sizes.iconSm}
                            color={
                              isSelected ? theme.colors.primary : theme.colors.textMuted
                            }
                          />
                        </View>
                        <View style={styles.modeTitleGroup}>
                          <ThemedText
                            variant="smallBold"
                            color={isSelected ? theme.colors.primaryDark : theme.colors.text}
                          >
                            {opt.label}
                          </ThemedText>
                          <Badge
                            label={opt.badge}
                            variant={isSelected ? 'primary' : 'neutral'}
                            size="sm"
                          />
                        </View>
                      </View>

                      <View
                        style={[
                          styles.radioOuter,
                          isSelected && styles.radioOuterSelected,
                        ]}
                      >
                        {isSelected ? <View style={styles.radioInner} /> : null}
                      </View>
                    </View>

                    <ThemedText
                      variant="caption"
                      color={theme.colors.textMuted}
                      style={styles.modeDescription}
                    >
                      {opt.description}
                    </ThemedText>
                  </Pressable>
                );
              })}
            </View>

            {onSave && (isDirty || saving) ? (
              <View style={styles.actionsEnd}>
                <Button
                  title="Save billing station preferences"
                  onPress={onSave}
                  loading={saving}
                  disabled={saving}
                />
              </View>
            ) : null}
          </View>
        )}
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  cardContainer: {
    gap: theme.spacing.md,
  },
  selectorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  modeCard: {
    flex: 1,
    minWidth: 260,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    ...(webTransition(['background-color', 'border-color']) as any),
  },
  modeCardHovered: {
    borderColor: theme.colors.primaryBorder,
    backgroundColor: theme.colors.surface,
  },
  modeCardSelected: {
    backgroundColor: theme.colors.primarySubtle,
    borderColor: theme.colors.primary,
  },
  modeCardPressed: {
    opacity: 0.85,
  },
  modeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  modeCardIconTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm + 2,
    flex: 1,
    minWidth: 0,
  },
  modeIconWrap: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...(webTransition(['background-color']) as any),
  },
  modeIconWrapSelected: {
    backgroundColor: theme.colors.primaryLight,
  },
  modeTitleGroup: {
    gap: theme.spacing.xs,
    flex: 1,
    minWidth: 0,
  },
  modeDescription: {
    lineHeight: 18,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: theme.radii.full,
    borderWidth: 2,
    borderColor: theme.colors.borderDark,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  radioOuterSelected: {
    borderColor: theme.colors.primary,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
  },
  actionsEnd: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: theme.spacing.xs,
  },
});
