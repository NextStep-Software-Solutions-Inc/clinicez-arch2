import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '@ui/ThemedText';
import MarkdownText from '@ui/MarkdownText';
import { useAppTheme } from '../../contexts/ThemeContext';

interface ProfileReadOnlyFieldProps {
  label: string;
  value?: string | null;
  /** Render the field value as sanitized clinical Markdown instead of raw plain text. */
  markdown?: boolean;
  /** Fallback text displayed when value is missing/empty (defaults to '—'). */
  emptyText?: string;
}

export default function ProfileReadOnlyField({
  label,
  value,
  markdown = false,
  emptyText = '—',
}: ProfileReadOnlyFieldProps) {
  const { colors, spacing } = useAppTheme();
  const hasValue = Boolean(value && value.trim().length > 0);

  return (
    <View style={[styles.container, { marginBottom: spacing.md }]}>
      <ThemedText
        variant="captionBold"
        color="textMuted"
        style={styles.label}
      >
        {label}
      </ThemedText>
      {markdown && hasValue ? (
        <MarkdownText size="body" compact color="text">
          {value}
        </MarkdownText>
      ) : (
        <ThemedText variant="body" style={{ color: hasValue ? colors.text : colors.textMuted }}>
          {hasValue ? value : emptyText}
        </ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {},
  label: {
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
});
