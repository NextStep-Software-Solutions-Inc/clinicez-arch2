import React, { useState, useEffect, useMemo } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Input from '../ui/Input';
import Modal from '../ui/Modal';
import Switch, { type SwitchProps } from '../ui/Switch';
import ThemedText from '../ui/ThemedText';
import { theme } from '../../constants/theme';
import { ClinicCustomFieldDefinition } from '../../services/clinicService';
import { resolveCustomFieldPlaceholderPresentation } from '../custom-fields/DynamicCustomFieldsRenderer';
import { Chip, FieldGroup } from './common';
import {
  BOOLEAN_OPERATORS,
  DATA_TYPE_LABELS,
  MACHINE_KEY_REGEX,
  OPERATORS,
  buildCustomFieldPayload,
  createInitialFieldDraft,
  formatLiveRulePreview,
  isBooleanTriggerField,
  isDateBoundaryModeChanged,
  isValidBooleanRuleValue,
  normalizeBooleanRuleValue,
  normalizeMachineKeyOnBlur,
  slugifyMachineKey,
  validateCustomFieldForm,
  validateFieldLabel,
  validateMachineKey,
  type CustomFieldDraft,
} from './custom-fields/fieldModalValidation';
import VisibilityRuleBuilderSection from './custom-fields/VisibilityRuleBuilderSection';
import CascadingOptionsMapperSection from './custom-fields/CascadingOptionsMapperSection';

export type ToggleSwitchProps = SwitchProps;

export function ToggleSwitch(props: ToggleSwitchProps) {
  return <Switch {...props} />;
}

export {
  MACHINE_KEY_REGEX,
  slugifyMachineKey,
  normalizeMachineKeyOnBlur,
  validateFieldLabel,
  validateMachineKey,
  OPERATORS,
  BOOLEAN_OPERATORS,
  normalizeBooleanRuleValue,
  isValidBooleanRuleValue,
  isBooleanTriggerField,
  formatLiveRulePreview,
  isDateBoundaryModeChanged,
};

export interface AddEditFieldModalProps {
  visible: boolean;
  onClose: () => void;
  fieldToEdit?: ClinicCustomFieldDefinition | null;
  existingFields: ClinicCustomFieldDefinition[];
  onSave: (fieldData: Partial<ClinicCustomFieldDefinition>) => Promise<boolean>;
  saveError?: string | null;
}

const DATA_TYPES: ReadonlyArray<ClinicCustomFieldDefinition['dataType']> = [
  'Text',
  'Number',
  'Date',
  'Boolean',
  'Select',
];

const QUESTION_GROUPS = ['Demographics', 'Academic', 'Employment', 'Clinical', 'Insurance'] as const;

const ALLOWED_DATE_MODES = [
  { key: 'pastOrToday', label: 'Past or Today' },
  { key: 'futureOrToday', label: 'Today or Future' },
  { key: 'futureOnly', label: 'Future Only' },
  { key: 'any', label: 'Any Date' },
] as const;

const BOUNDARY_DESCRIPTIONS: Record<string, string> = {
  pastOrToday: 'Allows past dates or today (good for medical history, past exams, or symptom start dates).',
  futureOrToday: 'Allows today or future dates (good for ID expiry dates or follow-up dates).',
  futureOnly: 'Allows future dates only.',
  any: 'Allows any calendar date.',
};

