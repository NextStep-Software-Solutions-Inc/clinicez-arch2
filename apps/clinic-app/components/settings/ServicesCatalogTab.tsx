import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useBreakpoint } from '../../utils/useBreakpoint';
import ThemedText from '../ui/ThemedText';
import Button from '../ui/Button';
import Chip from '../ui/Chip';
import EmptyState from '../ui/EmptyState';
import ErrorState from '../ui/ErrorState';
import { SkeletonList } from '../ui/Skeleton';
import { Card, CardContent, CardHeader } from '../ui/Card';
import Icon from '../ui/Icon';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import {
  clinicService,
  isVerificationConflictError,
  type ClinicServiceItem,
  type PlatformVerificationStatus,
} from '../../services/clinicService';
import { PendingVerificationNote } from './common';
import {
  FILTER_CATEGORIES,
  SERVICE_CATEGORY_LABEL,
  renderServiceCatalogRow,
} from './services/ServiceCatalogRow';
import {
  renderServiceItemFormModal,
  validateServiceCode,
  validateServiceName,
  validateServicePrice,
} from './services/ServiceItemFormModal';

interface ServiceDraft {
  code: string;
  name: string;
  category: string;
  price: string;
  description: string;
  philHealthCode: string;
  isActive: boolean;
}

type TouchedFields = { code?: boolean; name?: boolean; price?: boolean };

const makeEmptyDraft = (category = 'Consultation', code = ''): ServiceDraft => ({
  code,
  name: '',
  category,
  price: '500',
  description: '',
  philHealthCode: '',
  isActive: true,
});

interface ServicesCatalogTabProps {
  services: ClinicServiceItem[];
  setServices: React.Dispatch<React.SetStateAction<ClinicServiceItem[]>>;
  servicesLoadError: string | null;
  showSkeletons: boolean;
  onRefreshServices: () => Promise<void>;
  formatPeso: (v: number | undefined | null) => string;
  showAddModal: boolean;
  setShowAddModal: (show: boolean) => void;
  platformVerificationStatus?: PlatformVerificationStatus;
  onRefreshVerificationState?: () => Promise<void>;
}

