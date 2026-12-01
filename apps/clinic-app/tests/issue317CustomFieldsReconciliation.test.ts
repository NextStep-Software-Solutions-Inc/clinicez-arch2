import { describe, expect, test } from 'bun:test';
import {
  getAvailableOptions,
  getEmptySelectOptionsMessage,
} from '../components/custom-fields/DynamicCustomFieldsRenderer';
import {
  validateFieldLabel,
  validateCustomFieldForm,
} from '../components/settings/custom-fields/fieldModalValidation';
import type { ClinicCustomFieldDefinition } from '../services/clinicService';

const USTP_PROGRAM_FIELD: ClinicCustomFieldDefinition = {
  id: 'field-program',
  tenantId: 'tnt-ustp',
  clinicId: 'clinic-ustp',
  entityType: 'Patient',
  fieldKey: 'program',
  label: 'Degree / Academic Program',
  dataType: 'Select',
  category: 'Student',
  isRequired: true,
  displayOrder: 4,
  optionsJson: '[]',
  placeholder: 'Select academic program',
  isActive: true,
  visibilityRuleJson: JSON.stringify({
    source: 'custom_field',
    field: 'affiliation',
    operator: 'equals',
    value: 'Student',
  }),
  conditionalOptionsJson: JSON.stringify({
    parentField: 'college',
    mapping: {
      'College of Engineering and Architecture': [
        'BS Civil Engineering',
        'BS Geodetic Engineering',
        'BS Mechanical Engineering',
      ],
      'College of Information Technology and Computing': [
        'BS Information Technology',
        'BS Computer Science',
      ],
    },
    defaultOptions: [],
  }),
};

describe('Issue 317 — Dependent Dropdown Resolution & Duplicate Label Prevention', () => {
  test('resolves program options for normalized migrated college value and pre-selected program', () => {
    const values = {
      affiliation: 'Student',
      college: 'College of Engineering and Architecture',
      program: 'BS Geodetic Engineering',
    };

    const options = getAvailableOptions(USTP_PROGRAM_FIELD, values);
    expect(options).toEqual([
      'BS Civil Engineering',
      'BS Geodetic Engineering',
      'BS Mechanical Engineering',
    ]);
    expect(options).toContain(values.program);
  });

  test('returns empty list for unnormalized legacy acronym when mapping uses canonical college names', () => {
    const options = getAvailableOptions(USTP_PROGRAM_FIELD, {
      college: 'CEA',
    });

    expect(options).toEqual([]);
  });

  test('differentiates empty-state message when parent value is missing vs selected with no matching choices', () => {
    expect(getEmptySelectOptionsMessage(USTP_PROGRAM_FIELD, {})).toBe(
      'Select a parent value first to view available options.'
    );

    expect(getEmptySelectOptionsMessage(USTP_PROGRAM_FIELD, { college: '   ' })).toBe(
      'Select a parent value first to view available options.'
    );

    expect(
      getEmptySelectOptionsMessage(USTP_PROGRAM_FIELD, { college: 'College of Medicine' })
    ).toBe('No options available for the selected parent value.');

    const flatField: ClinicCustomFieldDefinition = {
      ...USTP_PROGRAM_FIELD,
      id: 'field-flat',
      fieldKey: 'flat_select',
      conditionalOptionsJson: undefined,
    };
    expect(getEmptySelectOptionsMessage(flatField, {})).toBe('No options configured.');
  });

  test('validateFieldLabel blocks duplicate active labels case-insensitively while allowing self-edit and inactive reuse', () => {
    const existing: ClinicCustomFieldDefinition[] = [
      USTP_PROGRAM_FIELD,
      {
        ...USTP_PROGRAM_FIELD,
        id: 'field-retired',
        fieldKey: 'legacy_field',
        label: 'Retired Question',
        isActive: false,
      },
    ];

    expect(validateFieldLabel('  degree /  academic program  ', existing, null)).toBe(
      'A registration question with this label already exists.'
    );
    expect(validateFieldLabel('Degree / Academic Program', existing, USTP_PROGRAM_FIELD.id)).toBeNull();
    expect(validateFieldLabel('Retired Question', existing, null)).toBeNull();
  });

  test('validateCustomFieldForm flags duplicate label even when Field ID differs (e.g. degree_program)', () => {
    const result = validateCustomFieldForm({
      label: 'Degree / Academic Program',
      fieldKey: 'degree_program',
      isEditing: false,
      isFieldKeyManuallyEdited: true,
      dataType: 'Select',
      options: 'BS Civil Engineering, BS Architecture',
      hasVisibilityRule: false,
      ruleField: '',
      ruleOperator: 'equals',
      ruleValue: '',
      isParentBoolean: false,
      isCascading: false,
      parentField: '',
      mappingEntries: [],
      existingFields: [USTP_PROGRAM_FIELD],
      editingFieldId: null,
    });

    expect(result.isValid).toBe(false);
    expect(result.labelError).toBe('A registration question with this label already exists.');
    expect(result.fieldKeyError).toBeNull();
  });
});