export default function AddEditFieldModal({
  visible,
  onClose,
  fieldToEdit,
  existingFields,
  onSave,
  saveError,
}: AddEditFieldModalProps) {
  const isEditing = Boolean(fieldToEdit);
  const [draft, setDraft] = useState<CustomFieldDraft>(() =>
    createInitialFieldDraft(visible, fieldToEdit, existingFields)
  );
  const [saving, setSaving] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [dismissedSaveError, setDismissedSaveError] = useState(false);

  const patchDraft = (update: Partial<CustomFieldDraft>) =>
    setDraft((prev) => ({ ...prev, ...update }));
  const markTouched = (key: string) =>
    setTouched((prev) => (prev[key] ? prev : { ...prev, [key]: true }));

  useEffect(() => {
    if (!visible) return;
    setDraft(createInitialFieldDraft(true, fieldToEdit, existingFields));
    setSubmitAttempted(false);
    setTouched({});
    setDismissedSaveError(false);
    setSaving(false);
  }, [visible, fieldToEdit]);

  const candidateParentFields = useMemo(
    () => existingFields.filter((f) => !fieldToEdit || f.id !== fieldToEdit.id),
    [existingFields, fieldToEdit]
  );

  const selectedParentField =
    draft.ruleSource === 'custom_field'
      ? candidateParentFields.find((f) => f.fieldKey === draft.ruleField)
      : undefined;
  const isParentBoolean = selectedParentField?.dataType === 'Boolean';
  const isBoundaryModeChanged = isDateBoundaryModeChanged(
    fieldToEdit,
    draft.boundaryMode,
    draft.dataType
  );

  const validation = useMemo(
    () =>
      validateCustomFieldForm({
        ...draft,
        isEditing,
        isParentBoolean,
        existingFields,
        editingFieldId: fieldToEdit?.id,
      }),
    [draft, isEditing, isParentBoolean, existingFields, fieldToEdit?.id]
  );

  const handleLabelChange = (text: string) => {
    setDismissedSaveError(true);
    setDraft((prev) => ({
      ...prev,
      label: text,
      ...(!isEditing && !prev.isFieldKeyManuallyEdited ? { fieldKey: slugifyMachineKey(text) } : {}),
    }));
  };

  const handleFieldKeyBlur = () => {
    markTouched('fieldKey');
    setDraft((prev) => {
      if (!prev.fieldKey.trim() && prev.label.trim() && !isEditing && !prev.isFieldKeyManuallyEdited) {
        return { ...prev, fieldKey: slugifyMachineKey(prev.label) };
      }
      if (prev.fieldKey || isEditing || prev.isFieldKeyManuallyEdited) {
        return { ...prev, fieldKey: normalizeMachineKeyOnBlur(prev.fieldKey) };
      }
      return prev;
    });
  };

  const handleSelectRuleField = (key: string) => {
    const isTargetBool = candidateParentFields.find((f) => f.fieldKey === key)?.dataType === 'Boolean';
    setDraft((prev) => ({
      ...prev,
      ruleField: key,
      ruleOperator:
        isTargetBool && (prev.ruleOperator === 'in' || prev.ruleOperator === 'contains')
          ? 'equals'
          : prev.ruleOperator,
      ruleValue: isTargetBool
        ? isValidBooleanRuleValue(prev.ruleValue)
          ? normalizeBooleanRuleValue(prev.ruleValue)
          : 'true'
        : prev.ruleValue === 'true' || prev.ruleValue === 'false'
        ? ''
        : prev.ruleValue,
    }));
  };

  const handleSave = async () => {
    setSubmitAttempted(true);
    if (!validation.isValid) return;
    setSaving(true);
    setDismissedSaveError(false);
    const payload = buildCustomFieldPayload({ ...draft, isEditing, isParentBoolean });
    const success = await onSave(payload);
    setSaving(false);
    if (success) onClose();
  };

  const displayedSaveError = !dismissedSaveError ? saveError : null;
  const isSingleLine =
    draft.dataType === 'Text' || draft.dataType === 'Number' || draft.dataType === 'Date';
  const placeholderPresentation = isSingleLine
    ? resolveCustomFieldPlaceholderPresentation(draft.placeholder, draft.dataType)
    : { inputPlaceholder: draft.placeholder, helperHint: undefined, isExpandedHint: false };

  const visibleEntryErrors: Record<string, { parentVal?: string; childOptions?: string }> = {};
  for (const [id, err] of Object.entries(validation.entryErrors)) {
    const parentVal = submitAttempted || touched[`entry:${id}:parentVal`] ? err.parentVal : undefined;
    const childOptions =
      submitAttempted || touched[`entry:${id}:childOptions`] ? err.childOptions : undefined;
    if (parentVal || childOptions) visibleEntryErrors[id] = { parentVal, childOptions };
  }

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={isEditing ? 'Edit Registration Question' : 'Add Registration Question'}
      subtitle={
        isEditing
          ? 'Update the question wording, answer type, or when this question is shown.'
          : 'Create an extra question asked when registering a patient.'
      }
      maxWidth={580}
      footer={
        <View style={styles.modalFooter}>
          <Button title="Cancel" variant="ghost" onPress={onClose} disabled={saving} />
          <Button
            title={isEditing ? 'Save Changes' : 'Add Question'}
            onPress={handleSave}
            loading={saving}
            disabled={saving || !validation.isValid}
          />
        </View>
      }
    >
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
        {displayedSaveError ? (
          <View style={styles.errorBox}>
            <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
            <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
              {displayedSaveError}
            </ThemedText>
          </View>
        ) : null}

        <Input
          label="Question label"
          required
          value={draft.label}
          onChangeText={handleLabelChange}
          onBlur={() => markTouched('label')}
          error={submitAttempted || touched.label ? validation.labelError || undefined : undefined}
          placeholder="Enter question label"
        />

        <View style={styles.fieldIdBlock}>
          <View style={styles.rowBetween}>
            <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
              Field ID
              <ThemedText variant="captionBold" color={theme.colors.emergency}> *</ThemedText>
            </ThemedText>
            <Button
              title="Generate from label"
              icon="refresh"
              variant="ghost"
              size="xs"
              accessibilityLabel="Generate field ID from question label"
              onPress={() => {
                const source = draft.label.trim() || draft.fieldKey.trim();
                patchDraft({ fieldKey: slugifyMachineKey(source), isFieldKeyManuallyEdited: false });
                markTouched('fieldKey');
                setDismissedSaveError(true);
              }}
            />
          </View>
          <Input
            value={draft.fieldKey}
            onChangeText={(text) => {
              setDismissedSaveError(true);
              patchDraft({ fieldKey: text, isFieldKeyManuallyEdited: true });
            }}
            onBlur={handleFieldKeyBlur}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Enter field ID"
            error={
              submitAttempted || touched.fieldKey || draft.isFieldKeyManuallyEdited
                ? validation.fieldKeyError || undefined
                : undefined
            }
            helperText="Lowercase letters, numbers, and underscores only."
          />
        </View>

        <FieldGroup label="Answer Type">
          <View style={styles.chipRow}>
            {DATA_TYPES.map((type) => (
              <Chip
                key={type}
                label={DATA_TYPE_LABELS[type]}
                active={draft.dataType === type}
                onPress={() => patchDraft({ dataType: type })}
              />
            ))}
          </View>
        </FieldGroup>

        <FieldGroup label="Question Group">
          <View style={styles.chipRow}>
            {QUESTION_GROUPS.map((cat) => (
              <Chip
                key={cat}
                label={cat}
                active={draft.category === cat}
                onPress={() =>
                  setDraft((prev) => ({
                    ...prev,
                    category: cat,
                    ...(!prev.isBoundaryModeManuallySet
                      ? { boundaryMode: cat.toLowerCase() === 'clinical' ? 'pastOrToday' : 'any' }
                      : {}),
                  }))
                }
              />
            ))}
          </View>
        </FieldGroup>

        {draft.dataType === 'Date' ? (
          <FieldGroup label="Allowed Dates">
            <View style={styles.chipRow}>
              {ALLOWED_DATE_MODES.map((mode) => (
                <Chip
                  key={mode.key}
                  label={mode.label}
                  active={draft.boundaryMode === mode.key}
                  onPress={() => patchDraft({ boundaryMode: mode.key, isBoundaryModeManuallySet: true })}
                />
              ))}
            </View>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              {BOUNDARY_DESCRIPTIONS[draft.boundaryMode] || BOUNDARY_DESCRIPTIONS.any}
            </ThemedText>
            {isBoundaryModeChanged ? (
              <View style={styles.boundaryChangeWarningBox}>
                <Icon name="alert" size={theme.sizes.iconSm} color={theme.colors.warningText} />
                <ThemedText variant="caption" color={theme.colors.warningText} style={styles.flex1}>
                  Note: Updating date rules will only apply to new entries or edits. Existing historical patient records remain preserved and will not be locked out.
                </ThemedText>
              </View>
            ) : null}
          </FieldGroup>
        ) : null}

        <View style={styles.toggleRowContainer}>
          <View style={styles.toggleTextCol}>
            <View style={styles.rowAlign}>
              <ThemedText variant="bodyBold">Require an answer</ThemedText>
              <Badge
                label={draft.isRequired ? 'Required' : 'Optional'}
                variant={draft.isRequired ? 'emergency' : 'neutral'}
                size="sm"
              />
            </View>
            <ThemedText variant="caption" color={theme.colors.textMuted}>
              Patients and staff must fill in this question when it is shown during registration.
            </ThemedText>
          </View>
          <ToggleSwitch
            value={draft.isRequired}
            onValueChange={(val) => patchDraft({ isRequired: val })}
            accessibilityLabel="Require an answer"
          />
        </View>

        <Input
          label="Help text or example (optional)"
          value={draft.placeholder}
          onChangeText={(val) => patchDraft({ placeholder: val })}
          placeholder="Optional guidance shown to patients or staff"
          helperText="Recommended: under 50 characters. Hints longer than 75 characters automatically wrap beneath the field during intake so staff can read them."
        />
        {isSingleLine && placeholderPresentation.isExpandedHint && placeholderPresentation.helperHint ? (
          <View style={styles.longPlaceholderPreviewCard}>
            <View style={styles.rowBetween}>
              <View style={styles.rowAlign}>
                <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.infoText} />
                <ThemedText variant="captionBold" color={theme.colors.infoText}>
                  Full Help Text Preview ({draft.placeholder.trim().length} characters)
                </ThemedText>
              </View>
              <Badge label="Wraps Below Field" variant="primary" size="sm" />
            </View>
            <ThemedText variant="caption" color={theme.colors.textSecondary}>
              Long help text is shown underneath single-line {draft.dataType.toLowerCase()} fields so the entire instruction is easy to read without getting cut off:
            </ThemedText>
            <View style={styles.simulatedInputPreview}>
              <ThemedText variant="caption" color={theme.colors.textLight}>
                {placeholderPresentation.inputPlaceholder}
              </ThemedText>
            </View>
            <View style={styles.simulatedExpandedHintBox}>
              <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
              <ThemedText variant="caption" color={theme.colors.textSecondary} style={styles.flex1}>
                {placeholderPresentation.helperHint}
              </ThemedText>
            </View>
          </View>
        ) : null}

        {draft.dataType === 'Select' && !draft.isCascading ? (
          <Input
            label="Dropdown choices (comma separated)"
            required
            value={draft.options}
            onChangeText={(val) => patchDraft({ options: val })}
            onBlur={() => markTouched('options')}
            error={submitAttempted || touched.options ? validation.optionsError || undefined : undefined}
            placeholder="Enter choices separated by commas"
          />
        ) : null}

        <VisibilityRuleBuilderSection
          hasVisibilityRule={draft.hasVisibilityRule}
          onToggleVisibilityRule={(val) => patchDraft({ hasVisibilityRule: val })}
          ruleSource={draft.ruleSource}
          onChangeRuleSource={(src) =>
            setDraft((prev) => ({
              ...prev,
              ruleSource: src,
              ruleField: '',
              ruleValue: prev.ruleValue === 'true' || prev.ruleValue === 'false' ? '' : prev.ruleValue,
            }))
          }
          ruleField={draft.ruleField}
          onSelectRuleField={handleSelectRuleField}
          onSelectStaticField={(key) =>
            setDraft((prev) => ({
              ...prev,
              ruleField: key,
              ruleValue: prev.ruleValue === 'true' || prev.ruleValue === 'false' ? '' : prev.ruleValue,
            }))
          }
          ruleOperator={draft.ruleOperator}
          onChangeRuleOperator={(op) => patchDraft({ ruleOperator: op })}
          ruleValue={draft.ruleValue}
          onChangeRuleValue={(val) => patchDraft({ ruleValue: val })}
          onBlurRuleValue={() => markTouched('ruleValue')}
          candidateParentFields={candidateParentFields}
          isParentBoolean={isParentBoolean}
          ruleFieldError={submitAttempted ? validation.ruleFieldError : null}
          ruleOperatorError={validation.ruleOperatorError}
          ruleValueError={submitAttempted || touched.ruleValue ? validation.ruleValueError : null}
        />

        {draft.dataType === 'Select' ? (
          <CascadingOptionsMapperSection
            isCascading={draft.isCascading}
            onToggleCascading={(enabled) =>
              setDraft((prev) => ({
                ...prev,
                isCascading: enabled,
                mappingEntries:
                  enabled && prev.mappingEntries.length === 0
                    ? [{ id: `entry-${Date.now()}`, parentVal: '', childOptions: '' }]
                    : prev.mappingEntries,
              }))
            }
            parentField={draft.parentField}
            onSelectParentField={(key) => patchDraft({ parentField: key })}
            candidateParentFields={candidateParentFields}
            mappingEntries={draft.mappingEntries}
            onAddMappingEntry={() =>
              setDraft((prev) => ({
                ...prev,
                mappingEntries: [
                  ...prev.mappingEntries,
                  { id: `entry-${Date.now()}`, parentVal: '', childOptions: '' },
                ],
              }))
            }
            onRemoveMappingEntry={(id) =>
              setDraft((prev) => ({
                ...prev,
                mappingEntries: prev.mappingEntries.filter((e) => e.id !== id),
              }))
            }
            onUpdateMappingEntry={(id, key, val) =>
              setDraft((prev) => ({
                ...prev,
                mappingEntries: prev.mappingEntries.map((e) =>
                  e.id === id ? { ...e, [key]: val } : e
                ),
              }))
            }
            onBlurMappingEntry={(id, key) => markTouched(`entry:${id}:${key}`)}
            defaultOptions={draft.defaultOptions}
            onChangeDefaultOptions={(val) => patchDraft({ defaultOptions: val })}
            parentFieldError={submitAttempted ? validation.parentFieldError : null}
            cascadingEntriesError={submitAttempted ? validation.cascadingEntriesError : null}
            entryErrors={visibleEntryErrors}
          />
        ) : null}
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrollContent: { gap: theme.spacing.md, paddingBottom: theme.spacing.lg },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.xs },
  modalFooter: { flexDirection: 'row', justifyContent: 'flex-end', gap: theme.spacing.sm },
  flex1: { flex: 1 },
  rowAlign: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, flexWrap: 'wrap' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  fieldIdBlock: { gap: theme.spacing.xs },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.emergencySubtle,
    borderRadius: theme.radii.md,
  },
  toggleRowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: theme.spacing.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    minHeight: theme.sizes.touchTarget,
  },
  toggleTextCol: { flex: 1, gap: theme.spacing.xs, paddingRight: theme.spacing.md },
  longPlaceholderPreviewCard: {
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.infoBorder,
    backgroundColor: theme.colors.infoBg,
    gap: theme.spacing.xs,
  },
  simulatedInputPreview: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface,
  },
  simulatedExpandedHintBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  boundaryChangeWarningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
});
