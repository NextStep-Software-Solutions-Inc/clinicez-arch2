import { StyleSheet, View } from 'react-native';
import Chip from '@ui/Chip';
import ThemedText from '@ui/ThemedText';
import { editorialType } from 'constants/editorialTypography';
import { useAppTheme } from 'contexts/ThemeContext';
import {
  SHARE_REDEMPTION_OPTIONS,
  SHARE_REDEMPTIONS_EXPLANATION,
  redemptionLabel,
  type ShareRedemptions,
} from 'services/sharing/redemptions';

interface RedemptionPickerProps {
  value: ShareRedemptions;
  onChange: (value: ShareRedemptions) => void;
  title?: string;
}

/** "How many scans?" selector for the rotating share QR. */
export default function RedemptionPicker({
  value,
  onChange,
  title = 'How many scans?',
}: RedemptionPickerProps) {
  const { spacing } = useAppTheme();

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ gap: spacing.xxs }}>
        <ThemedText variant="h3" style={editorialType.sectionTitle}>
          {title}
        </ThemedText>
        <ThemedText variant="small" color="textSecondary" style={editorialType.subtitle}>
          {SHARE_REDEMPTIONS_EXPLANATION}
        </ThemedText>
      </View>

      <View accessibilityRole="radiogroup" style={[styles.options, { gap: spacing.sm }]}>
        {SHARE_REDEMPTION_OPTIONS.map((option) => {
          const selected = option === value;
          return (
            <Chip
              key={option}
              label={redemptionLabel(option)}
              accessibilityRole="radio"
              accessibilityLabel={redemptionLabel(option)}
              active={selected}
              variant={selected ? 'solid' : 'outline'}
              tone="primary"
              size="md"
              onPress={() => onChange(option)}
            />
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  options: { flexDirection: 'row', flexWrap: 'wrap' },
});
