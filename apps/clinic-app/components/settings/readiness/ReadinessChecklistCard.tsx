import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Badge, Button, Card, CardContent, CardHeader, Icon, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import type { ReadinessCheckItem } from '../types';

export interface ReadinessChecklistCardProps {
  checks: ReadinessCheckItem[];
  uploadingLto: boolean;
  onAction: (check: ReadinessCheckItem) => void;
}

export default function ReadinessChecklistCard({
  checks,
  uploadingLto,
  onAction,
}: ReadinessChecklistCardProps) {
  return (
    <Card testID="readiness-checklist-card">
      <CardHeader
        title="Facility Opening Checklist"
        subtitle="Mandatory items must pass before daily clinic operations and directory submission."
        icon="clipboardCheck"
      />
      <CardContent>
        <View style={styles.checklist}>
          {checks.map((check) => {
            const isPassed = check.status === 'passed';
            const isFailed = check.status === 'failed';

            return (
              <View key={check.id} style={styles.checkRow}>
                <View style={styles.checkIconCol}>
                  <Icon
                    name={isPassed ? 'checkCircle' : isFailed ? 'close' : 'alertCircle'}
                    size={theme.sizes.iconMd}
                    color={
                      isPassed
                        ? theme.colors.success
                        : isFailed
                        ? theme.colors.emergency
                        : theme.colors.warning
                    }
                  />
                </View>

                <View style={styles.checkDetailsCol}>
                  <View style={styles.checkTitleRow}>
                    <ThemedText variant="bodyBold">{check.title}</ThemedText>
                    {!isPassed ? (
                      check.required ? (
                        <Badge label="Required" variant="emergency" size="sm" />
                      ) : (
                        <Badge label="Optional" variant="neutral" size="sm" />
                      )
                    ) : null}
                  </View>
                  <ThemedText variant="small" color={theme.colors.textSecondary}>
                    {check.description}
                  </ThemedText>
                </View>

                <View style={styles.checkActionCol}>
                  <Button
                    title={check.actionLabel || 'Configure'}
                    variant={isPassed ? 'ghost' : 'secondary'}
                    size="sm"
                    loading={check.id === 'dohLto' && uploadingLto}
                    onPress={() => onAction(check)}
                  />
                </View>
              </View>
            );
          })}
        </View>
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  checklist: {
    gap: theme.spacing.md,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.sm,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.border,
    gap: theme.spacing.md,
  },
  checkIconCol: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkDetailsCol: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  checkTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  checkActionCol: {
    alignItems: 'flex-end',
  },
});
