import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { useBreakpoint } from '../../utils/useBreakpoint';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  ErrorState,
  Icon,
  SegmentedControl,
  SkeletonList,
  ThemedText,
} from '../ui';
import { theme } from '../../constants/theme';
import { notify } from '../../utils/feedback';
import { getDeviceItem, setDeviceItem } from '../../utils/deviceStorage';
import {
  clinicService,
  resolveBackendTemplateKey,
  type ClinicCustomFieldDefinition,
  type CustomFieldTemplateDto,
} from '../../services/clinicService';
import { Chip } from './common';
import AddEditFieldModal from './AddEditFieldModal';
import SortableCustomFieldsList, { ReorderControlsMode } from './SortableCustomFieldsList';
import {
  formatRuleBadgeLabel,
  sortCustomFieldsByDisplayOrder,
} from './custom-fields/fieldModalValidation';
import QuestionSetTemplatesCard, {
  TEMPLATE_BUNDLES,
  type TemplateBundlePreset,
} from './custom-fields/QuestionSetTemplatesCard';
import CustomFieldRowContent from './custom-fields/CustomFieldRowContent';
import TemplateBundlePreviewModal from './custom-fields/TemplateBundlePreviewModal';

export { formatRuleBadgeLabel, TEMPLATE_BUNDLES, type TemplateBundlePreset };

const CATEGORY_FILTERS = [
  'All',
  'Demographics',
  'Academic',
  'Employment',
  'Clinical',
  'Insurance',
  'MedicalHistory',
] as const;

const REORDER_MODE_OPTIONS: Array<{ value: ReorderControlsMode; label: string }> = [
  { value: 'both', label: 'Both' },
  { value: 'dnd', label: 'Drag & Drop' },
  { value: 'arrows', label: 'Arrows only' },
];

interface CustomFieldsTabProps {
  fields: ClinicCustomFieldDefinition[];
  setFields: React.Dispatch<React.SetStateAction<ClinicCustomFieldDefinition[]>>;
  fieldsLoadError: string | null;
  showSkeletons: boolean;
  onRefreshFields: () => Promise<void>;
}