export default function ServicesCatalogTab({
  services,
  setServices,
  servicesLoadError,
  showSkeletons,
  onRefreshServices,
  formatPeso,
  showAddModal,
  setShowAddModal,
  platformVerificationStatus,
  onRefreshVerificationState,
}: ServicesCatalogTabProps) {
  const isPendingFacility = platformVerificationStatus === 'PendingReview';
  const { isCompact } = useBreakpoint();
  const [selectedCategory, setSelectedCategory] = useState<string>('All');

  const [addDraft, setAddDraft] = useState<ServiceDraft>(() => makeEmptyDraft());
  const [addTouched, setAddTouched] = useState<TouchedFields>({});
  const [savingItem, setSavingItem] = useState(false);
  const [serviceError, setServiceError] = useState<string | null>(null);

  const [editingItem, setEditingItem] = useState<ClinicServiceItem | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editDraft, setEditDraft] = useState<ServiceDraft>(() => makeEmptyDraft());
  const [editTouched, setEditTouched] = useState<TouchedFields>({});
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [syncError, setSyncError] = useState<string | null>(null);
  const [seedingDental, setSeedingDental] = useState(false);

  const visibleServices =
    selectedCategory === 'All'
      ? services
      : services.filter((s) => s.category.toLowerCase() === selectedCategory.toLowerCase());

  const patchAddDraft = (patch: Partial<ServiceDraft>) => {
    setAddDraft((prev) => ({ ...prev, ...patch }));
    if (serviceError) setServiceError(null);
  };

  const patchEditDraft = (patch: Partial<ServiceDraft>) => {
    setEditDraft((prev) => ({ ...prev, ...patch }));
    if (editError) setEditError(null);
  };

  const handleOpenAdd = () => {
    setAddDraft(
      makeEmptyDraft(
        selectedCategory !== 'All' ? selectedCategory : 'Consultation',
        `SVC-${Math.floor(1000 + Math.random() * 9000)}`
      )
    );
    setAddTouched({});
    setServiceError(null);
    setSyncError(null);
    setShowAddModal(true);
  };

  const syncPendingFacilityAfterMutation = async (): Promise<boolean> => {
    if (!isPendingFacility) return true;
    const [, syncErr] = await clinicService.updatePendingDirectoryVerification();
    if (!syncErr) return true;

    const msg = isVerificationConflictError(syncErr)
      ? syncErr.message || 'Verification submission is no longer pending review. Refreshing status.'
      : syncErr.message || 'Service saved locally, but pending verification update failed.';
    setSyncError(msg);
    notify.error(msg);
    if (isVerificationConflictError(syncErr)) {
      await Promise.all([onRefreshServices(), onRefreshVerificationState?.()]);
    }
    return false;
  };

  const handleCreateService = async () => {
    setAddTouched({ code: true, name: true, price: true });
    const codeErr = validateServiceCode(addDraft.code, services);
    const nameErr = validateServiceName(addDraft.name);
    const priceCheck = validateServicePrice(addDraft.price);

    if (codeErr || nameErr || !priceCheck.valid || priceCheck.value === null) {
      setServiceError(codeErr || nameErr || priceCheck.error || 'Please fix the highlighted fields.');
      return;
    }

    setSavingItem(true);
    setServiceError(null);
    setSyncError(null);

    const [created, err] = await clinicService.createService({
      code: addDraft.code.trim().toUpperCase(),
      name: addDraft.name.trim(),
      category: addDraft.category,
      standardPrice: priceCheck.value,
      description: addDraft.description.trim() || undefined,
      philHealthCode: addDraft.philHealthCode.trim() || undefined,
      ...(isPendingFacility ? { skipPendingVerificationSync: true } : {}),
    });

    if (err || !created) {
      setSavingItem(false);
      setServiceError(err?.message || 'Could not save the service item.');
      return;
    }

    setServices((prev) => [...prev, created]);
    setAddDraft(makeEmptyDraft());
    setAddTouched({});
    setServiceError(null);
    setShowAddModal(false);

    const synced = await syncPendingFacilityAfterMutation();
    setSavingItem(false);
    if (synced) {
      notify.success(
        isPendingFacility
          ? `Service "${created.name}" saved and pending verification submission updated.`
          : `Service "${created.name}" added to catalog.`
      );
    }
  };

  const handleOpenEdit = (item: ClinicServiceItem) => {
    setEditingItem(item);
    setEditDraft({
      code: item.code,
      name: item.name,
      category: item.category,
      price: String(item.standardPrice),
      description: item.description || '',
      philHealthCode: item.philHealthCode || '',
      isActive: item.isActive,
    });
    setEditTouched({});
    setEditError(null);
    setSyncError(null);
    setShowEditModal(true);
  };

  const handleUpdateService = async () => {
    if (!editingItem) return;
    setEditTouched({ name: true, price: true });
    const nameErr = validateServiceName(editDraft.name);
    const priceCheck = validateServicePrice(editDraft.price);

    if (nameErr || !priceCheck.valid || priceCheck.value === null) {
      setEditError(nameErr || priceCheck.error || 'Please fix the highlighted fields.');
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    setSyncError(null);

    const trimmedPhilHealthCode = editDraft.philHealthCode.trim() || undefined;
    const preservePhilHealthDescription =
      trimmedPhilHealthCode && trimmedPhilHealthCode === editingItem.philHealthCode?.trim()
        ? editingItem.philHealthDescription
        : undefined;

    const [updated, err] = await clinicService.updateService(editingItem.id, {
      name: editDraft.name.trim(),
      category: editDraft.category,
      standardPrice: priceCheck.value,
      description: editDraft.description.trim() || undefined,
      isActive: editDraft.isActive,
      philHealthCode: trimmedPhilHealthCode,
      philHealthDescription: preservePhilHealthDescription,
      isPhilHealthFormulary: Boolean(trimmedPhilHealthCode),
      ...(isPendingFacility ? { skipPendingVerificationSync: true } : {}),
    });

    if (err || !updated) {
      setSavingEdit(false);
      setEditError(err?.message || 'Could not update the service item.');
      return;
    }

    setServices((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    setEditError(null);
    setEditingItem(null);
    setShowEditModal(false);

    const synced = await syncPendingFacilityAfterMutation();
    setSavingEdit(false);
    if (synced) {
      notify.success(
        isPendingFacility
          ? `Service "${updated.name}" saved and pending verification submission updated.`
          : `Service "${updated.name}" updated successfully.`
      );
    }
  };

  const handleToggleActive = async (item: ClinicServiceItem) => {
    setSyncError(null);
    const nextActive = !item.isActive;
    const [updated, err] = await clinicService.updateService(item.id, {
      name: item.name,
      category: item.category,
      standardPrice: item.standardPrice,
      description: item.description,
      isActive: nextActive,
      philHealthCode: item.philHealthCode,
      philHealthDescription: item.philHealthDescription,
      isPhilHealthFormulary: item.isPhilHealthFormulary,
      ...(isPendingFacility ? { skipPendingVerificationSync: true } : {}),
    });
    if (err || !updated) {
      notify.error(err?.message || 'Could not update service status.');
      return;
    }
    setServices((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    const synced = await syncPendingFacilityAfterMutation();
    if (synced) {
      notify.success(
        isPendingFacility
          ? `Service "${item.name}" ${nextActive ? 'activated' : 'deactivated'} and pending verification submission updated.`
          : `Service "${item.name}" ${nextActive ? 'activated' : 'deactivated'}.`
      );
    }
  };

  const handleSeedDentalServices = async () => {
    if (seedingDental) return;
    setSyncError(null);
    setSeedingDental(true);
    const [seeded, err] = await clinicService.seedDentalServices(
      isPendingFacility ? { skipPendingVerificationSync: true } : undefined
    );

    if (err || !seeded) {
      setSeedingDental(false);
      notify.error(err?.message || 'Could not add standard dental services.');
      return;
    }

    if (onRefreshServices) await onRefreshServices();
    setServices((prev) => {
      const existingCodes = new Set(prev.map((s) => s.code.toUpperCase()));
      const toAdd = seeded.filter((s) => !existingCodes.has(s.code.toUpperCase()));
      return toAdd.length > 0 ? [...prev, ...toAdd] : prev;
    });

    const synced = await syncPendingFacilityAfterMutation();
    setSeedingDental(false);
    if (synced) {
      notify.success(
        isPendingFacility
          ? 'Standard dental services added and pending verification submission updated.'
          : 'Standard dental services added to catalog successfully.'
      );
    }
  };

  return (
    <View style={styles.container}>
      <Card testID="services-catalog-tab">
        <CardHeader
          icon="tag"
          title="Fee Schedule & Services Catalog"
          subtitle="Consultations, lab tests, procedures, and standard fees"
          rightAction={
            <View style={styles.headerActions}>
              <Button title="Add service item" icon="plus" onPress={handleOpenAdd} />
            </View>
          }
        />
        <CardContent>
          {isPendingFacility ? (
            <View style={styles.pendingBanner}>
              <PendingVerificationNote testID="services-pending-helper-note" />
            </View>
          ) : null}

          {syncError ? (
            <View testID="services-sync-error-banner" style={styles.errorBox}>
              <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
              <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
                {syncError}
              </ThemedText>
            </View>
          ) : null}

          <View style={styles.categoryFilterRow} testID="services-category-filter-bar">
            {FILTER_CATEGORIES.map((cat) => {
              const count =
                cat === 'All'
                  ? services.length
                  : services.filter((s) => s.category.toLowerCase() === cat.toLowerCase()).length;
              return (
                <Chip
                  key={cat}
                  size="sm"
                  label={`${SERVICE_CATEGORY_LABEL[cat] || cat} (${count})`}
                  active={selectedCategory === cat}
                  onPress={() => setSelectedCategory(cat)}
                />
              );
            })}
          </View>

          {showSkeletons ? (
            <SkeletonList rows={4} />
          ) : servicesLoadError ? (
            <ErrorState
              compact
              title="Could not load the catalog"
              message={servicesLoadError}
              onRetry={onRefreshServices}
            />
          ) : visibleServices.length === 0 ? (
            <EmptyState
              icon="clipboard"
              title={
                selectedCategory === 'Dental'
                  ? 'No dental services in catalog'
                  : 'No catalog items found'
              }
              description={
                selectedCategory === 'Dental'
                  ? 'Add standard Philippine primary care dental services (oral prophylaxis, fillings, extractions, sealants, and more) to your clinic fee schedule.'
                  : selectedCategory === 'All'
                  ? 'Add consultation fees and medical procedures to your clinic price list.'
                  : `No items in ${SERVICE_CATEGORY_LABEL[selectedCategory] ?? selectedCategory} category yet.`
              }
              actionTitle={
                selectedCategory === 'Dental'
                  ? 'Add Standard Dental Services'
                  : 'Add first service'
              }
              onAction={
                selectedCategory === 'Dental' ? handleSeedDentalServices : handleOpenAdd
              }
            />
          ) : (
            <View style={styles.serviceList}>
              {visibleServices.map((item) =>
                renderServiceCatalogRow({
                  item,
                  isCompact,
                  formatPeso,
                  onEdit: handleOpenEdit,
                  onToggleActive: handleToggleActive,
                })
              )}
            </View>
          )}
        </CardContent>
      </Card>

      {renderServiceItemFormModal({
        mode: 'add',
        visible: showAddModal,
        onClose: () => setShowAddModal(false),
        onSubmit: handleCreateService,
        saving: savingItem,
        submitError: serviceError,
        isPendingFacility,
        existingServices: services,
        code: addDraft.code,
        onChangeCode: (code) => patchAddDraft({ code }),
        name: addDraft.name,
        onChangeName: (name) => patchAddDraft({ name }),
        category: addDraft.category,
        onChangeCategory: (category) => patchAddDraft({ category }),
        price: addDraft.price,
        onChangePrice: (price) => patchAddDraft({ price }),
        philHealthCode: addDraft.philHealthCode,
        onChangePhilHealthCode: (philHealthCode) => patchAddDraft({ philHealthCode }),
        description: addDraft.description,
        onChangeDescription: (description) => patchAddDraft({ description }),
        touchedFields: addTouched,
        onTouchField: (field) => setAddTouched((prev) => ({ ...prev, [field]: true })),
      })}

      {renderServiceItemFormModal({
        mode: 'edit',
        visible: showEditModal,
        onClose: () => setShowEditModal(false),
        onSubmit: handleUpdateService,
        saving: savingEdit,
        submitError: editError,
        isPendingFacility,
        existingServices: services,
        code: editingItem?.code || '',
        name: editDraft.name,
        onChangeName: (name) => patchEditDraft({ name }),
        category: editDraft.category,
        onChangeCategory: (category) => patchEditDraft({ category }),
        price: editDraft.price,
        onChangePrice: (price) => patchEditDraft({ price }),
        philHealthCode: editDraft.philHealthCode,
        onChangePhilHealthCode: (philHealthCode) => patchEditDraft({ philHealthCode }),
        description: editDraft.description,
        onChangeDescription: (description) => patchEditDraft({ description }),
        isActive: editDraft.isActive,
        onChangeIsActive: (isActive) => patchEditDraft({ isActive }),
        touchedFields: editTouched,
        onTouchField: (field) => setEditTouched((prev) => ({ ...prev, [field]: true })),
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  categoryFilterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.md,
  },
  serviceList: {
    gap: theme.spacing.sm,
  },
  pendingBanner: {
    marginBottom: theme.spacing.sm,
  },
  flex1: {
    flex: 1,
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
