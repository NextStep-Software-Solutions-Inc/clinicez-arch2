import React from 'react';
import { View, StyleSheet } from 'react-native';
import ThemedText from '../../ui/ThemedText';
import Button from '../../ui/Button';
import Chip from '../../ui/Chip';
import Input from '../../ui/Input';
import Modal from '../../ui/Modal';
import Icon from '../../ui/Icon';
import { theme } from '../../../constants/theme';
import type { ClinicServiceItem } from '../../../services/clinicService';
import { PENDING_VERIFICATION_BUTTON_LABEL } from '../../../utils/directoryVerification';
import { FieldGroup, PendingVerificationNote } from '../common';
import { FORM_CATEGORIES, SERVICE_CATEGORY_LABEL } from './ServiceCatalogRow';

export const SERVICE_PRICE_REGEX = /^\d+(\.\d{1,2})?$/;
export const MIN_SERVICE_PRICE = 0;
export const MAX_SERVICE_PRICE = 1000000;

export function validateServicePrice(raw: string): {
  valid: boolean;
  value: number | null;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      value: null,
      error: 'Enter a standard fee between ₱0 and ₱1,000,000.',
    };
  }
  if (trimmed.startsWith('-')) {
    return {
      valid: false,
      value: null,
      error: 'Standard fee cannot be negative.',
    };
  }
  if (!SERVICE_PRICE_REGEX.test(trimmed)) {
    return {
      valid: false,
      value: null,
      error: 'Enter a valid amount (numbers only, up to 2 decimal places).',
    };
  }
  const parsed = Number(trimmed);
  if (
    !Number.isFinite(parsed) ||
    parsed < MIN_SERVICE_PRICE ||
    parsed > MAX_SERVICE_PRICE
  ) {
    return {
      valid: false,
      value: null,
      error: 'Standard fee must be between ₱0 and ₱1,000,000.',
    };
  }
  return { valid: true, value: parsed };
}

export function validateServiceName(raw: string): string | undefined {
  return raw.trim().length === 0 ? 'Item name is required.' : undefined;
}

export function validateServiceCode(
  raw: string,
  existingServices: ClinicServiceItem[]
): string | undefined {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) {
    return 'Item code is required.';
  }
  const isDuplicate = existingServices.some(
    (svc) => svc.code.trim().toUpperCase() === trimmed
  );
  if (isDuplicate) {
    return 'An item with this code already exists in your catalog.';
  }
  return undefined;
}

export interface ServiceItemFormModalProps {
  mode: 'add' | 'edit';
  visible: boolean;
  onClose: () => void;
  onSubmit: () => void;
  saving: boolean;
  submitError: string | null;
  isPendingFacility: boolean;
  existingServices: ClinicServiceItem[];
  code: string;
  onChangeCode?: (val: string) => void;
  name: string;
  onChangeName: (val: string) => void;
  category: string;
  onChangeCategory: (cat: string) => void;
  price: string;
  onChangePrice: (val: string) => void;
  philHealthCode: string;
  onChangePhilHealthCode: (val: string) => void;
  description: string;
  onChangeDescription: (val: string) => void;
  isActive?: boolean;
  onChangeIsActive?: (active: boolean) => void;
  touchedFields: { code?: boolean; name?: boolean; price?: boolean };
  onTouchField: (field: 'code' | 'name' | 'price') => void;
}

