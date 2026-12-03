import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, Pressable, Platform } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CollapsibleSection,
  EmptyState,
  ErrorState,
  Icon,
  Input,
  RotatingChevron,
  SearchBar,
  SkeletonList,
  ThemedText,
} from '../ui';
import { theme } from '../../constants/theme';
import { PERMISSIONS } from '../../constants/permissions';
import { usePermission } from '../../context/AuthContext';
import { notify } from '../../utils/feedback';
import {
  PhilHealthCatalogImportLog,
  PhilHealthCatalogImportResult,
  PhilHealthCatalogLibrary,
  PhilHealthLibraryName,
  philHealthCatalogService,
} from '../../services/philHealthCatalogService';

export const PHILHEALTH_LIBRARY_LABELS: Record<PhilHealthLibraryName, string> = {
  lib_abdomen: 'Abdomen Exam Findings',
  lib_chest: 'Chest & Lungs Exam Findings',
  lib_chestxray_findings: 'Chest X-Ray Findings',
  lib_chestxray_observation: 'Chest X-Ray Observations',
  lib_diagnostic: 'Diagnostic & Lab Tests',
  lib_digital_rectal: 'Digital Rectal Exam Findings',
  lib_genitourinary: 'Genitourinary Exam Findings',
  lib_heart: 'Heart & Cardiovascular Exam Findings',
  lib_heent: 'Head, Eyes, Ears, Nose & Throat (HEENT)',
  lib_icd: 'ICD-10 Diagnosis Codes',
  lib_immchild: 'Childhood Immunizations',
  lib_immelderly: 'Elderly Immunizations',
  lib_immpregw: 'Pregnant Women Immunizations',
  lib_immyoungw: 'Young Women Immunizations',
  lib_management: 'Clinical Management Plans',
  lib_mdiseases: 'Past Medical History & Conditions',
  lib_medicine: 'Approved Medicines Catalog',
  lib_medicine_form: 'Medicine Dosage Forms',
  lib_medicine_generic: 'Generic Medicine Names',
  lib_medicine_package: 'Medicine Packaging Types',
  lib_medicine_salt: 'Medicine Salt Compositions',
  lib_medicine_strength: 'Medicine Strengths',
  lib_medicine_unit: 'Medicine Measurement Units',
  lib_ncdq: 'Non-Communicable Disease Risk Screening',
  lib_neuro: 'Neurological Exam Findings',
  lib_signs_symptoms: 'Clinical Signs & Symptoms',
  lib_skin_extremities: 'Skin & Extremities Exam Findings',
  lib_zscore: 'Child Growth Reference (Z-Scores)',
};

export function formatPhilHealthLibraryName(libraryCode: string): string {
  const key = libraryCode.trim().toLowerCase() as PhilHealthLibraryName;
  if (key in PHILHEALTH_LIBRARY_LABELS) {
    return PHILHEALTH_LIBRARY_LABELS[key];
  }
  return libraryCode
    .replace(/^lib_/i, '')
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function isUploadedCatalogSource(source: string | number): boolean {
  const normalized = String(source).trim().toLowerCase();
  return normalized === 'upload' || normalized === '1';
}

interface PickedFile {
  name: string;
  body: Blob | { uri: string; name: string; type: string };
}

const formatDate = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString();
};

function summariseImportResult(result: PhilHealthCatalogImportResult): string {
  const name = formatPhilHealthLibraryName(result.library);
  return (
    `${name} (version ${result.kitVersion}): ${result.added} added, ${result.updated} updated, ` +
    `${result.unchanged} unchanged, ${result.deactivated} removed` +
    (result.duplicatesIgnored > 0 ? `, ${result.duplicatesIgnored} duplicates skipped` : '') +
    '.'
  );
}

/**
 * Settings -> PhilHealth Reference Catalog.
 * Lists the official PhilHealth clinical code libraries with plain clinical names,
 * live search, and optional spreadsheet/JSON update import.
 */
