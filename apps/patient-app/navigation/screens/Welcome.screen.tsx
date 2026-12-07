import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';
import ThemedText from '@ui/ThemedText';
import Button from '@ui/Button';
import Card from '@ui/Card';
import { AppIcon } from '@ui/Icon';
import ClinicEzMark from '@ui/ClinicEzMark';

export default function WelcomeScreen() {
  const navigation = useNavigation<any>();
  const { colors, spacing } = useAppTheme();
  const layout = useScreenLayout();

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.page,
          {
            paddingHorizontal: layout.horizontalPadding,
            paddingVertical: layout.isCompact ? spacing['2xl'] : spacing['3xl'],
            maxWidth: layout.getPaddedColumnMaxWidth(SCREEN_MAX_WIDTH.form),
          },
        ]}
      >
      <View style={[styles.hero, { gap: spacing.md }]}>
        <View style={[styles.featureHeader, { gap: spacing.sm }]}>
          <ClinicEzMark size={36} variant="inverted" />
          <ThemedText variant="captionBold" color="primary" style={styles.brand}>
            Clinic EZ
          </ThemedText>
        </View>
        <ThemedText variant="display">
          Healthcare made simple, personal, and mobile.
        </ThemedText>
        <ThemedText variant="body" color="textSecondary" style={styles.subtitle}>
          Complete your onboarding to access appointments, records, and secure care
          from your phone.
        </ThemedText>
      </View>

      <Card padding="lg" elevation="sm" style={[styles.card, { gap: spacing.lg }]}>
        <View style={[styles.feature, { gap: spacing.xs }]}>
          <View style={[styles.featureHeader, { gap: spacing.xs }]}>
            <AppIcon name="activity" size={20} color="primary" />
            <ThemedText variant="bodyBold">Fast access</ThemedText>
          </View>
          <ThemedText variant="small" color="textSecondary">
            Start your care journey quickly with a clean, guided experience.
          </ThemedText>
        </View>

        <View style={[styles.feature, { gap: spacing.xs }]}>
          <View style={[styles.featureHeader, { gap: spacing.xs }]}>
            <AppIcon name="shield" size={20} color="primary" />
            <ThemedText variant="bodyBold">Secure records</ThemedText>
          </View>
          <ThemedText variant="small" color="textSecondary">
            Keep your health data protected and available when you need it.
          </ThemedText>
        </View>

        <View style={[styles.feature, { gap: spacing.xs }]}>
          <View style={[styles.featureHeader, { gap: spacing.xs }]}>
            <AppIcon name="heartPulse" size={20} color="primary" />
            <ThemedText variant="bodyBold">Patient first</ThemedText>
          </View>
          <ThemedText variant="small" color="textSecondary">
            Designed for clarity, calm, and confidence at every step.
          </ThemedText>
        </View>
      </Card>

      <Button
        label="Get started"
        variant="primary"
        size="lg"
        fullWidth
        onPress={() =>
          navigation.navigate('Onboarding', {
            screen: 'Onboard',
          })
        }
      />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  page: {
    flex: 1,
    width: '100%',
    alignSelf: 'center',
    justifyContent: 'space-between',
  },
  hero: {
    marginTop: 16,
  },
  brand: {
    letterSpacing: 1.6,
    textTransform: 'uppercase',
  },
  subtitle: {
    maxWidth: 340,
  },
  card: {
    width: '100%',
  },
  feature: {},
  featureHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});