export function renderServiceItemFormModal({
  mode,
  visible,
  onClose,
  onSubmit,
  saving,
  submitError,
  isPendingFacility,
  existingServices,
  code,
  onChangeCode,
  name,
  onChangeName,
  category,
  onChangeCategory,
  price,
  onChangePrice,
  philHealthCode,
  onChangePhilHealthCode,
  description,
  onChangeDescription,
  isActive = true,
  onChangeIsActive,
  touchedFields,
  onTouchField,
}: ServiceItemFormModalProps) {
  const isEdit = mode === 'edit';
  const codeValidationError = isEdit
    ? undefined
    : validateServiceCode(code, existingServices);
  const nameValidationError = validateServiceName(name);
  const priceValidation = validateServicePrice(price);

  const visibleCodeError =
    !isEdit && (touchedFields.code || code.trim().length > 0)
      ? codeValidationError
      : undefined;
  const visibleNameError = touchedFields.name ? nameValidationError : undefined;
  const visiblePriceError =
    touchedFields.price || price.trim().length > 0
      ? priceValidation.error
      : undefined;

  const hasValidationErrors = Boolean(
    codeValidationError || nameValidationError || !priceValidation.valid
  );

  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={isEdit ? 'Edit catalog service item' : 'Add catalog service item'}
      subtitle={
        isEdit
          ? `Updating ${code || 'service'}`
          : 'Define a consultation, clinical procedure, or diagnostic item.'
      }
      maxWidth={500}
      footer={
        <View style={styles.modalFooterWrap}>
          {isPendingFacility ? <PendingVerificationNote /> : null}
          <View style={styles.modalFooter}>
            <Button
              title="Cancel"
              variant="ghost"
              onPress={onClose}
              disabled={saving}
            />
            <Button
              title={
                isPendingFacility
                  ? PENDING_VERIFICATION_BUTTON_LABEL
                  : isEdit
                  ? 'Save changes'
                  : 'Save item'
              }
              onPress={onSubmit}
              loading={saving}
              disabled={saving || hasValidationErrors}
            />
          </View>
        </View>
      }
    >
      {submitError ? (
        <View style={styles.errorBox}>
          <Icon
            name="alertCircle"
            size={theme.sizes.iconSm}
            color={theme.colors.emergency}
          />
          <ThemedText
            variant="small"
            color={theme.colors.emergencyText}
            style={styles.flex1}
          >
            {submitError}
          </ThemedText>
        </View>
      ) : null}

      <View style={styles.formRow}>
        <Input
          containerStyle={styles.flexNarrow}
          label="Item code"
          required={!isEdit}
          disabled={isEdit}
          value={code}
          onChangeText={onChangeCode}
          onBlur={() => onTouchField('code')}
          error={visibleCodeError}
          placeholder={isEdit ? 'Code' : 'e.g. SVC-001'}
          autoCapitalize="characters"
        />
        <Input
          containerStyle={styles.flexNarrow}
          label="Standard fee (₱)"
          required
          value={price}
          onChangeText={onChangePrice}
          onBlur={() => onTouchField('price')}
          error={visiblePriceError}
          placeholder="500.00"
          keyboardType="numeric"
        />
      </View>

      <Input
        label="Item description / name"
        required
        value={name}
        onChangeText={onChangeName}
        onBlur={() => onTouchField('name')}
        error={visibleNameError}
        placeholder="e.g. Pediatric Consultation, Nebulization, CBC"
      />

      <FieldGroup label="Category">
        <View style={styles.modalChipRow}>
          {FORM_CATEGORIES.map((cat) => (
            <Chip
              key={cat}
              size="sm"
              label={SERVICE_CATEGORY_LABEL[cat] ?? cat}
              active={category === cat}
              onPress={() => onChangeCategory(cat)}
            />
          ))}
        </View>
      </FieldGroup>

      <Input
        label="PhilHealth statutory code (optional)"
        value={philHealthCode}
        onChangeText={onChangePhilHealthCode}
        placeholder="e.g. 93000, 82947"
      />

      <Input
        label="Notes or instructions (optional)"
        value={description}
        onChangeText={onChangeDescription}
        placeholder="Optional notes or procedure prep instructions"
        multiline
      />

      {isEdit && onChangeIsActive ? (
        <FieldGroup label="Status">
          <View style={styles.modalChipRow}>
            <Chip
              size="sm"
              label="Active (Available in appointments & billing)"
              active={isActive}
              onPress={() => onChangeIsActive(true)}
            />
            <Chip
              size="sm"
              label="Inactive (Archived from new bookings)"
              active={!isActive}
              onPress={() => onChangeIsActive(false)}
            />
          </View>
        </FieldGroup>
      ) : null}
    </Modal>
  );
}

export default function ServiceItemFormModal(props: ServiceItemFormModalProps) {
  return renderServiceItemFormModal(props);
}

const styles = StyleSheet.create({
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  modalFooterWrap: {
    gap: theme.spacing.xs,
    alignItems: 'flex-end',
  },
  formRow: {
    flexDirection: 'row',
    gap: theme.spacing.md,
    flexWrap: 'wrap',
  },
  flex1: {
    flex: 1,
  },
  flexNarrow: {
    flex: 1,
    minWidth: 140,
  },
  modalChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.emergencySubtle,
    borderRadius: theme.radii.md,
    marginBottom: theme.spacing.md,
  },
});
