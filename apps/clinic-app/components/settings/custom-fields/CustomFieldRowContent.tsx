import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Badge, type BadgeVariant, Button, ThemedText } from '../../ui';
import { theme } from '../../../constants/theme';
import {
  ClinicCustomFieldDefinition,
  ConditionalOptionsConfig,
  VisibilityRule,
} from '../../../services/clinicService';
import { resolveCustomFieldPlaceholderPresentation } from '../../custom-fields/DynamicCustomFieldsRenderer';
import { DATA_TYPE_LABELS, formatRuleBadgeLabel } from './fieldModalValidation';

const FIELD_TYPE_BADGE: Record<ClinicCustomFieldDefinition['dataType'], BadgeVariant> = {
  Text: 'neutral',
  Number: 'primary',
  Date: 'warning',
  Boolean: 'success',
  Select: 'purple',
};

export interface CustomFieldRowContentProps {
  field: ClinicCustomFieldDefinition;
  allFields: ClinicCustomFieldDefinition[];
  isCompact: boolean;
  onEdit: (field: ClinicCustomFieldDefinition) => void;
  onDelete: (id: string) => void;
}

export default function CustomFieldRowContent({
  field,
  allFields,
  isCompact,
  onEdit,
  onDelete,
}: CustomFieldRowContentProps) {
  let options: string[] = [];
  if (field.optionsJson) {
    try {
      const parsed = JSON.parse(field.optionsJson);
      options = Array.isArray(parsed) ? parsed : [];
    } catch {
      options = [];
    }
  }

  let visibilityRule: VisibilityRule | null = null;
  if (field.visibilityRuleJson) {
    try {
      visibilityRule = JSON.parse(field.visibilityRuleJson);
    } catch {
      visibilityRule = null;
    }
  }

  let conditionalOptions: ConditionalOptionsConfig | null = null;
  if (field.conditionalOptionsJson) {
    try {
      conditionalOptions = JSON.parse(field.conditionalOptionsJson);
    } catch {
      conditionalOptions = null;
    }
  }

  const isSingleLineField =
    field.dataType === 'Text' || field.dataType === 'Number' || field.dataType === 'Date';
  const placeholderPresentation = isSingleLineField
    ? resolveCustomFieldPlaceholderPresentation(field.placeholder, field.dataType)
    : null;

  return (
    <>
      <View style={styles.fieldInfoCol}>
        <View style={styles.fieldTitleRow}>
          <ThemedText variant="bodyBold">{field.label}</ThemedText>
          <Badge
            label={DATA_TYPE_LABELS[field.dataType] || field.dataType}
            variant={FIELD_TYPE_BADGE[field.dataType] || 'neutral'}
            size="sm"
          />
          <Badge
            label={field.isRequired ? 'Required' : 'Optional'}
            variant={field.isRequired ? 'emergency' : 'neutral'}
            size="sm"
          />
          {placeholderPresentation?.isExpandedHint ? (
            <Badge label="Expanded Guidance" variant="primary" size="sm" />
          ) : null}
          {visibilityRule ? (
            <Badge
              label={formatRuleBadgeLabel(visibilityRule, allFields)}
              variant="warning"
              size="sm"
            />
          ) : null}
          {conditionalOptions ? (
            <Badge
              label={`Depends on ${conditionalOptions.parentField}`}
              variant="purple"
              size="sm"
            />
          ) : null}
        </View>

        <ThemedText variant="caption" color={theme.colors.textMuted}>
          Field ID: {field.fieldKey} · Group: {field.category || 'General'}
          {field.placeholder ? ` · Help text: "${field.placeholder}"` : ''}
        </ThemedText>

        {options.length > 0 && (
          <ThemedText variant="caption" color={theme.colors.textSecondary}>
            Choices: {options.join(', ')}
          </ThemedText>
        )}
      </View>

      <View style={[styles.actionButtonGroup, isCompact && styles.actionButtonGroupMobile]}>
        <Button
          title="Edit"
          variant="secondary"
          size="sm"
          icon="edit"
          style={isCompact ? styles.flexBtn : undefined}
          onPress={() => onEdit(field)}
        />
        <Button
          title="Delete"
          variant="dangerGhost"
          size="sm"
          icon="trash"
          style={isCompact ? styles.flexBtn : undefined}
          onPress={() => onDelete(field.id)}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  fieldInfoCol: {
    flex: 1,
    minWidth: 240,
    gap: theme.spacing.xs,
  },
  fieldTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  actionButtonGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  actionButtonGroupMobile: {
    width: '100%',
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
    paddingTop: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  flexBtn: {
    flex: 1,
  },
});
