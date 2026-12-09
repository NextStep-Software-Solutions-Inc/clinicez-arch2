import React, { memo } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useScreenLayout } from '../../hooks/useScreenLayout';
import BackButton from '../ui/BackButton';
import Button from '../ui/Button';
import ClinicEzLogo from '../ui/ClinicEzLogo';
import ThemedText from '../ui/ThemedText';

export interface BookingSeamlessHeaderProps {
  scrollY?: Animated.Value;
  isConfirmedStep: boolean;
  showBrandOnConfirmed?: boolean;
  maxContentWidth?: number;
  horizontalPadding?: number;
  onBackPress: () => void;
  onDonePress: () => void;
}

/**
 * Sticky seamless top bar matching `colors.background` even while scrolling
 * so no stark white surface bar appears over scrolled content.
 */
function BookingSeamlessHeaderComponent({
  isConfirmedStep,
  showBrandOnConfirmed = true,
  maxContentWidth,
  horizontalPadding,
  onBackPress,
  onDonePress,
}: BookingSeamlessHeaderProps) {
  const { colors, spacing } = useAppTheme();
  const layout = useScreenLayout();

  return (
    <View
      style={[
        styles.wrapper,
        {
          backgroundColor: colors.background,
          paddingHorizontal: horizontalPadding ?? layout.horizontalPadding,
          paddingVertical: spacing.sm + spacing.xxs,
        },
      ]}
    >
      <View
        style={[
          styles.innerContainer,
          maxContentWidth ? { maxWidth: maxContentWidth, alignSelf: 'center' } : null,
        ]}
      >
        {isConfirmedStep ? (
          <View style={styles.row}>
            {showBrandOnConfirmed ? (
              <ClinicEzLogo size={32} variant="inverted" showWordmark />
            ) : (
              <ThemedText variant="h3" color="text">
                Booking Submitted
              </ThemedText>
            )}

            <Button
              label="Done"
              variant="secondary"
              size="sm"
              shape="pill"
              icon="check"
              accessibilityLabel="Done"
              onPress={onDonePress}
            />
          </View>
        ) : (
          <View style={styles.row}>
            <View style={[styles.leftCluster, { gap: spacing.md }]}>
              <BackButton onPress={onBackPress} />
              <ThemedText variant="h3" color="text" truncate>
                Book Appointment
              </ThemedText>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    position: 'relative',
    zIndex: 10,
  },
  innerContainer: {
    width: '100%',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  leftCluster: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
});

export const BookingSeamlessHeader = memo(BookingSeamlessHeaderComponent);
export default BookingSeamlessHeader;
