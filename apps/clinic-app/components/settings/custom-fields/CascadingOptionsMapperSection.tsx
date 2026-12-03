import React from 'react';
import { View, StyleSheet } from 'react-native';
import {
  Badge,
  Button,
  CollapsibleSection,
  Icon,
  Input,
  Switch,
  ThemedText,
} from '../../ui';
import { theme } from '../../../constants/theme';
import { ClinicCustomFieldDefinition } from '../../../services/clinicService';
import { Chip, FieldGroup } from '../common';
import { type CascadingMappingEntry } from './fieldModalValidation';

export interface CascadingOptionsMapperSectionProps {
  isCascading: boolean;
  onToggleCascading: (val: boolean) => void;
  parentField: string;
  onSelectParentField: (key: string) => void;
  candidateParentFields: ClinicCustomFieldDefinition[];
  mappingEntries: CascadingMappingEntry[];
  onAddMappingEntry: () => void;
  onRemoveMappingEntry: (id: string) => void;
  onUpdateMappingEntry: (id: string, key: 'parentVal' | 'childOptions', val: string) => void;
  onBlurMappingEntry: (id: string, key: 'parentVal' | 'childOptions') => void;
  defaultOptions: string;
  onChangeDefaultOptions: (val: string) => void;
  parentFieldError?: string | null;
  cascadingEntriesError?: string | null;
  entryErrors: Record<string, { parentVal?: string; childOptions?: string }>;
}

export default function CascadingOptionsMapperSection({
  isCascading,
  onToggleCascading,
  parentField,
  onSelectParentField,
  candidateParentFields,
  mappingEntries,
  onAddMappingEntry,
  onRemoveMappingEntry,
  onUpdateMappingEntry,
  onBlurMappingEntry,
  defaultOptions,
  onChangeDefaultOptions,
  parentFieldError,
  cascadingEntriesError,
  entryErrors,
}: CascadingOptionsMapperSectionProps) {
  const selectParentFields = candidateParentFields.filter((f) => f.dataType === 'Select');

  return (
    <View style={styles.sectionCard}>
      <View style={styles.sectionHeaderRow}>
        <View style={styles.rowAlign}>
          <Icon name="tag" size={theme.sizes.iconSm} color={theme.colors.purple} />
          <ThemedText variant="bodyBold">Filter Choices by Earlier Answer</ThemedText>
        </View>
        <Switch
          value={isCascading}
          onValueChange={onToggleCascading}
          accessibilityLabel="Filter Choices by Earlier Answer"
        />
      </View>

      <CollapsibleSection expanded={isCascading}>
        <View style={styles.body}>
          <ThemedText variant="caption" color={theme.colors.textMuted}>
            Show different dropdown choices depending on what was picked in an earlier dropdown question.
          </ThemedText>

          <FieldGroup label="Earlier Dropdown Question">
            <View style={styles.chipRow}>
              {selectParentFields.length === 0 ? (
                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  No earlier dropdown questions exist yet.
                </ThemedText>
              ) : (
                selectParentFields.map((f) => (
                  <Chip
                    key={f.fieldKey}
                    label={`${f.label} (${f.fieldKey})`}
                    active={parentField === f.fieldKey}
                    onPress={() => onSelectParentField(f.fieldKey)}
                  />
                ))
              )}
            </View>
            {parentFieldError ? (
              <ThemedText variant="caption" color={theme.colors.emergency}>
                {parentFieldError}
              </ThemedText>
            ) : null}
          </FieldGroup>

          <View style={styles.mappingList}>
            <View style={styles.rowBetween}>
              <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                Choices for Each Earlier Answer
              </ThemedText>
              <Button
                title="Add Answer Group"
                icon="plus"
                variant="secondary"
                size="sm"
                onPress={onAddMappingEntry}
              />
            </View>

            {cascadingEntriesError ? (
              <ThemedText variant="caption" color={theme.colors.emergency}>
                {cascadingEntriesError}
              </ThemedText>
            ) : null}

            {mappingEntries.map((entry, index) => {
              const errors = entryErrors[entry.id];
              return (
                <View key={entry.id} style={styles.mappingEntryCard}>
                  <View style={styles.rowBetween}>
                    <ThemedText variant="captionBold" color={theme.colors.primary}>
                      Answer Group {index + 1}
                    </ThemedText>
                    <Button
                      title="Remove"
                      icon="trash"
                      variant="dangerGhost"
                      size="xs"
                      onPress={() => onRemoveMappingEntry(entry.id)}
                    />
                  </View>
                  <Input
                    label="Earlier Answer"
                    required
                    value={entry.parentVal}
                    onChangeText={(v) => onUpdateMappingEntry(entry.id, 'parentVal', v)}
                    onBlur={() => onBlurMappingEntry(entry.id, 'parentVal')}
                    error={errors?.parentVal}
                    placeholder="Enter earlier answer"
                  />
                  <Input
                    label="Dropdown Choices (comma separated)"
                    required
                    value={entry.childOptions}
                    onChangeText={(v) => onUpdateMappingEntry(entry.id, 'childOptions', v)}
                    onBlur={() => onBlurMappingEntry(entry.id, 'childOptions')}
                    error={errors?.childOptions}
                    placeholder="Enter choices separated by commas"
                  />
                </View>
              );
            })}
          </View>

          <Input
            label="Default Choices (when no earlier answer is picked)"
            value={defaultOptions}
            onChangeText={onChangeDefaultOptions}
            placeholder="Enter default choices separated by commas"
          />

          {parentField ? (
            <View style={styles.previewBox}>
              <Badge
                label={`Depends on ${parentField} (${mappingEntries.length} answer groups)`}
                variant="purple"
                size="md"
              />
            </View>
          ) : null}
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
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  body: {
    gap: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  mappingList: {
    gap: theme.spacing.sm,
  },
  mappingEntryCard: {
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    backgroundColor: theme.colors.surfaceMuted,
    gap: theme.spacing.xs,
  },
  previewBox: {
    padding: theme.spacing.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radii.sm,
    gap: theme.spacing.xs,
  },
});