export default function CustomFieldsTab({
  fields,
  setFields,
  fieldsLoadError,
  showSkeletons,
  onRefreshFields,
}: CustomFieldsTabProps) {
  const { isCompact } = useBreakpoint();
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [showModal, setShowModal] = useState(false);
  const [editingField, setEditingField] = useState<ClinicCustomFieldDefinition | null>(null);
  const [modalSaveError, setModalSaveError] = useState<string | null>(null);
  const [showTemplatesSection, setShowTemplatesSection] = useState(false);
  const [installingBundle, setInstallingBundle] = useState<string | null>(null);
  const [templatesCatalog, setTemplatesCatalog] = useState<CustomFieldTemplateDto[] | null>(null);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [templatesLoadError, setTemplatesLoadError] = useState<string | null>(null);
  const [previewBundle, setPreviewBundle] = useState<TemplateBundlePreset | null>(null);
  const templatesLoadedRef = useRef(false);
  const templatesFetchInFlightRef = useRef(false);
  const [isReordering, setIsReordering] = useState(false);
  const [reorderMode, setReorderMode] = useState<ReorderControlsMode>(() => {
    const saved = getDeviceItem('clinicez_intake_reorder_mode');
    return saved === 'both' || saved === 'dnd' || saved === 'arrows' ? saved : 'both';
  });

  const handleSetReorderMode = (mode: ReorderControlsMode) => {
    setReorderMode(mode);
    setDeviceItem('clinicez_intake_reorder_mode', mode);
  };

  const loadTemplatesCatalog = useCallback(async (force = false) => {
    if (!force && templatesLoadedRef.current) return;
    if (templatesFetchInFlightRef.current) return;
    templatesFetchInFlightRef.current = true;
    setTemplatesLoading(true);
    setTemplatesLoadError(null);
    try {
      const [templates, err] = await clinicService.getCustomFieldTemplates('ClinicPatient');
      if (err || !templates) {
        setTemplatesLoadError(
          err?.message || 'Could not load question set details. Please try again.'
        );
        return;
      }
      templatesLoadedRef.current = true;
      setTemplatesCatalog(templates);
    } catch (error: any) {
      setTemplatesLoadError(
        error?.message || 'Could not load question set details. Please try again.'
      );
    } finally {
      templatesFetchInFlightRef.current = false;
      setTemplatesLoading(false);
    }
  }, []);

  const handleToggleTemplatesSection = () => {
    const next = !showTemplatesSection;
    setShowTemplatesSection(next);
    if (next) {
      void loadTemplatesCatalog();
    }
  };

  const handleOpenTemplatesSection = () => {
    setShowTemplatesSection(true);
    void loadTemplatesCatalog();
  };

  const handlePreviewBundle = (bundle: TemplateBundlePreset) => {
    setPreviewBundle(bundle);
    void loadTemplatesCatalog();
  };

  const templatesByKey = useMemo(() => {
    const map: Record<string, CustomFieldTemplateDto> = {};
    if (templatesCatalog) {
      for (const template of templatesCatalog) {
        if (template?.key) {
          map[template.key.toLowerCase()] = template;
        }
      }
    }
    return map;
  }, [templatesCatalog]);

  const existingFieldKeys = useMemo(
    () => new Set(fields.map((f) => f.fieldKey.toLowerCase())),
    [fields]
  );

  const activePreviewTemplate = previewBundle
    ? templatesByKey[resolveBackendTemplateKey(previewBundle.key).toLowerCase()] ?? null
    : null;

  const sortedFields = sortCustomFieldsByDisplayOrder(fields);
  const canDrag = selectedCategory === 'All';

  const visibleFields =
    selectedCategory === 'All'
      ? sortedFields
      : sortedFields.filter((f) => f.category?.toLowerCase() === selectedCategory.toLowerCase());

  const handleOpenAdd = () => {
    setEditingField(null);
    setModalSaveError(null);
    setShowModal(true);
  };

  const handleOpenEdit = (field: ClinicCustomFieldDefinition) => {
    setEditingField(field);
    setModalSaveError(null);
    setShowModal(true);
  };

  const handleSaveField = async (
    payload: Partial<ClinicCustomFieldDefinition>
  ): Promise<boolean> => {
    setModalSaveError(null);
    if (editingField) {
      const [updated, err] = await clinicService.updateCustomField(editingField.id, payload);
      if (err || !updated) {
        const msg = err?.message || 'Could not update registration question.';
        setModalSaveError(msg);
        notify.error(msg);
        return false;
      }
      setFields((prev) => prev.map((f) => (f.id === editingField.id ? { ...f, ...updated } : f)));
      notify.success(`Question "${updated.label}" updated.`);
      return true;
    }

    const nextDisplayOrder =
      fields.length > 0 ? Math.max(...fields.map((f) => f.displayOrder ?? 0)) + 1 : 1;
    const [created, err] = await clinicService.createCustomField({
      entityType: 'ClinicPatient',
      displayOrder: nextDisplayOrder,
      ...payload,
    });
    if (err || !created) {
      const msg = err?.message || 'Could not add registration question.';
      setModalSaveError(msg);
      notify.error(msg);
      return false;
    }
    setFields((prev) => [...prev, created]);
    notify.success(`Question "${created.label}" added.`);
    return true;
  };

  const handleDeleteField = async (id: string) => {
    const [_, err] = await clinicService.deleteCustomField(id);
    if (err) {
      notify.error(err.message || 'Could not delete registration question.');
      return;
    }
    setFields((prev) => prev.filter((f) => f.id !== id));
    notify.success('Registration question deleted.');
  };

  const persistReorder = async (
    reordered: ClinicCustomFieldDefinition[],
    previousFields: ClinicCustomFieldDefinition[],
    successMsg: string
  ) => {
    setIsReordering(true);
    setFields(reordered);
    try {
      const [_, err] = await clinicService.reorderCustomFields(reordered.map((f) => f.id));
      if (err) {
        notify.error(err.message || 'Could not save question order.');
        setFields(previousFields);
        await onRefreshFields();
      } else {
        notify.success(successMsg);
      }
    } catch (error: any) {
      notify.error(error?.message || 'Could not save question order.');
      setFields(previousFields);
      await onRefreshFields();
    } finally {
      setIsReordering(false);
    }
  };

  const handleReorderEnd = async (newOrderedIds: string[]) => {
    if (isReordering) return;
    const previousFields = fields.map((f) => ({ ...f }));
    const fieldMap = new Map(sortedFields.map((f) => [f.id, f]));
    const reordered: ClinicCustomFieldDefinition[] = [];
    newOrderedIds.forEach((id, idx) => {
      const field = fieldMap.get(id);
      if (field) reordered.push({ ...field, displayOrder: idx + 1 });
    });
    sortedFields.forEach((f) => {
      if (!newOrderedIds.includes(f.id)) {
        reordered.push({ ...f, displayOrder: reordered.length + 1 });
      }
    });
    await persistReorder(reordered, previousFields, 'Question order updated.');
  };

  const handleMove = async (fieldId: string, direction: -1 | 1) => {
    if (isReordering) return;
    const globalIndex = sortedFields.findIndex((f) => f.id === fieldId);
    const swapIndex = globalIndex + direction;
    if (globalIndex < 0 || swapIndex < 0 || swapIndex >= sortedFields.length) return;

    const previousFields = fields.map((f) => ({ ...f }));
    const current = sortedFields[globalIndex];
    const nextList = [...sortedFields];
    nextList[globalIndex] = nextList[swapIndex];
    nextList[swapIndex] = current;
    const reordered = nextList.map((f, i) => ({ ...f, displayOrder: i + 1 }));
    await persistReorder(
      reordered,
      previousFields,
      `Moved "${current.label}" ${direction < 0 ? 'up' : 'down'}.`
    );
  };

  const handleInstallBundle = async (templateKey: string): Promise<boolean> => {
    setInstallingBundle(templateKey);
    const [installed, err] = await clinicService.installTemplateBundle(templateKey);
    setInstallingBundle(null);
    if (err || !installed) {
      notify.error(err?.message || `Could not add question set (${templateKey}).`);
      return false;
    }
    setFields(installed);
    notify.success('Question set added to registration form.');
    await onRefreshFields();
    return true;
  };

  const handleInstallFromPreview = async (templateKey: string) => {
    const ok = await handleInstallBundle(templateKey);
    if (ok) {
      setPreviewBundle(null);
    }
  };

  return (
    <View style={styles.container}>
      <QuestionSetTemplatesCard
        expanded={showTemplatesSection}
        onToggleExpanded={handleToggleTemplatesSection}
        installingBundle={installingBundle}
        onInstallBundle={handleInstallBundle}
        onPreviewBundle={handlePreviewBundle}
        templatesByKey={templatesByKey}
      />

      <Card testID="custom-fields-tab">
        <CardHeader
          icon="sliders"
          title="Active Questions"
          subtitle="Extra questions asked when registering a patient, arranged in the order they appear"
          rightAction={
            <Button
              title="Add Question"
              icon="plus"
              onPress={handleOpenAdd}
              disabled={showSkeletons}
            />
          }
        />
        <CardContent>
          {showSkeletons ? (
            <SkeletonList rows={4} />
          ) : (
            <>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.chipScroll}
                contentContainerStyle={styles.chipRow}
              >
                {CATEGORY_FILTERS.map((cat) => {
                  const count =
                    cat === 'All'
                      ? fields.length
                      : fields.filter((f) => f.category?.toLowerCase() === cat.toLowerCase())
                          .length;
                  const displayCat = cat === 'MedicalHistory' ? 'Medical History' : cat;
                  return (
                    <Chip
                      key={cat}
                      label={`${displayCat} (${count})`}
                      active={selectedCategory === cat}
                      onPress={() => setSelectedCategory(cat)}
                    />
                  );
                })}
              </ScrollView>

              <View style={styles.reorderControlsToolbar}>
                <View style={styles.reorderModeLabelRow}>
                  <Icon name="gripVertical" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Reorder controls
                  </ThemedText>
                </View>
                <SegmentedControl<ReorderControlsMode>
                  size="sm"
                  accessibilityLabel="Reorder controls mode"
                  options={REORDER_MODE_OPTIONS}
                  value={reorderMode}
                  onChange={handleSetReorderMode}
                />
              </View>

              {selectedCategory !== 'All' && reorderMode !== 'arrows' && (
                <View style={styles.filteredCategoryBanner}>
                  <Icon name="info" size={theme.sizes.iconSm} color={theme.colors.info} />
                  <ThemedText variant="caption" color={theme.colors.infoText} style={styles.flex1}>
                    {reorderMode === 'dnd'
                      ? `Showing "${selectedCategory}" questions only. Switch to "All" to drag and reorder across all questions.`
                      : `Showing "${selectedCategory}" questions only. Switch to "All" to drag and reorder across all questions, or use the Up/Down arrows.`}
                  </ThemedText>
                </View>
              )}

              {fieldsLoadError ? (
                <ErrorState
                  compact
                  title="Could not load registration questions"
                  message={fieldsLoadError}
                  onRetry={onRefreshFields}
                />
              ) : visibleFields.length === 0 ? (
                <EmptyState
                  icon="clipboard"
                  title="No extra registration questions yet"
                  description="Add your own registration questions or choose a ready-made question set."
                  actionTitle="Browse Question Sets"
                  onAction={handleOpenTemplatesSection}
                />
              ) : (
                <SortableCustomFieldsList
                  fields={visibleFields}
                  sortedFields={sortedFields}
                  isReordering={isReordering}
                  canDrag={canDrag}
                  reorderMode={reorderMode}
                  onReorderEnd={handleReorderEnd}
                  onMoveUp={(id) => handleMove(id, -1)}
                  onMoveDown={(id) => handleMove(id, 1)}
                  renderFieldContent={(field) => (
                    <CustomFieldRowContent
                      field={field}
                      allFields={fields}
                      isCompact={isCompact}
                      onEdit={handleOpenEdit}
                      onDelete={handleDeleteField}
                    />
                  )}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>

      <AddEditFieldModal
        visible={showModal}
        onClose={() => setShowModal(false)}
        fieldToEdit={editingField}
        existingFields={fields}
        onSave={handleSaveField}
        saveError={modalSaveError}
      />

      <TemplateBundlePreviewModal
        visible={previewBundle !== null}
        bundle={previewBundle}
        template={activePreviewTemplate}
        loading={templatesLoading}
        loadError={templatesLoadError}
        onRetry={() => {
          void loadTemplatesCatalog(true);
        }}
        existingFieldKeys={existingFieldKeys}
        isInstalling={previewBundle !== null && installingBundle === previewBundle.key}
        installDisabled={installingBundle !== null}
        onInstall={handleInstallFromPreview}
        onClose={() => setPreviewBundle(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.lg,
  },
  chipScroll: {
    flexGrow: 0,
    marginBottom: theme.spacing.sm,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
  },
  reorderControlsToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceMuted,
    borderRadius: theme.radii.sm,
    marginBottom: theme.spacing.md,
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  reorderModeLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  filteredCategoryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
    backgroundColor: theme.colors.infoBg,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.infoBorder,
    marginBottom: theme.spacing.md,
  },
  flex1: {
    flex: 1,
  },
});
