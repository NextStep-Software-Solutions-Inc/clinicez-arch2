import {
  BoundaryMode,
  ClinicCustomFieldDefinition,
  ConditionalOptionsConfig,
  VisibilityRule,
} from '../../../services/clinicService';

export const MACHINE_KEY_REGEX = /^[a-z0-9_]+$/;

export const STATIC_FIELD_OPTIONS = [
  { key: 'sex', label: 'Sex' },
  { key: 'civilStatus', label: 'Civil Status (Single, Married, etc.)' },
  { key: 'affiliation', label: 'Institutional Affiliation' },
  { key: 'age', label: 'Patient Age' },
] as const;

export const OPERATORS = [
  { key: 'equals', label: 'is' },
  { key: 'not_equals', label: 'is not' },
  { key: 'in', label: 'is one of' },
  { key: 'contains', label: 'contains' },
  { key: 'not_empty', label: 'is filled in' },
] as const;

export const BOOLEAN_OPERATORS = [
  { key: 'equals', label: 'is' },
  { key: 'not_equals', label: 'is not' },
  { key: 'not_empty', label: 'is filled in' },
] as const;

export const RULE_OPERATOR_LABELS: Record<VisibilityRule['operator'], string> = {
  equals: 'is',
  not_equals: 'is not',
  in: 'is one of',
  contains: 'contains',
  not_empty: 'is filled in',
};

export const DATA_TYPE_LABELS: Record<ClinicCustomFieldDefinition['dataType'], string> = {
  Text: 'Text',
  Number: 'Number',
  Date: 'Date',
  Boolean: 'Yes / No',
  Select: 'Dropdown',
};

export interface CascadingMappingEntry {
  id: string;
  parentVal: string;
  childOptions: string;
}

export interface CustomFieldDraft {
  label: string;
  fieldKey: string;
  isFieldKeyManuallyEdited: boolean;
  dataType: ClinicCustomFieldDefinition['dataType'];
  category: string;
  placeholder: string;
  isRequired: boolean;
  options: string;
  boundaryMode: BoundaryMode;
  isBoundaryModeManuallySet: boolean;
  hasVisibilityRule: boolean;
  ruleSource: 'custom_field' | 'static';
  ruleField: string;
  ruleOperator: VisibilityRule['operator'];
  ruleValue: string;
  isCascading: boolean;
  parentField: string;
  mappingEntries: CascadingMappingEntry[];
  defaultOptions: string;
}

export interface CustomFieldValidationResult {
  labelError: string | null;
  fieldKeyError: string | null;
  optionsError: string | null;
  ruleFieldError: string | null;
  ruleOperatorError: string | null;
  ruleValueError: string | null;
  parentFieldError: string | null;
  cascadingEntriesError: string | null;
  entryErrors: Record<string, { parentVal?: string; childOptions?: string }>;
  firstError: string | null;
  isValid: boolean;
}

