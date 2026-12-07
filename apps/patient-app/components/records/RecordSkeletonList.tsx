import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { Skeleton } from '../ui/Skeleton';

export interface RecordSkeletonListProps {
  count?: number;
  padded?: boolean;
}

export const RecordSkeletonList: React.FC<RecordSkeletonListProps> = ({
  count = 4,
  padded = false,
}) => {
  const { colors, spacing, radii } = useAppTheme();

  return (
    <View
      style={[
        styles.container,
        {
          padding: padded ? spacing.lg : 0,
        },
      ]}
    >
      {Array.from({ length: count }).map((_, idx) => (
        <View
          key={idx}
          style={[
            styles.row,
            {
              paddingVertical: spacing.md,
              paddingHorizontal: spacing.xs,
              gap: spacing.sm,
              borderBottomWidth: idx < count - 1 ? StyleSheet.hairlineWidth : 0,
              borderBottomColor: colors.borderLight,
            },
          ]}
        >
          <View style={[styles.topRow, { gap: spacing.md }]}>
            <Skeleton width={40} height={40} radius={radii.full} />
            <View style={[styles.details, { gap: spacing.xs }]}>
              <View style={[styles.badgeRow, { gap: spacing.xs }]}>
                <Skeleton width="55%" height={16} radius={radii.sm} />
                <Skeleton width={60} height={18} radius={radii.full} />
              </View>
              <Skeleton width="40%" height={12} radius={radii.sm} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
};

export default RecordSkeletonList;

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  row: {
    width: '100%',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  details: {
    flex: 1,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
