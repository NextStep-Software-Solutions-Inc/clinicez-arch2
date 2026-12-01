import React, { useState, useMemo, useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import { Card, CardHeader, CardContent } from '../ui/Card';
import ThemedText from '../ui/ThemedText';
import Badge from '../ui/Badge';
import Chip from '../ui/Chip';
import SearchBar from '../ui/SearchBar';
import Input from '../ui/Input';
import { theme } from '../../constants/theme';
import type { EncounterReviewOfSystemsItemDto } from '../../services/clinicService';
import { useEhrOptions } from '../../hooks/useEhrOptions';
import { usePhilHealthCatalog } from '../../utils/usePhilHealthCatalog';

export interface ReviewOfSystemsOption {
  code: string;
  label: string;
}

export interface ReviewOfSystemsChecklistProps {
  items: EncounterReviewOfSystemsItemDto[];
  onChange: (items: EncounterReviewOfSystemsItemDto[]) => void;
  disabled?: boolean;
  options?: ReviewOfSystemsOption[];
  loading?: boolean;
  embedded?: boolean;
}

export default function ReviewOfSystemsChecklist({
  items,
  onChange,
  disabled = false,
  options: propOptions,
  loading: propLoading,
  embedded = false,
}: ReviewOfSystemsChecklistProps) {
  // Dynamic symptom options: injected options -> signs & symptoms catalog -> tenant EHR options fallback
  const needsRemoteOptions = !propOptions || propOptions.length === 0;
  const catalog = usePhilHealthCatalog('lib_signs_symptoms', needsRemoteOptions);
  const { options: ehrOptions, loading: ehrLoading } = useEhrOptions('ros_symptom', {
    enabled: needsRemoteOptions && !catalog.loading && (!catalog.items || catalog.items.length === 0),
  });

  const options: ReviewOfSystemsOption[] = useMemo(() => {
    if (propOptions && propOptions.length > 0) {
      return propOptions;
    }
    if (ehrOptions && ehrOptions.length > 0) {
      return ehrOptions.map((o) => ({ code: o.code, label: o.label }));
    }
    return (catalog.items || []).map((item) => ({
      code: item.code,
      label: item.description
        ? item.description.charAt(0).toUpperCase() + item.description.slice(1).toLowerCase()
        : item.code,
    }));
  }, [propOptions, ehrOptions, catalog.items]);

  const loading = propLoading ?? (ehrLoading && catalog.loading);

  const [filterText, setFilterText] = useState('');

  const isPainOption = (code: string, name?: string | null) =>
    code === '38' ||
    code.toLowerCase().includes('pain') ||
    (name?.toLowerCase() ?? '').includes('pain');

  const isOtherOption = (code: string, name?: string | null) =>
    code.toUpperCase() === 'X' ||
    code.toLowerCase().includes('other') ||
    (name?.toLowerCase() ?? '').includes('other');

  // Derive active inputs directly from items to preserve existing documented notes
  const activePainItem = useMemo(
    () => items.find((i) => isPainOption(i.optionCode, i.symptomName)),
    [items]
  );
  const activeOtherItem = useMemo(
    () => items.find((i) => isOtherOption(i.optionCode, i.symptomName)),
    [items]
  );

  const [painSiteInput, setPainSiteInput] = useState(activePainItem?.painSite || '');
  const [otherSpecifyInput, setOtherSpecifyInput] = useState(
    activeOtherItem?.othersSpecifyText || ''
  );

  useEffect(() => {
    if (activePainItem?.painSite !== undefined && activePainItem.painSite !== painSiteInput) {
      setPainSiteInput(activePainItem.painSite || '');
    }
  }, [activePainItem?.painSite, painSiteInput]);

  useEffect(() => {
    if (
      activeOtherItem?.othersSpecifyText !== undefined &&
      activeOtherItem.othersSpecifyText !== otherSpecifyInput
    ) {
      setOtherSpecifyInput(activeOtherItem.othersSpecifyText || '');
    }
  }, [activeOtherItem?.othersSpecifyText, otherSpecifyInput]);

  const filteredOptions = useMemo(() => {
    if (!filterText.trim()) return options;
    const lower = filterText.toLowerCase();
    return options.filter(
      (o) => o.label.toLowerCase().includes(lower) || o.code.toLowerCase().includes(lower)
    );
  }, [options, filterText]);

  const activeCodes = useMemo(() => {
    return new Set(items.map((i) => i.optionCode));
  }, [items]);

  const hasPain = useMemo(() => {
    return items.some((i) => isPainOption(i.optionCode, i.symptomName));
  }, [items]);

  const hasOther = useMemo(() => {
    return items.some((i) => isOtherOption(i.optionCode, i.symptomName));
  }, [items]);

  const toggleItem = (code: string, label: string) => {
    if (disabled) return;
    if (activeCodes.has(code)) {
      onChange(items.filter((i) => i.optionCode !== code));
    } else {
      const isPain = isPainOption(code, label);
      const isOther = isOtherOption(code, label);
      const newItem: EncounterReviewOfSystemsItemDto = {
        optionCode: code,
        symptomName: label,
        isPertinentPositive: true,
        painSite: isPain ? painSiteInput || null : null,
        othersSpecifyText: isOther ? otherSpecifyInput || null : null,
        remarks: label,
      };
      onChange([...items, newItem]);
    }
  };

  const updatePainSite = (site: string) => {
    setPainSiteInput(site);
    onChange(
      items.map((i) =>
        isPainOption(i.optionCode, i.symptomName) ? { ...i, painSite: site || null } : i
      )
    );
  };

  const updateOtherSpecify = (text: string) => {
    setOtherSpecifyInput(text);
    onChange(
      items.map((i) =>
        isOtherOption(i.optionCode, i.symptomName) ? { ...i, othersSpecifyText: text || null } : i
      )
    );
  };

  const checklistBody = (
    <>
      {/* Search Filter */}
      <SearchBar
        size="sm"
        value={filterText}
        onChangeText={setFilterText}
        placeholder="Search symptoms (e.g. fever, cough, chest pain)..."
        disabled={disabled}
        accessibilityLabel="Search symptoms"
        clearAccessibilityLabel="Clear symptom search"
      />

      {/* Unified Symptom Chips */}
      <View style={styles.chipsRow}>
        {loading && options.length === 0 ? (
          <ThemedText variant="small" color={theme.colors.textMuted}>
            Loading symptoms...
          </ThemedText>
        ) : filteredOptions.length === 0 ? (
          <ThemedText variant="small" color={theme.colors.textMuted}>
            No matching symptoms found.
          </ThemedText>
        ) : (
          filteredOptions.map((opt) => {
            const isSelected = activeCodes.has(opt.code);
            return (
              <Chip
                key={opt.code}
                label={opt.label}
                selected={isSelected}
                disabled={disabled}
                tone="primary"
                size="sm"
                icon={isSelected ? 'check' : 'plus'}
                onPress={() => toggleItem(opt.code, opt.label)}
              />
            );
          })
        )}
      </View>

      {/* Conditional Pain Location Input */}
      {hasPain ? (
        <Input
          label="Pain location"
          value={painSiteInput}
          onChangeText={updatePainSite}
          placeholder="e.g. Upper abdomen, right shoulder, lower back"
          editable={!disabled}
        />
      ) : null}

      {/* Conditional Other Symptoms Input */}
      {hasOther ? (
        <Input
          label="Other symptoms"
          value={otherSpecifyInput}
          onChangeText={updateOtherSpecify}
          placeholder="Describe other symptoms"
          editable={!disabled}
        />
      ) : null}
    </>
  );

  if (!embedded) {
    return (
      <Card style={styles.standaloneCard}>
        <CardHeader
          title="Presenting Symptoms"
          icon="listChecks"
          subtitle="Select the symptoms reported during this visit. Each selection is added to the notes below."
          rightAction={
            <Badge
              variant={items.length > 0 ? 'primary' : 'neutral'}
              size="sm"
              label={`${items.length} selected`}
            />
          }
        />
        <CardContent style={styles.wrapper}>{checklistBody}</CardContent>
      </Card>
    );
  }

  return (
    <View style={styles.wrapper}>
      <View style={styles.headerRow}>
        <View style={styles.headerTextArea}>
          <ThemedText variant="small" color={theme.colors.textMuted}>
            Select the symptoms reported during this visit. Each selection is added to the notes below.
          </ThemedText>
        </View>
        {items.length > 0 ? (
          <Badge
            variant="primary"
            size="sm"
            label={`${items.length} selected`}
          />
        ) : null}
      </View>
      {checklistBody}
    </View>
  );
}

const styles = StyleSheet.create({
  standaloneCard: {
    width: '100%',
  },
  wrapper: {
    width: '100%',
    gap: theme.spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  headerTextArea: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs + 2,
  },
});