export function slugifyMachineKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function normalizeMachineKeyOnBlur(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

export function normalizeFieldLabelForComparison(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function validateFieldLabel(
  rawLabel: string,
  existingFields: Array<Pick<ClinicCustomFieldDefinition, 'id' | 'label' | 'isActive'>>,
  editingFieldId?: string | null
): string | null {
  const trimmed = rawLabel.trim();
  if (!trimmed) {
    return 'Question label is required.';
  }
  const normalized = normalizeFieldLabelForComparison(trimmed);
  const isDuplicate = existingFields.some(
    (f) =>
      f.id !== editingFieldId &&
      f.isActive !== false &&
      normalizeFieldLabelForComparison(f.label ?? '') === normalized
  );
  if (isDuplicate) {
    return 'A registration question with this label already exists.';
  }
  return null;
}

export function validateMachineKey(
  rawKey: string,
  existingFields: Array<Pick<ClinicCustomFieldDefinition, 'id' | 'fieldKey'>>,
  editingFieldId?: string | null
): string | null {
  if (!rawKey) {
    return 'Field ID is required.';
  }
  if (rawKey !== rawKey.trim() || !MACHINE_KEY_REGEX.test(rawKey)) {
    return 'Field ID must contain only lowercase letters, numbers, and underscores (e.g. student_id).';
  }
  if (rawKey.length > 100) {
    return 'Field ID cannot exceed 100 characters.';
  }
  const normalized = rawKey.toLowerCase();
  const isDuplicate = existingFields.some(
    (f) => f.id !== editingFieldId && f.fieldKey.toLowerCase() === normalized
  );
  if (isDuplicate) {
    return 'A registration question with this Field ID already exists.';
  }
  return null;
}

export function normalizeBooleanRuleValue(rawVal: unknown): 'true' | 'false' {
  if (rawVal === true) return 'true';
  if (rawVal === false) return 'false';
  const str = String(rawVal ?? '').trim().toLowerCase();
  if (str === 'true' || str === 'yes') return 'true';
  if (str === 'false' || str === 'no') return 'false';
  return 'true';
}

export function isValidBooleanRuleValue(rawVal: unknown): boolean {
  if (rawVal === true || rawVal === false) return true;
  const str = String(rawVal ?? '').trim().toLowerCase();
  return str === 'true' || str === 'false' || str === 'yes' || str === 'no';
}

export function isBooleanTriggerField(
  fieldKey: string,
  existingFields: Array<Pick<ClinicCustomFieldDefinition, 'fieldKey' | 'dataType'>>,
  source: 'custom_field' | 'static' = 'custom_field'
): boolean {
  if (source !== 'custom_field') return false;
  const match = existingFields.find((f) => f.fieldKey === fieldKey);
  return match?.dataType === 'Boolean';
}

export function formatLiveRulePreview(
  ruleField: string,
  ruleOperator: VisibilityRule['operator'],
  ruleValue: string,
  isParentBoolean: boolean
): string {
  if (!ruleField) return '';
  if (ruleOperator === 'not_empty') {
    return `If ${ruleField} is filled in`;
  }
  const opLabel = RULE_OPERATOR_LABELS[ruleOperator] || ruleOperator;
  if (isParentBoolean) {
    let displayVal = '...';
    const s = ruleValue?.trim().toLowerCase();
    if (s === 'true' || s === 'yes') {
      displayVal = 'Yes';
    } else if (s === 'false' || s === 'no') {
      displayVal = 'No';
    } else if (ruleValue) {
      displayVal = ruleValue;
    }
    return `Show when ${ruleField} ${opLabel} '${displayVal}'`;
  }
  return `Show when ${ruleField} ${opLabel} '${ruleValue || '...'}'`;
}

export function formatRuleBadgeLabel(
  rule: VisibilityRule,
  fields: ReadonlyArray<Pick<ClinicCustomFieldDefinition, 'fieldKey' | 'dataType'>>
): string {
  const target = fields.find((f) => f.fieldKey === rule.field);
  const isBoolean = target?.dataType === 'Boolean';

  if (rule.operator === 'not_empty') {
    return `If ${rule.field} is filled in`;
  }

  const opLabel = RULE_OPERATOR_LABELS[rule.operator] || rule.operator;

  let displayVal = '';
  const raw = rule.value !== undefined ? rule.value : (rule as { expectedValue?: unknown }).expectedValue;

  if (isBoolean) {
    if (
      raw === true ||
      raw === 'true' ||
      raw === 'Yes' ||
      String(raw).toLowerCase() === 'yes' ||
      String(raw).toLowerCase() === 'true'
    ) {
      displayVal = 'Yes';
    } else if (
      raw === false ||
      raw === 'false' ||
      raw === 'No' ||
      String(raw).toLowerCase() === 'no' ||
      String(raw).toLowerCase() === 'false'
    ) {
      displayVal = 'No';
    } else {
      displayVal = String(raw ?? '');
    }
  } else {
    displayVal = Array.isArray(raw) ? raw.join(', ') : String(raw ?? '');
  }

  return `If ${rule.field} ${opLabel} '${displayVal}'`;
}

export function parseCustomFieldOptions(optionsJson?: string | null): string[] {
  if (!optionsJson) return [];
  try {
    const parsed = JSON.parse(optionsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function parseVisibilityRule(visibilityRuleJson?: string | null): VisibilityRule | null {
  if (!visibilityRuleJson) return null;
  try {
    const parsed = JSON.parse(visibilityRuleJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const field =
      typeof parsed.field === 'string'
        ? parsed.field
        : typeof parsed.parentFieldKey === 'string'
        ? parsed.parentFieldKey
        : '';
    if (!field.trim()) return null;
    const operator: VisibilityRule['operator'] =
      parsed.operator === 'equals' ||
      parsed.operator === 'not_equals' ||
      parsed.operator === 'in' ||
      parsed.operator === 'contains' ||
      parsed.operator === 'not_empty'
        ? parsed.operator
        : 'equals';
    return {
      source: parsed.source === 'static' ? 'static' : 'custom_field',
      field: field.trim(),
      operator,
      value: parsed.value !== undefined ? parsed.value : parsed.expectedValue,
    };
  } catch {
    return null;
  }
}

export function parseConditionalOptions(
  conditionalOptionsJson?: string | null
): ConditionalOptionsConfig | null {
  if (!conditionalOptionsJson) return null;
  try {
    const parsed = JSON.parse(conditionalOptionsJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const parentField =
      typeof parsed.parentField === 'string'
        ? parsed.parentField.trim()
        : typeof parsed.parentFieldKey === 'string'
        ? parsed.parentFieldKey.trim()
        : '';
    if (!parentField) return null;

    const rawMapping = parsed.mapping ?? parsed.optionsMap;
    const mapping: Record<string, string[]> = {};
    if (rawMapping && typeof rawMapping === 'object' && !Array.isArray(rawMapping)) {
      for (const [key, val] of Object.entries(rawMapping)) {
        if (Array.isArray(val)) {
          mapping[key] = val.map((item) => String(item ?? '').trim()).filter(Boolean);
        } else if (typeof val === 'string' && val.trim()) {
          mapping[key] = [val.trim()];
        }
      }
    }

    const defaultOptions = Array.isArray(parsed.defaultOptions)
      ? parsed.defaultOptions.map((item: unknown) => String(item ?? '').trim()).filter(Boolean)
      : [];

    return {
      parentField,
      mapping,
      defaultOptions,
    };
  } catch {
    return null;
  }
}

export function sortCustomFieldsByDisplayOrder<
  T extends { displayOrder?: number | null; label?: string | null }
>(fields: readonly T[]): T[] {
  return [...fields].sort((a, b) => {
    const orderDiff = (a.displayOrder ?? 0) - (b.displayOrder ?? 0);
    if (orderDiff !== 0) return orderDiff;
    return (a.label ?? '').localeCompare(b.label ?? '');
  });
}

export function isDateBoundaryModeChanged(
  fieldToEdit: Pick<ClinicCustomFieldDefinition, 'boundaryMode' | 'category' | 'dataType'> | null | undefined,
  currentBoundaryMode: BoundaryMode,
  currentDataType: string
): boolean {
  if (!fieldToEdit || currentDataType !== 'Date') return false;
  const historicalBoundaryMode =
    fieldToEdit.boundaryMode ||
    ((fieldToEdit.category || '').trim().toLowerCase() === 'clinical' ? 'pastOrToday' : 'any');
  return Boolean(historicalBoundaryMode && currentBoundaryMode !== historicalBoundaryMode);
}

export function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createInitialFieldDraft(
  visible: boolean,
  fieldToEdit: ClinicCustomFieldDefinition | null | undefined,
  existingFields: ClinicCustomFieldDefinition[]
): CustomFieldDraft {
  if (!visible || !fieldToEdit) {
    return {
      label: '',
      fieldKey: '',
      isFieldKeyManuallyEdited: false,
      dataType: 'Text',
      category: 'Demographics',
      placeholder: '',
      isRequired: false,
      options: '',
      boundaryMode: 'any',
      isBoundaryModeManuallySet: false,
      hasVisibilityRule: false,
      ruleSource: 'custom_field',
      ruleField: '',
      ruleOperator: 'equals',
      ruleValue: '',
      isCascading: false,
      parentField: '',
      mappingEntries: [],
      defaultOptions: '',
    };
  }

  const isClinical = (fieldToEdit.category || '').trim().toLowerCase() === 'clinical';
  const boundaryMode: BoundaryMode = fieldToEdit.boundaryMode || (isClinical ? 'pastOrToday' : 'any');

  let options = '';
  if (fieldToEdit.optionsJson) {
    try {
      const opts = JSON.parse(fieldToEdit.optionsJson);
      options = Array.isArray(opts) ? opts.join(', ') : '';
    } catch {
      options = '';
    }
  }

  let hasVisibilityRule = false;
  let ruleSource: 'custom_field' | 'static' = 'custom_field';
  let ruleField = '';
  let ruleOperator: VisibilityRule['operator'] = 'equals';
  let ruleValue = '';

  if (fieldToEdit.visibilityRuleJson) {
    try {
      const rule = JSON.parse(fieldToEdit.visibilityRuleJson);
      hasVisibilityRule = true;
      ruleSource = rule.source || 'custom_field';
      ruleField = rule.field || rule.parentFieldKey || '';
      const parentDef =
        ruleSource === 'custom_field'
          ? existingFields.find((f) => f.id !== fieldToEdit.id && f.fieldKey === ruleField)
          : undefined;
      const isBooleanParent = parentDef?.dataType === 'Boolean';
      ruleOperator = rule.operator || 'equals';
      if (isBooleanParent && (ruleOperator === 'in' || ruleOperator === 'contains')) {
        ruleOperator = 'equals';
      }
      if (isBooleanParent) {
        const raw =
          rule.value !== undefined
            ? rule.value
            : rule.expectedValue !== undefined
            ? rule.expectedValue
            : '';
        ruleValue = normalizeBooleanRuleValue(raw);
      } else if (Array.isArray(rule.value)) {
        ruleValue = rule.value.join(', ');
      } else {
        ruleValue =
          rule.value !== undefined
            ? String(rule.value)
            : rule.expectedValue !== undefined
            ? String(rule.expectedValue)
            : '';
      }
    } catch {
      hasVisibilityRule = false;
    }
  }

  let isCascading = false;
  let parentField = '';
  const mappingEntries: CascadingMappingEntry[] = [];
  let defaultOptions = '';

  if (fieldToEdit.conditionalOptionsJson) {
    try {
      const cond = JSON.parse(fieldToEdit.conditionalOptionsJson);
      isCascading = true;
      parentField = cond.parentField || cond.parentFieldKey || '';
      const mapping = cond.mapping || cond.optionsMap || {};
      let entryIdx = 1;
      for (const [k, v] of Object.entries(mapping)) {
        mappingEntries.push({
          id: `entry-${entryIdx++}`,
          parentVal: k,
          childOptions: Array.isArray(v) ? v.join(', ') : String(v),
        });
      }
      defaultOptions = Array.isArray(cond.defaultOptions) ? cond.defaultOptions.join(', ') : '';
    } catch {
      isCascading = false;
    }
  }

  return {
    label: fieldToEdit.label || '',
    fieldKey: fieldToEdit.fieldKey || '',
    isFieldKeyManuallyEdited: true,
    dataType: fieldToEdit.dataType || 'Text',
    category: fieldToEdit.category || 'Demographics',
    placeholder: fieldToEdit.placeholder || '',
    isRequired: Boolean(fieldToEdit.isRequired),
    options,
    boundaryMode,
    isBoundaryModeManuallySet: Boolean(fieldToEdit.boundaryMode),
    hasVisibilityRule,
    ruleSource,
    ruleField,
    ruleOperator,
    ruleValue,
    isCascading,
    parentField,
    mappingEntries,
    defaultOptions,
  };
}

export function validateCustomFieldForm(params: {
  label: string;
  fieldKey: string;
  isEditing: boolean;
  isFieldKeyManuallyEdited: boolean;
  dataType: ClinicCustomFieldDefinition['dataType'];
  options: string;
  hasVisibilityRule: boolean;
  ruleField: string;
  ruleOperator: VisibilityRule['operator'];
  ruleValue: string;
  isParentBoolean: boolean;
  isCascading: boolean;
  parentField: string;
  mappingEntries: CascadingMappingEntry[];
  existingFields: ClinicCustomFieldDefinition[];
  editingFieldId?: string | null;
}): CustomFieldValidationResult {
  const trimmedLabel = params.label.trim();
  const labelError = validateFieldLabel(params.label, params.existingFields, params.editingFieldId);

  const candidateKey =
    !params.isEditing && !params.isFieldKeyManuallyEdited && params.fieldKey.length === 0
      ? slugifyMachineKey(trimmedLabel)
      : params.fieldKey;
  const fieldKeyError =
    trimmedLabel || params.fieldKey || params.isEditing
      ? validateMachineKey(candidateKey, params.existingFields, params.editingFieldId)
      : 'Field ID is required.';

  let optionsError: string | null = null;
  if (params.dataType === 'Select' && !params.isCascading) {
    if (parseCommaList(params.options).length === 0) {
      optionsError = 'Enter at least one dropdown choice separated by commas.';
    }
  }

  let ruleFieldError: string | null = null;
  let ruleOperatorError: string | null = null;
  let ruleValueError: string | null = null;
  if (params.hasVisibilityRule) {
    if (!params.ruleField.trim()) {
      ruleFieldError = 'Select a question to check, or turn this rule off.';
    } else if (params.isParentBoolean) {
      if (params.ruleOperator === 'in' || params.ruleOperator === 'contains') {
        ruleOperatorError = 'Condition for Yes / No questions must be "is", "is not", or "is filled in".';
      } else if (params.ruleOperator !== 'not_empty' && !isValidBooleanRuleValue(params.ruleValue)) {
        ruleValueError = 'Select Yes or No for the expected answer.';
      }
    } else if (params.ruleOperator !== 'not_empty') {
      const hasVal =
        params.ruleOperator === 'in'
          ? parseCommaList(params.ruleValue).length > 0
          : params.ruleValue.trim().length > 0;
      if (!hasVal) {
        ruleValueError =
          params.ruleOperator === 'in'
            ? 'Enter at least one matching answer separated by commas.'
            : 'Enter the answer that shows this question.';
      }
    }
  }

  let parentFieldError: string | null = null;
  let cascadingEntriesError: string | null = null;
  const entryErrors: Record<string, { parentVal?: string; childOptions?: string }> = {};

  if (params.dataType === 'Select' && params.isCascading) {
    if (!params.parentField.trim()) {
      parentFieldError = 'Select an earlier dropdown question, or turn this option off.';
    }
    if (params.mappingEntries.length === 0) {
      cascadingEntriesError = 'Add at least one answer group with choices.';
    } else {
      let validCount = 0;
      for (const entry of params.mappingEntries) {
        const err: { parentVal?: string; childOptions?: string } = {};
        if (!entry.parentVal.trim()) {
          err.parentVal = 'Enter the earlier answer.';
        }
        if (parseCommaList(entry.childOptions).length === 0) {
          err.childOptions = 'Enter at least one dropdown choice.';
        }
        if (err.parentVal || err.childOptions) {
          entryErrors[entry.id] = err;
        } else {
          validCount += 1;
        }
      }
      if (validCount === 0 && !cascadingEntriesError) {
        cascadingEntriesError = 'Complete at least one answer group with choices.';
      }
    }
  }

  const firstEntryErr = Object.values(entryErrors)[0];
  const firstError =
    labelError ||
    fieldKeyError ||
    optionsError ||
    ruleFieldError ||
    ruleOperatorError ||
    ruleValueError ||
    parentFieldError ||
    cascadingEntriesError ||
    firstEntryErr?.parentVal ||
    firstEntryErr?.childOptions ||
    null;

  return {
    labelError,
    fieldKeyError,
    optionsError,
    ruleFieldError,
    ruleOperatorError,
    ruleValueError,
    parentFieldError,
    cascadingEntriesError,
    entryErrors,
    firstError,
    isValid: firstError === null,
  };
}

export function buildCustomFieldPayload(params: {
  label: string;
  fieldKey: string;
  isEditing: boolean;
  isFieldKeyManuallyEdited: boolean;
  dataType: ClinicCustomFieldDefinition['dataType'];
  category: string;
  placeholder: string;
  isRequired: boolean;
  boundaryMode: BoundaryMode;
  options: string;
  hasVisibilityRule: boolean;
  ruleSource: 'custom_field' | 'static';
  ruleField: string;
  ruleOperator: VisibilityRule['operator'];
  ruleValue: string;
  isParentBoolean: boolean;
  isCascading: boolean;
  parentField: string;
  mappingEntries: CascadingMappingEntry[];
  defaultOptions: string;
}): Partial<ClinicCustomFieldDefinition> {
  const trimmedLabel = params.label.trim();
  const candidateKey =
    !params.isEditing && !params.isFieldKeyManuallyEdited && params.fieldKey.length === 0
      ? slugifyMachineKey(trimmedLabel)
      : params.fieldKey;

  let optionsJson: string | undefined;
  if (params.dataType === 'Select' && !params.isCascading) {
    const parsed = parseCommaList(params.options);
    if (parsed.length > 0) {
      optionsJson = JSON.stringify(parsed);
    }
  }

  let visibilityRuleJson: string | undefined;
  if (params.hasVisibilityRule && params.ruleField.trim()) {
    let val: unknown;
    if (params.isParentBoolean && params.ruleOperator !== 'not_empty') {
      val = normalizeBooleanRuleValue(params.ruleValue);
    } else if (params.ruleOperator === 'in') {
      val = parseCommaList(params.ruleValue);
    } else if (params.ruleOperator === 'not_empty') {
      val = undefined;
    } else {
      val = params.ruleValue.trim();
    }

    const ruleObj: VisibilityRule = {
      source: params.ruleSource,
      field: params.ruleField.trim(),
      operator: params.ruleOperator,
      ...(val !== undefined ? { value: val } : {}),
    };
    visibilityRuleJson = JSON.stringify(ruleObj);
  }

  let conditionalOptionsJson: string | undefined;
  if (params.dataType === 'Select' && params.isCascading && params.parentField.trim()) {
    const mapObj: Record<string, string[]> = {};
    for (const entry of params.mappingEntries) {
      if (entry.parentVal.trim()) {
        mapObj[entry.parentVal.trim()] = parseCommaList(entry.childOptions);
      }
    }
    const condObj: ConditionalOptionsConfig = {
      parentField: params.parentField.trim(),
      mapping: mapObj,
      defaultOptions: parseCommaList(params.defaultOptions),
    };
    conditionalOptionsJson = JSON.stringify(condObj);
  }

  return {
    label: trimmedLabel,
    fieldKey: candidateKey,
    dataType: params.dataType,
    category: params.category,
    placeholder: params.placeholder.trim() || undefined,
    isRequired: params.isRequired,
    boundaryMode: params.dataType === 'Date' ? params.boundaryMode : null,
    optionsJson,
    visibilityRuleJson,
    conditionalOptionsJson,
  };
}
