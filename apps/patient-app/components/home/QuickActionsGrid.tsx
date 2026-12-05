import React, { memo } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { AppIcon } from '../ui/Icon';
import type { IconName } from '../ui/iconNames';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';

export type QuickActionKey = 'reach_dr' | 'services' | 'records' | 'prescriptions';

interface QuickActionItem {
  key: QuickActionKey;
  title: string;
  subtitle: string;
  icon: IconName;
  tone: 'mint' | 'lavender';
}

const QUICK_ACTIONS: readonly QuickActionItem[] = [
  {
    key: 'reach_dr',
    title: 'Messages',
    subtitle: 'Clinic chat',
    icon: 'chat',
    tone: 'mint',
  },
  {
    key: 'services',
    title: 'Services',
    subtitle: 'Browse care',
    icon: 'squarePlus',
    tone: 'mint',
  },
  {
    key: 'records',
    title: 'Records',
    subtitle: 'Visits & labs',
    icon: 'folderHeart',
    tone: 'lavender',
  },
  {
    key: 'prescriptions',
    title: 'Prescriptions',
    subtitle: 'My medicines',
    icon: 'clipboardPen',
    tone: 'mint',
  },
];

export interface QuickActionsGridProps {
  onSelectAction: (action: QuickActionKey) => void;
  onSelfServicePress?: () => void;
}

function QuickActionsGridComponent({ onSelectAction }: QuickActionsGridProps) {
  const { colors, typography, radii, spacing } = useClinicalEmpathyTheme();
  const { width } = useWindowDimensions();
  const isNarrow = width < 420;

  return (
    <View style={{ gap: spacing.sm }}>
      <Text style={[typography.headlineSm, { color: colors.navyText }]}>Quick Actions</Text>

      <View
        style={[
          isNarrow ? styles.gridWrap : styles.gridRow,
          { gap: spacing.sm },
        ]}
      >
        {QUICK_ACTIONS.map((item) => {
          const badgeBg = item.tone === 'lavender' ? colors.lavenderSoftBg : colors.mintSoftBg;
          const iconColor = item.tone === 'lavender' ? colors.lavenderIcon : colors.primary;

          return (
            <Pressable
              key={item.key}
              onPress={() => onSelectAction(item.key)}
              accessibilityRole="button"
              accessibilityLabel={`${item.title}, ${item.subtitle}`}
              style={(state) => {
                const hovered = Boolean((state as { hovered?: boolean }).hovered);
                return [
                  isNarrow ? styles.cardTwoCol : styles.cardRow,
                  {
                    backgroundColor: hovered ? colors.surfaceLow : colors.surface,
                    borderColor: colors.borderSubtle,
                    borderRadius: radii.lg,
                    paddingVertical: spacing.md,
                    paddingHorizontal: spacing.xs,
                    gap: spacing.xs,
                    opacity: state.pressed ? 0.85 : 1,
                  },
                ];
              }}
            >
              <View
                style={[
                  styles.iconBadge,
                  {
                    backgroundColor: badgeBg,
                    borderRadius: radii.full,
                    marginBottom: spacing.xxs,
                  },
                ]}
              >
                <AppIcon name={item.icon} size={19} color={iconColor} />
              </View>
              <Text
                numberOfLines={1}
                style={[typography.labelMd, styles.centerText, { color: colors.navyText }]}
              >
                {item.title}
              </Text>
              <Text
                numberOfLines={1}
                style={[typography.bodySm, styles.centerText, { color: colors.mutedText }]}
              >
                {item.subtitle}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gridRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
  },
  cardRow: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTwoCol: {
    width: '48%',
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 0,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBadge: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerText: {
    textAlign: 'center',
  },
});

export const QuickActionsGrid = memo(QuickActionsGridComponent);
export default QuickActionsGrid;
