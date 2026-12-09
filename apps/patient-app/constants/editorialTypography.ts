import { StyleSheet } from 'react-native';
import { fontSizeScale } from '@clinicez/design-tokens';

/**
 * Lighter editorial typographic refinements for Health Records, Messages,
 * Notifications, and their sub-screens. Uses regular (400) and medium (500)
 * Geist faces to avoid heavy bold visual noise and harmonize with generous
 * open-canvas sectional spacing.
 */
export const editorialType = StyleSheet.create({
  hero: {
    fontWeight: '500',
    letterSpacing: -0.45,
  },
  sectionTitle: {
    fontSize: fontSizeScale.lg,
    lineHeight: 24,
    fontWeight: '500',
    letterSpacing: -0.15,
  },
  eyebrow: {
    fontSize: fontSizeScale.xs,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  rowTitle: {
    fontSize: fontSizeScale.md,
    lineHeight: 20,
    fontWeight: '500',
    letterSpacing: -0.1,
  },
  rowTitleRead: {
    fontSize: fontSizeScale.md,
    lineHeight: 20,
    fontWeight: '400',
    letterSpacing: 0,
  },
  body: {
    fontSize: fontSizeScale.md,
    lineHeight: 22,
    fontWeight: '400',
  },
  subtitle: {
    fontSize: fontSizeScale.sm,
    lineHeight: 20,
    fontWeight: '400',
  },
  metricValue: {
    fontSize: fontSizeScale['2xl'],
    lineHeight: 28,
    fontWeight: '500',
    letterSpacing: -0.4,
  },
  metricLabel: {
    fontSize: fontSizeScale.xs,
    lineHeight: 16,
    fontWeight: '400',
  },
  actionLabel: {
    fontSize: fontSizeScale.sm,
    lineHeight: 18,
    fontWeight: '500',
  },
});
