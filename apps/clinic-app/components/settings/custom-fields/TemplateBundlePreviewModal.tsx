import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Icon,
  Modal,
  SkeletonList,
  ThemedText,
} from '../../ui';
import { theme } from '../../../constants/theme';
import type { CustomFieldTemplateDto } from '../../../services/clinicService';
import { resolveCustomFieldPlaceholderPresentation } from '../../custom-fields/DynamicCustomFieldsRenderer';
import { FIELD_TYPE_BADGE } from './CustomFieldRowContent';
import {
  DATA_TYPE_LABELS,
  formatRuleBadgeLabel,
  parseConditionalOptions,
  parseCustomFieldOptions,
  parseVisibilityRule,
  sortCustomFieldsByDisplayOrder,
} from './fieldModalValidation';
import type { TemplateBundlePreset } from './QuestionSetTemplatesCard';

const DATE_BOUNDARY_BADGE_LABELS: Record<string, string> = {
  pastOrToday: 'Past or Today',
  futureOrToday: 'Today or Future',
  futureOnly: 'Future Only',
};

export interface TemplateBundlePreviewModalProps {
  visible: boolean;
  bundle: TemplateBundlePreset | null;
  template: CustomFieldTemplateDto | null;
  loading: boolean;
  loadError: string | null;
  onRetry: () => void;
  existingFieldKeys: ReadonlySet<string>;
  isInstalling: boolean;
  installDisabled?: boolean;
  onInstall: (templateKey: string) => void | Promise<void>;
  onClose: () => void;
}