export default function PhilHealthCatalogSection() {
  const canImport = usePermission(PERMISSIONS.philHealthCatalogImport);
  const [libraries, setLibraries] = useState<PhilHealthCatalogLibrary[] | null>(null);
  const [log, setLog] = useState<PhilHealthCatalogImportLog[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [importExpanded, setImportExpanded] = useState(false);

  const [file, setFile] = useState<PickedFile | null>(null);
  const [kitVersion, setKitVersion] = useState('');
  const [kitVersionTouched, setKitVersionTouched] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'import' | null>(null);
  const [result, setResult] = useState<{ text: string; preview: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    const [libs, libsErr] = await philHealthCatalogService.getLibraries();
    if (libsErr) {
      setLoadError(libsErr.message || 'Could not load the PhilHealth reference catalog.');
      setRefreshing(false);
      return;
    }
    setLoadError(null);
    setLibraries(libs ?? []);
    const [entries] = await philHealthCatalogService.getImportStatus(10);
    setLog(entries ?? []);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    if (canImport) void refresh();
  }, [canImport, refresh]);

  const filteredLibraries = useMemo(() => {
    if (!libraries) return [];
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...libraries].sort((a, b) =>
      formatPhilHealthLibraryName(a.library).localeCompare(formatPhilHealthLibraryName(b.library))
    );
    if (!q) return sorted;
    return sorted.filter((lib) => {
      const displayName = formatPhilHealthLibraryName(lib.library).toLowerCase();
      return displayName.includes(q) || lib.library.toLowerCase().includes(q);
    });
  }, [libraries, searchQuery]);

  if (!canImport) return null;

  const isSpreadsheet = Boolean(file && /\.xlsx$/i.test(file.name));
  const kitVersionError =
    isSpreadsheet && kitVersionTouched && !kitVersion.trim()
      ? 'Enter the PhilHealth release version for this spreadsheet (for example 2025.01).'
      : undefined;
  const canSubmitImport = Boolean(file && (!isSpreadsheet || kitVersion.trim().length > 0));

  const pick = async () => {
    const picked = await DocumentPicker.getDocumentAsync({
      type: [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/json',
        '*/*',
      ],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    setResult(null);
    setError(null);
    setKitVersionTouched(false);
    setFile({
      name: asset.name,
      body: asset.file ?? {
        uri: asset.uri,
        name: asset.name,
        type: asset.mimeType ?? 'application/octet-stream',
      },
    });
  };

  const run = async (dryRun: boolean) => {
    if (!file) return;
    if (isSpreadsheet && !kitVersion.trim()) {
      setKitVersionTouched(true);
      return;
    }
    setBusy(dryRun ? 'preview' : 'import');
    setError(null);
    const [res, err] = await philHealthCatalogService.importLibrary({
      file: file.body,
      fileName: file.name,
      kitVersion: kitVersion.trim() || undefined,
      dryRun,
    });
    setBusy(null);
    if (err || !res) {
      setError(err?.message || 'The catalog update could not be imported.');
      return;
    }
    setResult({ text: summariseImportResult(res), preview: dryRun });
    if (!dryRun) {
      notify.success('PhilHealth reference catalog updated.');
      setFile(null);
      setKitVersion('');
      setKitVersionTouched(false);
      await refresh();
    }
  };

  return (
    <Card testID="philhealth-catalog-section">
      <CardHeader
        icon="bookOpen"
        title="PhilHealth Reference Catalog"
        subtitle="Official clinical lists used for diagnoses, medicines, symptoms, and exam findings."
        rightAction={
          <View style={styles.headerActions}>
            {libraries ? (
              <Badge label={`${libraries.length} lists`} variant="neutral" size="sm" />
            ) : null}
            <Button
              title="Refresh"
              variant="ghost"
              size="sm"
              icon="refresh"
              loading={refreshing}
              disabled={refreshing}
              onPress={() => void refresh()}
            />
          </View>
        }
      />
      <CardContent>
        <View style={styles.stack}>
          {loadError ? (
            <ErrorState
              compact
              title="Could not load reference catalog"
              message={loadError}
              onRetry={() => void refresh()}
            />
          ) : libraries === null ? (
            <SkeletonList rows={4} />
          ) : (
            <>
              <SearchBar
                size="sm"
                value={searchQuery}
                onChangeText={setSearchQuery}
                onClear={() => setSearchQuery('')}
                placeholder="Search clinical lists (e.g. Medicines, ICD-10, Chest X-Ray)"
              />

              {filteredLibraries.length === 0 ? (
                <EmptyState
                  icon="search"
                  title="No matching catalog lists"
                  description="Try a different keyword or clear the search filter."
                  actionTitle="Clear Search"
                  onAction={() => setSearchQuery('')}
                />
              ) : (
                <View style={styles.libraryList}>
                  {filteredLibraries.map((lib) => {
                    const isCustomUpload = isUploadedCatalogSource(lib.source);
                    return (
                      <View key={lib.library} style={styles.libraryRow}>
                        <View style={styles.libraryName}>
                          <ThemedText variant="bodyBold" truncate>
                            {formatPhilHealthLibraryName(lib.library)}
                          </ThemedText>
                          <ThemedText variant="caption" color={theme.colors.textMuted}>
                            {isCustomUpload ? 'Custom upload' : 'Standard catalog'} · Updated{' '}
                            {formatDate(lib.loadedAt)}
                          </ThemedText>
                        </View>
                        <Badge
                          label={`${lib.activeCount.toLocaleString()} items`}
                          variant="success"
                          size="sm"
                        />
                      </View>
                    );
                  })}
                </View>
              )}
            </>
          )}

          <View style={styles.divider} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Import an updated PhilHealth catalog file"
            accessibilityState={{ expanded: importExpanded }}
            onPress={() => setImportExpanded((prev) => !prev)}
            style={styles.importToggleRow}
          >
            <View style={styles.importToggleText}>
              <ThemedText variant="bodyBold">Import Catalog Update</ThemedText>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Upload a newer official PhilHealth Excel (.xlsx) or JSON file when a release is published.
              </ThemedText>
            </View>
            <RotatingChevron rotated={importExpanded} color={theme.colors.textSecondary} />
          </Pressable>

          <CollapsibleSection expanded={importExpanded}>
            <View style={styles.importPanel}>
              <View style={styles.row}>
                <Button
                  title={file ? 'Choose Different File' : 'Choose File'}
                  variant="secondary"
                  size="sm"
                  icon="upload"
                  onPress={pick}
                />
                {file ? (
                  <ThemedText variant="small" color={theme.colors.textSecondary} truncate>
                    {file.name}
                  </ThemedText>
                ) : null}
              </View>
              <Input
                label="Catalog release version"
                required={isSpreadsheet}
                value={kitVersion}
                onChangeText={(val) => {
                  setKitVersion(val);
                  if (error) setError(null);
                }}
                onBlur={() => setKitVersionTouched(true)}
                error={kitVersionError}
                placeholder="Required for Excel spreadsheets (e.g. 2025.01)"
              />
              {error ? (
                <View style={styles.feedbackBannerError}>
                  <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergencyText} />
                  <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
                    {error}
                  </ThemedText>
                </View>
              ) : null}
              {result ? (
                <ThemedText
                  variant="small"
                  color={result.preview ? theme.colors.infoText : theme.colors.successText}
                >
                  {result.preview ? 'Preview only — nothing was changed. ' : ''}
                  {result.text}
                </ThemedText>
              ) : null}
              <View style={styles.row}>
                <Button
                  title="Preview Changes"
                  variant="secondary"
                  size="sm"
                  disabled={!canSubmitImport || busy !== null}
                  loading={busy === 'preview'}
                  onPress={() => void run(true)}
                />
                <Button
                  title="Import Catalog"
                  variant="primary"
                  size="sm"
                  disabled={!canSubmitImport || busy !== null}
                  loading={busy === 'import'}
                  onPress={() => void run(false)}
                />
              </View>

              {log.length > 0 ? (
                <View style={styles.logSection}>
                  <ThemedText variant="captionBold" color={theme.colors.textSecondary}>
                    Recent Updates
                  </ThemedText>
                  {log.map((entry, index) => (
                    <ThemedText
                      key={`${entry.at}-${entry.library}-${index}`}
                      variant="caption"
                      color={theme.colors.textMuted}
                    >
                      {formatDate(entry.at)} · {formatPhilHealthLibraryName(entry.library)} (v
                      {entry.kitVersion}) · +{entry.added} added, {entry.updated} updated
                    </ThemedText>
                  ))}
                </View>
              ) : null}
            </View>
          </CollapsibleSection>
        </View>
      </CardContent>
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: theme.spacing.md,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  libraryList: {
    gap: theme.spacing.sm,
  },
  libraryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  libraryName: {
    flex: 1,
    minWidth: 180,
    gap: theme.spacing.xs,
  },
  divider: {
    height: theme.sizes.borderWidth,
    backgroundColor: theme.colors.border,
  },
  importToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    minHeight: theme.sizes.touchTarget,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  importToggleText: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  importPanel: {
    gap: theme.spacing.md,
    paddingTop: theme.spacing.xs,
  },
  feedbackBannerError: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.sm,
    borderRadius: theme.radii.sm,
    backgroundColor: theme.colors.emergencySubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  flex1: {
    flex: 1,
  },
  logSection: {
    gap: theme.spacing.xs,
    paddingTop: theme.spacing.sm,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
});
