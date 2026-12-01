import React from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Badge,
  CollapsibleSection,
  Icon,
  Input,
  Switch,
  ThemedText,
} from '../../ui';
import { theme } from '../../../constants/theme';
import { ClinicCustomFieldDefinition, VisibilityRule } from '../../../services/clinicService';
import { Chip, FieldGroup } from '../common';
import {
  BOOLEAN_OPERATORS,
  OPERATORS,
  STATIC_FIELD_OPTIONS,
  formatLiveRulePreview,
} from './fieldModalValidation';

export interface VisibilityRuleBuilderSectionProps {
  hasVisibilityRule: boolean;
  onToggleVisibilityRule: (val: boolean) => void;
  ruleSource: 'custom_field' | 'static';
  onChangeRuleSource: (src: 'custom_field' | 'static') => void;
  ruleField: string;
  onSelectRuleField: (key: string) => void;
  onSelectStaticField: (key: string) => void;
  ruleOperator: VisibilityRule['operator'];
  onChangeRuleOperator: (op: VisibilityRule['operator']) => void;
  ruleValue: string;
  onChangeRuleValue: (val: string) => void;
  onBlurRuleValue: () => void;
  candidateParentFields: ClinicCustomFieldDefinition[];
  isParentBoolean: boolean;
  ruleFieldError?: string | null;
  ruleOperatorError?: string | null;
  ruleValueError?: string | null;
}

export default function VisibilityRuleBuilderSection({
  hasVisibilityRule,
  onToggleVisibilityRule,
  ruleSource,
  onChangeRuleSource,
  ruleField,
  onSelectRuleField,
  onSelectStaticField,
  ruleOperator,
  onChangeRuleOperator,
  ruleValue,
  onChangeRuleValue,
  onBlurRuleValue,
  candidateParentFields,
  isParentBoolean,
  ruleFieldError,
  ruleOperatorError,
  ruleValueError,
}: VisibilityRuleBuilderSectionProps) {
  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionHeaderRow}>
        <View style={styles.rowAlign}>
          <Icon name="eye" size={theme.sizes.iconSm} color={theme.colors.primary} />
          <ThemedText variant="bodyBold">Show Only For Specific Answers</ThemedText>
        </View>
        <Switch
          value={hasVisibilityRule}
          onValueChange={onToggleVisibilityRule}
          accessibilityLabel="Show Only For Specific Answers"
        />
      </View>

      <CollapsibleSection expanded={hasVisibilityRule}>
        <View style={styles.ruleBuilderBody}>
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Only show this question when an earlier answer matches your condition.
          </ThemedText>

          <FieldGroup label="Check Answer From">
            <View style={styles.chipRow}>
              <Chip
                label="Another Registration Question"
                active={ruleSource === 'custom_field'}
                onPress={() => onChangeRuleSource('custom_field')}
              />
              <Chip
                label="Basic Patient Info"
                active={ruleSource === 'static'}
                onPress={() => onChangeRuleSource('static')}
              />
            </View>
          </FieldGroup>

          <FieldGroup label="Question to Check">
            {ruleSource === 'static' ? (
              <View style={styles.chipRow}>
                {STATIC_FIELD_OPTIONS.map((opt) => (
                  <Chip
                    key={opt.key}
                    label={opt.label}
                    active={ruleField === opt.key}
                    onPress={() => onSelectStaticField(opt.key)}
                  />
                ))}
              </View>
            ) : (
              <View style={styles.chipRow}>
                {candidateParentFields.length === 0 ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    No other registration questions created yet.
                  </ThemedText>
                ) : (
                  candidateParentFields.map((f) => (
                    <Chip
                      key={f.fieldKey}
                      label={`${f.label} (${f.fieldKey})`}
                      active={ruleField === f.fieldKey}
                      onPress={() => onSelectRuleField(f.fieldKey)}
                    />
                  ))
                )}
              </View>
            )}
            {ruleFieldError ? (
              <ThemedText variant="caption" color={theme.colors.emergency}>
                {ruleFieldError}
              </ThemedText>
            ) : null}
          </FieldGroup>

          <FieldGroup label="Condition">
            <View style={styles.chipRow}>
              {(isParentBoolean ? BOOLEAN_OPERATORS : OPERATORS).map((op) => (
                <Chip
                  key={op.key}
                  label={op.label}
                  active={ruleOperator === op.key}
                  onPress={() => onChangeRuleOperator(op.key as VisibilityRule['operator'])}
                />
              ))}
            </View>
            {ruleOperatorError ? (
              <ThemedText variant="caption" color={theme.colors.emergency}>
                {ruleOperatorError}
              </ThemedText>
            ) : null}
          </FieldGroup>

          {ruleOperator !== 'not_empty' &&
            (isParentBoolean ? (
              <FieldGroup label="Answer That Shows This Question">
                <View style={styles.chipRow}>
                  <Chip
                    label="Yes"
                    active={ruleValue === 'true'}
                    onPress={() => onChangeRuleValue('true')}
                  />
                  <Chip
                    label="No"
                    active={ruleValue === 'false'}
                    onPress={() => onChangeRuleValue('false')}
                  />
                </View>
                {ruleValueError ? (
                  <ThemedText variant="caption" color={theme.colors.emergency}>
                    {ruleValueError}
                  </ThemedText>
                ) : null}
              </FieldGroup>
            ) : (
              <Input
                label="Answer That Shows This Question"
                required
                value={ruleValue}
                onChangeText={onChangeRuleValue}
                onBlur={onBlurRuleValue}
                error={ruleValueError || undefined}
                placeholder={
                  ruleOperator === 'in'
                    ? 'Enter matching answers separated by commas'
                    : 'Enter matching answer'
                }
              />
            ))}

          <View style={styles.previewBox}>
            <ThemedText variant="captionBold" color={theme.colors.warningText}>
              Rule Preview
            </ThemedText>
            {ruleField ? (
              <Badge
                label={formatLiveRulePreview(ruleField, ruleOperator, ruleValue, isParentBoolean)}
                variant="warning"
                size="md"
              />
            ) : (
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Choose a question above to preview when this will appear.
              </ThemedText>
            )}
          </View>
        </View>
      </CollapsibleSection>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
    gap: theme.spacing.sm,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: theme.sizes.touchTarget,
  },
  rowAlign: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  ruleBuilderBody: {
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  previewBox: {
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    gap: theme.spacing.xs,
  },
});