export default function TemplateBundlePreviewModal({
  visible,
  bundle,
  template,
  loading,
  loadError,
  onRetry,
  existingFieldKeys,
  isInstalling,
  installDisabled = false,
  onInstall,
  onClose,
}: TemplateBundlePreviewModalProps) {
  const sortedFields = useMemo(
    () => sortCustomFieldsByDisplayOrder(template?.fields ?? []),
    [template]
  );

  const requiredCount = useMemo(
    () => sortedFields.filter((f) => f.isRequired).length,
    [sortedFields]
  );

  const alreadyInstalledCount = useMemo(
    () =>
      sortedFields.filter((f) => existingFieldKeys.has(f.fieldKey.toLowerCase())).length,
    [sortedFields, existingFieldKeys]
  );

  const questionCount = template ? template.fieldCount ?? sortedFields.length : null;
  const questionCountLabel =
    questionCount !== null
      ? `${questionCount} ${questionCount === 1 ? 'Question' : 'Questions'}`
      : bundle?.badge;

  const modalTitle = bundle?.title || template?.name || 'Question Set Preview';
  const modalSubtitle = template?.description || bundle?.subtitle;

  return (
    <Modal
      visible={visible}
      onClose={isInstalling ? undefined : onClose}
      backdropDismissible={!isInstalling}
      title={modalTitle}
      subtitle={modalSubtitle}
      maxWidth={720}
      testID="template-bundle-preview-modal"
      headerExtra={
        questionCountLabel ? (
          <View style={styles.headerBadgesRow}>
            <Badge label={questionCountLabel} variant="purple" size="sm" />
            {template && requiredCount > 0 ? (
              <Badge label={`${requiredCount} Required`} variant="emergency" size="sm" />
            ) : null}
            {template && alreadyInstalledCount > 0 ? (
              <Badge
                label={`${alreadyInstalledCount} Already Added`}
                variant="success"
                icon="check"
                size="sm"
              />
            ) : null}
          </View>
        ) : undefined
      }
      footer={
        <View style={styles.footerRow}>
          <Button
            title="Close"
            variant="ghost"
            onPress={onClose}
            disabled={isInstalling}
          />
          <Button
            title={isInstalling ? 'Adding...' : 'Add Question Set'}
            variant="primary"
            icon="plus"
            loading={isInstalling}
            disabled={installDisabled || isInstalling || !bundle}
            onPress={() => {
              if (bundle) {
                void onInstall(bundle.key);
              }
            }}
          />
        </View>
      }
    >
      {loading && !template ? (
        <View style={styles.stateContainer} testID="template-preview-loading">
          <SkeletonList rows={4} />
        </View>
      ) : loadError && !template ? (
        <ErrorState
          compact
          title="Could not load question set preview"
          message={loadError}
          onRetry={onRetry}
        />
      ) : !template || sortedFields.length === 0 ? (
        <EmptyState
          icon="clipboard"
          title="No questions in this set"
          description="This ready-made question set does not currently include any registration questions."
        />
      ) : (
        <View style={styles.fieldsList} testID="template-preview-fields-list">
          {alreadyInstalledCount > 0 ? (
            <View style={styles.infoBanner}>
              <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.info} />
              <ThemedText variant="caption" color={theme.colors.infoText} style={styles.flex1}>
                {alreadyInstalledCount} of {sortedFields.length}{' '}
                {sortedFields.length === 1 ? 'question is' : 'questions are'} already in your
                active list. Adding this set will update matching Field IDs without creating
                duplicates.
              </ThemedText>
            </View>
          ) : null}

          {sortedFields.map((field, index) => {
            const options = parseCustomFieldOptions(field.optionsJson);
            const visibilityRule = parseVisibilityRule(field.visibilityRuleJson);
            const conditionalOptions = parseConditionalOptions(field.conditionalOptionsJson);
            const cascadingEntries = conditionalOptions
              ? Object.entries(conditionalOptions.mapping)
              : [];
            const isSingleLineField =
              field.dataType === 'Text' ||
              field.dataType === 'Number' ||
              field.dataType === 'Date';
            const placeholderPresentation = isSingleLineField
              ? resolveCustomFieldPlaceholderPresentation(field.placeholder, field.dataType)
              : null;
            const isAlreadyAdded = existingFieldKeys.has(field.fieldKey.toLowerCase());

            return (
              <View
                key={field.fieldKey}
                style={styles.fieldCard}
                testID={`template-preview-field-${field.fieldKey}`}
              >
                <View style={styles.fieldHeaderRow}>
                  <View style={styles.orderPill}>
                    <ThemedText variant="captionBold" color={theme.colors.primaryDark}>
                      {index + 1}
                    </ThemedText>
                  </View>
                  <View style={styles.fieldTitleBlock}>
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
                      {field.category ? (
                        <Badge label={field.category} variant="outline" size="sm" />
                      ) : null}
                      {field.dataType === 'Date' &&
                      field.boundaryMode &&
                      DATE_BOUNDARY_BADGE_LABELS[field.boundaryMode] ? (
                        <Badge
                          label={DATE_BOUNDARY_BADGE_LABELS[field.boundaryMode]}
                          variant="info"
                          size="sm"
                        />
                      ) : null}
                      {placeholderPresentation?.isExpandedHint ? (
                        <Badge label="Expanded Guidance" variant="primary" size="sm" />
                      ) : null}
                      {visibilityRule ? (
                        <Badge
                          label={formatRuleBadgeLabel(visibilityRule, sortedFields)}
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
                      {isAlreadyAdded ? (
                        <Badge
                          label="Already Added"
                          variant="success"
                          icon="check"
                          size="sm"
                        />
                      ) : null}
                    </View>

                    <ThemedText variant="caption" color={theme.colors.textMuted}>
                      Field ID: {field.fieldKey}
                      {field.placeholder ? ` · Help text: "${field.placeholder}"` : ''}
                    </ThemedText>
                  </View>
                </View>

                {options.length > 0 ? (
                  <View style={styles.optionsSection}>
                    <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                      Choices ({options.length})
                    </ThemedText>
                    <View style={styles.optionChipList}>
                      {options.map((opt) => (
                        <View key={opt} style={styles.optionPill}>
                          <ThemedText variant="caption" color={theme.colors.text}>
                            {opt}
                          </ThemedText>
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}

                {conditionalOptions &&
                (cascadingEntries.length > 0 ||
                  (conditionalOptions.defaultOptions &&
                    conditionalOptions.defaultOptions.length > 0)) ? (
                  <View style={styles.cascadingSection}>
                    <View style={styles.cascadingHeaderRow}>
                      <Icon name="tag" size={theme.sizes.iconSm} color={theme.colors.purple} />
                      <ThemedText variant="captionBold" color={theme.colors.purpleText}>
                        Choices filtered by {conditionalOptions.parentField}
                      </ThemedText>
                    </View>
                    <View style={styles.cascadingList}>
                      {cascadingEntries.map(([parentValue, childOptions]) => (
                        <View key={parentValue} style={styles.cascadingRow}>
                          <ThemedText variant="captionBold" color={theme.colors.text}>
                            {parentValue}:
                          </ThemedText>
                          <ThemedText
                            variant="caption"
                            color={theme.colors.textSecondary}
                            style={styles.flex1}
                          >
                            {childOptions.join(', ')}
                          </ThemedText>
                        </View>
                      ))}
                      {conditionalOptions.defaultOptions &&
                      conditionalOptions.defaultOptions.length > 0 ? (
                        <View style={styles.cascadingRow}>
                          <ThemedText variant="captionBold" color={theme.colors.textMuted}>
                            Default:
                          </ThemedText>
                          <ThemedText
                            variant="caption"
                            color={theme.colors.textSecondary}
                            style={styles.flex1}
                          >
                            {conditionalOptions.defaultOptions.join(', ')}
                          </ThemedText>
                        </View>
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  headerBadgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  stateContainer: {
    paddingVertical: theme.spacing.xs,
  },
  fieldsList: {
    gap: theme.spacing.sm,
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.infoBorder,
    backgroundColor: theme.colors.infoBg,
  },
  flex1: {
    flex: 1,
  },
  fieldCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
    gap: theme.spacing.sm,
  },
  fieldHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.sm,
  },
  orderPill: {
    minWidth: theme.spacing['2xl'],
    height: theme.spacing['2xl'],
    paddingHorizontal: theme.spacing.xs,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryLight,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.primaryBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldTitleBlock: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  fieldTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  optionsSection: {
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  optionChipList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  optionPill: {
    paddingVertical: 2,
    paddingHorizontal: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  cascadingSection: {
    gap: theme.spacing.xs,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.purpleBorder,
    backgroundColor: theme.colors.surface,
  },
  cascadingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  cascadingList: {
    gap: theme.spacing.xs,
  },
  cascadingRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
