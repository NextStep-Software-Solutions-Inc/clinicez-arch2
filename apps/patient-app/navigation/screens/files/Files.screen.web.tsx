import React, { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth as useClerkAuth } from '@clerk/expo';
import ThemedText from '@ui/ThemedText';
import Button from '@ui/Button';
import IconButton from '@ui/IconButton';
import Card from '@ui/Card';
import EmptyState from '@ui/EmptyState';
import { AppIcon, type IconName } from '@ui/Icon';
import { Divider } from '@ui/Primitives';
import { ActiveSearchBanner, SearchModal } from '@ui/SearchModal';
import Screen from '../../../components/layout/Screen';
import { usePatientId } from 'hooks/usePatientId';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../../hooks/useScreenLayout';
import { useRegisterHeaderSearch } from '../../../contexts/HeaderSearchContext';
import {
  FileBrowserFile,
  deleteItem,
  syncPendingFiles,
  preparePreviewFile,
  revokePreviewUri,
  renameFile,
  listFolderContents,
} from '../../../services/files';
import {
  formatRecordFileName,
  formatRecordSubtitle,
} from '../../../services/files/recordPresentation';
import { resetAndRetryFailedUploads } from '../../../services/sync/uploadQueueService';
import type { FilesScreenProps } from './navigationTypes';
import { useFilesBrowser } from '../../../hooks/useFilesBrowser';
import { FileRow } from '../../../components/files/FileRow.web';
import { SyncStatusDot } from '../../../components/files/SyncStatusDot';
import { CategoryPillBar } from '../../../components/records/CategoryPillBar';
import { RecordsSyncBanner } from '../../../components/records/RecordsSyncBanner';
import { RecordSkeletonList } from '../../../components/records/RecordSkeletonList';
import { ClinicalUrgencyBadge } from '../../../components/records/ClinicalUrgencyBadge';
import {
  CATEGORY_FILTERS,
  filterAndSearchRecords,
  matchesCategoryFilter,
  type CategoryFilterId,
} from '../../../services/records/categories';
import RenameModal from '../../../components/ui/RenameModal';
import { dialog } from '@utils/dialog';
import { useAppTheme } from '../../../contexts/ThemeContext';
import type { ColorToken } from '../../../constants/theme';
import { TourTarget, useOptionalTour } from '@clinicez/guided-tour';
import { isPatientTourSampleId, SAMPLE_FILES_LIST } from '../../../components/tour';

type SortOption = 'name-asc' | 'name-desc' | 'date-desc' | 'size-desc';

const TYPE_META: Record<string, { colorToken: ColorToken; icon: IconName }> = {
  'file-type-xray': { colorToken: 'info', icon: 'activity' },
  'file-type-lab-result': { colorToken: 'success', icon: 'lab' },
  'file-type-medical-certificate': { colorToken: 'warning', icon: 'document' },
  'file-type-prescription': { colorToken: 'emergency', icon: 'pill' },
  'file-type-id': { colorToken: 'purple', icon: 'badge' },
};
const DEFAULT_TYPE: { colorToken: ColorToken; icon: IconName } = { colorToken: 'textSecondary', icon: 'document' };

function typeMeta(id: string) {
  return TYPE_META[id] ?? DEFAULT_TYPE;
}

function getFileMeta(file: FileBrowserFile) {
  if (file.previewKind === 'image') return { colorToken: 'purple' as ColorToken, icon: 'image' as IconName, label: 'Image' };
  if (file.previewKind === 'pdf') return { colorToken: 'emergency' as ColorToken, icon: 'pdf' as IconName, label: 'PDF' };
  const base = typeMeta(file.documentTypeId ?? '');
  return { ...base, label: file.typeLabel || 'Document' };
}

export default function FilesScreenWeb({ route }: FilesScreenProps<'FilesBrowserScreen'>) {
  const { colors, spacing, radii, sizes, shadows } = useAppTheme();
  const navigation = useNavigation<any>();
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const layout = useScreenLayout();
  const { isDesktop, isCompact } = layout;

  const [query, setQuery] = useState('');
  const [isSearchModalOpen, setIsSearchModalOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<CategoryFilterId>('all');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<SortOption>('date-desc');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{
    id: string;
    initialName: string;
  } | null>(null);

  const openSearchDialog = useCallback(() => {
    setIsSearchModalOpen(true);
  }, []);

  useRegisterHeaderSearch(
    'FilesScreen',
    openSearchDialog,
    query.trim().length > 0
  );

  // Browser state
  const { contents, isLoading, error, refresh, mutate } = useFilesBrowser(
    patientId,
    null,
    ''
  );
  const tour = useOptionalTour();
  const isTourSample = Boolean(tour?.isActive && tour?.isSampleModeActive);
  const effectiveFiles = useMemo(
    () => (isTourSample && (!contents?.files || contents.files.length === 0) ? SAMPLE_FILES_LIST : (contents?.files ?? [])),
    [isTourSample, contents?.files],
  );

  const handleRenameSave = async (newName: string) => {
    if (!renameTarget) return;
    try {
      await renameFile(patientId, renameTarget.id, newName);
      setRenameTarget(null);
      const newContents = await listFolderContents(patientId, null, query, getToken);
      await mutate(newContents, { revalidate: false });
      syncPendingFiles(patientId, getToken).then(() => mutate()).catch(console.error);
    } catch (e) {
      dialog.alert('Rename Error', e instanceof Error ? e.message : 'Unable to rename item.');
    }
  };

  const handleDelete = async (id: string) => {
    const confirmed = await dialog.confirm({
      title: 'Delete record?',
      message: 'Are you sure you want to permanently delete this health record?',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;

    try {
      await deleteItem(patientId, id, getToken);
      const newContents = await listFolderContents(patientId, null, query, getToken);
      await mutate(newContents, { revalidate: false });
      syncPendingFiles(patientId, getToken).then(() => mutate()).catch(console.error);
    } catch (error) {
      dialog.alert('Delete Failed', error instanceof Error ? error.message : 'Unable to delete item.');
    }
  };

  const handleSync = useCallback(async () => {
    setIsSyncing(true);
    try {
      const result = await syncPendingFiles(patientId, getToken);
      if (result.skipped) {
        dialog.alert('Backup Waiting', result.reason ?? 'Records will sync when internet is connected.');
      } else if (result.failed > 0) {
        dialog.alert('Backup Needs Attention', `${result.synced} backed up, ${result.failed} failed.`);
      }
      refresh();
    } catch (error) {
      dialog.alert('Backup Failed', error instanceof Error ? error.message : 'Unable to back up.');
    } finally {
      setIsSyncing(false);
    }
  }, [getToken, patientId, refresh]);

  const handleRetryFailed = useCallback(async () => {
    setIsSyncing(true);
    try {
      await resetAndRetryFailedUploads(patientId, getToken);
      await refresh();
    } catch (err) {
      dialog.alert('Retry Failed', err instanceof Error ? err.message : 'Unable to retry uploads.');
    } finally {
      setIsSyncing(false);
    }
  }, [patientId, getToken, refresh]);

  const handleDownloadFile = useCallback(
    async (fileId: string) => {
      try {
        const preview = await preparePreviewFile(patientId, fileId, getToken);
        if (typeof document !== 'undefined') {
          const link = document.createElement('a');
          link.href = preview.uri;
          link.download = preview.name;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } else {
          window.open(preview.uri, '_blank');
        }
        setTimeout(() => {
          revokePreviewUri(fileId, preview.uri);
        }, 10_000);
      } catch (error) {
        dialog.alert('Download Error', error instanceof Error ? error.message : 'Unable to download file.');
      }
    },
    [patientId, getToken]
  );

  const handleShareFile = useCallback(
    async (fileId: string) => {
      if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
        await handleDownloadFile(fileId);
        return;
      }
      try {
        const preview = await preparePreviewFile(patientId, fileId, getToken);
        try {
          await navigator.share({
            title: preview.name,
            url: preview.uri,
          });
        } catch (err: any) {
          if (err?.name !== 'AbortError') {
            await handleDownloadFile(fileId);
          }
        } finally {
          setTimeout(() => {
            revokePreviewUri(fileId, preview.uri);
          }, 10_000);
        }
      } catch (error) {
        dialog.alert('Share Error', error instanceof Error ? error.message : 'Unable to share file.');
      }
    },
    [patientId, getToken, handleDownloadFile]
  );

  const openUpload = useCallback(() => {
    navigation.navigate('FilesUploadScreen');
  }, [navigation]);

  // Derive counts per category pill
  const categoryCounts = useMemo(() => {
    const allFiles = effectiveFiles;
    const counts: Partial<Record<CategoryFilterId, number>> = {
      all: allFiles.length,
    };
    for (const file of allFiles) {
      for (const filter of CATEGORY_FILTERS) {
        if (filter.id !== 'all' && matchesCategoryFilter(file, filter.id)) {
          counts[filter.id] = (counts[filter.id] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [effectiveFiles]);

  // Client-side multi-field filter and search
  const filteredAndSortedRecords = useMemo(() => {
    const filtered = filterAndSearchRecords(effectiveFiles, activeCategory, query);
    filtered.sort((a, b) => {
      if (sortBy === 'name-desc') {
        const nameA = formatRecordFileName(a);
        const nameB = formatRecordFileName(b);
        return nameB.localeCompare(nameA);
      }
      if (sortBy === 'date-desc') {
        const dateA = new Date(a.createdAt || a.documentDate || 0).getTime();
        const dateB = new Date(b.createdAt || b.documentDate || 0).getTime();
        return dateB - dateA;
      }
      if (sortBy === 'size-desc') {
        return (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0);
      }
      const nameA = formatRecordFileName(a);
      const nameB = formatRecordFileName(b);
      return nameA.localeCompare(nameB);
    });
    return filtered;
  }, [effectiveFiles, activeCategory, query, sortBy]);

  // Count failed uploads
  const failedCount = useMemo(() => {
    return effectiveFiles.filter((f) => f.syncStatus === 'failed').length;
  }, [effectiveFiles]);

  // Drop events on root area
  const dropHandlers = {
    onDragOver: (e: any) => {
      e.preventDefault();
      setIsDraggingOver(true);
    },
    onDragLeave: () => {
      setIsDraggingOver(false);
    },
    onDrop: (e: any) => {
      e.preventDefault();
      setIsDraggingOver(false);
      openUpload();
    },
  };

  return (
    <View style={[styles.flex, { backgroundColor: colors.background }]}>
      <Screen width="full" scroll={true} padded={false}>
        <View
          {...(dropHandlers as any)}
          style={[
            styles.container,
            {
              paddingHorizontal: layout.horizontalPadding,
              paddingTop: layout.pageTopPadding,
              paddingBottom: layout.pageBottomPadding,
              backgroundColor: isDraggingOver ? colors.surfaceHighlight : colors.background,
            },
          ]}
        >
          <View style={[styles.layoutWrapper, isDesktop && styles.layoutRow, { gap: spacing.xl }]}>
            {/* Main Browser Column */}
            <View style={[styles.mainColumn, { gap: isCompact ? spacing.md : spacing.lg }]}>
              {/* Page Header + Primary Actions (Desktop / Tablet only; compact uses top WebPageHeader) */}
              {!isCompact && (
                <View style={[styles.headerRow, { gap: spacing.md }]}>
                  <View style={styles.headerTextWrap}>
                    <ThemedText variant="display">
                      Health Records & Documents
                    </ThemedText>
                    <ThemedText variant="body" color="textSecondary">
                      Access lab results, prescriptions, medical certificates, and uploaded clinical documents.
                    </ThemedText>
                  </View>

                  <View style={[styles.headerActions, { gap: spacing.sm }]}>
                    <Button
                      label="Search"
                      variant={query.trim() ? 'secondary' : 'outline'}
                      size="md"
                      icon="search"
                      onPress={openSearchDialog}
                    />
                    <Button
                      label="Sync Now"
                      variant="outline"
                      size="md"
                      icon="sync"
                      loading={isSyncing}
                      onPress={handleSync}
                    />
                    <Button
                      label="Add Record"
                      variant="primary"
                      size="md"
                      icon="plus"
                      onPress={openUpload}
                    />
                  </View>
                </View>
              )}

              {/* Category Filter Chips + Desktop View Controls (symmetrical top === bottom spacing) */}
              <TourTarget id="patient.records.list">
                {isCompact ? (
                  <CategoryPillBar
                    selectedCategory={activeCategory}
                    onSelectCategory={setActiveCategory}
                    counts={categoryCounts}
                  />
                ) : (
                  <View style={[styles.chipsAndControlsRow, { gap: spacing.sm }]}>
                    <View style={styles.chipsFlex}>
                      <CategoryPillBar
                        selectedCategory={activeCategory}
                        onSelectCategory={setActiveCategory}
                        counts={categoryCounts}
                      />
                    </View>

                    <View style={[styles.viewControlsRow, { gap: spacing.sm }]}>
                      <View
                        style={[
                          styles.toggleGroup,
                          {
                            borderColor: colors.border,
                            borderWidth: sizes.borderWidth,
                            borderRadius: radii.md,
                            backgroundColor: colors.surfaceSubtle,
                          },
                        ]}
                      >
                        <IconButton
                          icon="menu"
                        accessibilityLabel="List view"
                        color={viewMode === 'list' ? 'primary' : 'textMuted'}
                        tone={viewMode === 'list' ? 'filled' : 'plain'}
                        onPress={() => setViewMode('list')}
                      />
                      <IconButton
                        icon="grid"
                        accessibilityLabel="Grid view"
                        color={viewMode === 'grid' ? 'primary' : 'textMuted'}
                        tone={viewMode === 'grid' ? 'filled' : 'plain'}
                        onPress={() => setViewMode('grid')}
                      />
                    </View>

                    <Pressable
                      onPress={() => {
                        setSortBy((curr) => {
                          if (curr === 'date-desc') return 'name-asc';
                          if (curr === 'name-asc') return 'name-desc';
                          if (curr === 'name-desc') return 'size-desc';
                          return 'date-desc';
                        });
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Sort: ${sortBy}`}
                      style={({ pressed }) => [
                        styles.sortBtn,
                        {
                          borderColor: colors.border,
                          borderWidth: sizes.borderWidth,
                          borderRadius: radii.md,
                          paddingHorizontal: spacing.md,
                          minHeight: sizes.controlMd,
                          backgroundColor: colors.card,
                          gap: spacing.xs,
                          opacity: pressed ? 0.8 : 1,
                        },
                      ]}
                    >
                      <AppIcon name="sort" size={sizes.iconSm} color="textSecondary" />
                      <ThemedText variant="smallBold" color="textSecondary">
                        {sortBy === 'date-desc'
                          ? 'Newest Date'
                          : sortBy === 'name-asc'
                            ? 'Name (A-Z)'
                            : sortBy === 'name-desc'
                              ? 'Name (Z-A)'
                              : 'File Size'}
                      </ThemedText>
                    </Pressable>
                  </View>
                </View>
              )}
              </TourTarget>

              {/* Active Search Pill (shown only when a keyword filter is active) */}
              <ActiveSearchBanner
                query={query}
                onEdit={openSearchDialog}
                onClear={() => setQuery('')}
              />

              {/* Sync and Offline Banner */}
              <RecordsSyncBanner
                patientId={patientId}
                pendingCount={contents?.pendingSyncCount ?? 0}
                failedCount={failedCount}
                isSyncing={isSyncing}
                onSync={handleSync}
                onRetryFailed={handleRetryFailed}
              />

              {/* Browser Content */}
              {isLoading && !contents ? (
                <RecordSkeletonList count={4} />
              ) : error && !contents ? (
                <Card padding="lg">
                  <View style={[styles.centerLoading, { gap: spacing.md }]}>
                    <AppIcon name="alert" size={sizes.avatarMd} color="emergency" />
                    <ThemedText variant="h3">Unable to load records</ThemedText>
                    <ThemedText variant="body" color="textMuted" style={{ textAlign: 'center' }}>
                      {error.message || 'An unexpected error occurred while accessing local records.'}
                    </ThemedText>
                    <Button label="Try Again" variant="outline" onPress={refresh} />
                  </View>
                </Card>
              ) : filteredAndSortedRecords.length === 0 ? (
                <EmptyState
                  icon="files"
                  title={query.trim() || activeCategory !== 'all' ? 'No matching records' : 'No health records yet'}
                  message={
                    query.trim() || activeCategory !== 'all'
                      ? 'Try searching with a different keyword or select another category.'
                      : 'Add diagnostic lab results, prescriptions, and certificates to access them offline anytime.'
                  }
                  actionLabel={query.trim() || activeCategory !== 'all' ? 'Reset Filters' : 'Add Record'}
                  onActionPress={
                    query.trim() || activeCategory !== 'all'
                      ? () => {
                          setQuery('');
                          setActiveCategory('all');
                        }
                      : openUpload
                  }
                />
              ) : (
                <View style={{ gap: spacing.lg }}>
                  <View style={{ gap: spacing.sm }}>
                    <ThemedText variant="captionBold" color="textMuted" style={{ textTransform: 'uppercase' }}>
                      Records ({filteredAndSortedRecords.length})
                    </ThemedText>
                    {viewMode === 'list' || isCompact ? (
                      <View style={{ gap: spacing.xs }}>
                        {filteredAndSortedRecords.map((file) => (
                          <FileRow
                            key={file.id}
                            item={file}
                            onPress={() => {
                              if (isPatientTourSampleId(file.id)) return;
                              navigation.navigate('FileViewerScreen', { fileId: file.id });
                            }}
                            onShare={() => {
                              if (isPatientTourSampleId(file.id)) return;
                              handleShareFile(file.id);
                            }}
                            onDownload={() => {
                              if (isPatientTourSampleId(file.id)) return;
                              handleDownloadFile(file.id);
                            }}
                            onRename={() => {
                              if (isPatientTourSampleId(file.id)) return;
                              setRenameTarget({
                                id: file.id,
                                initialName: formatRecordFileName(file),
                              });
                            }}
                            onErrorPress={() =>
                              dialog.alert(
                                'Upload Failed',
                                file.syncError || file.lastSyncError || 'This record failed to upload to the cloud.'
                              )
                            }
                            onDelete={() => {
                              if (isPatientTourSampleId(file.id)) return;
                              handleDelete(file.id);
                            }}
                          />
                        ))}
                      </View>
                    ) : (
                      <View style={[styles.gridRow, { gap: spacing.md }]}>
                        {filteredAndSortedRecords.map((file) => {
                          const meta = getFileMeta(file);
                          const displayFileName = formatRecordFileName(file);
                          const subtitleStr = formatRecordSubtitle(file);

                          return (
                            <Pressable
                              key={file.id}
                              onPress={() => {
                                if (isPatientTourSampleId(file.id)) return;
                                navigation.navigate('FileViewerScreen', { fileId: file.id });
                              }}
                              style={({ pressed }) => [
                                styles.fileGridCard,
                                {
                                  backgroundColor: colors.card,
                                  borderColor: colors.border,
                                  borderWidth: sizes.borderWidth,
                                  borderRadius: radii.lg,
                                  padding: spacing.md,
                                  gap: spacing.sm,
                                  opacity: pressed ? 0.9 : 1,
                                },
                                shadows.sm,
                              ]}
                            >
                              <View style={styles.gridCardTop}>
                                <View
                                  style={[
                                    styles.cardIconBox,
                                    {
                                      width: sizes.controlLg,
                                      height: sizes.controlLg,
                                      borderRadius: radii.md,
                                      backgroundColor: colors.surfaceSubtle,
                                    },
                                  ]}
                                >
                                  <AppIcon name={meta.icon} color={meta.colorToken} size={sizes.iconLg} />
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                                  <SyncStatusDot status={file.syncStatus} />
                                  <IconButton
                                    icon="download"
                                    accessibilityLabel="Download"
                                    color="primary"
                                    size={sizes.iconSm}
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      if (isPatientTourSampleId(file.id)) return;
                                      handleDownloadFile(file.id);
                                    }}
                                  />
                                  <IconButton
                                    icon="trash"
                                    accessibilityLabel="Delete"
                                    color="emergency"
                                    size={sizes.iconSm}
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      if (isPatientTourSampleId(file.id)) return;
                                      handleDelete(file.id);
                                    }}
                                  />
                                </View>
                              </View>

                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                                <ThemedText variant="bodyBold" numberOfLines={2} style={{ flex: 1 }}>
                                  {displayFileName}
                                </ThemedText>
                                <ClinicalUrgencyBadge
                                  urgency={(file as any).urgency}
                                  isCritical={(file as any).isCritical}
                                />
                              </View>

                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                                <ThemedText variant="caption" color="textMuted" numberOfLines={1} style={{ flexShrink: 1 }}>
                                  {subtitleStr}
                                </ThemedText>
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                </View>
              )}
            </View>

            {/* Right Rail: Health Records Hub (>= 1024 Desktop) */}
            {isDesktop && (
              <View style={[styles.sideRail, { width: 320, gap: spacing.lg }]}>
                <Card padding="lg" elevation="sm">
                  <View style={{ gap: spacing.md }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                      <AppIcon name="shield" size={sizes.iconMd} color="primary" />
                      <ThemedText variant="h3">Health Records</ThemedText>
                    </View>
                    <ThemedText variant="small" color="textMuted">
                      Your clinical documents, lab results, and patient records are cached offline for instant access anywhere.
                    </ThemedText>
                    <Divider />
                    <View style={{ gap: spacing.sm }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                        <AppIcon name="checkCircle" size={sizes.iconSm} color="success" />
                        <ThemedText variant="small">Offline availability</ThemedText>
                      </View>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                        <AppIcon name="lock" size={sizes.iconSm} color="primary" />
                        <ThemedText variant="small">Server-side PMK encryption</ThemedText>
                      </View>
                    </View>
                  </View>
                </Card>
              </View>
            )}
          </View>

          {/* Drop zone visual hint when dragging */}
          {isDraggingOver && (
            <View
              style={[
                styles.dragOverlay,
                {
                  backgroundColor: colors.overlay,
                  borderRadius: radii.xl,
                },
              ]}
            >
              <AppIcon name="upload" size={sizes.avatarLg} color={colors.onPrimary} />
              <ThemedText variant="h2" color={colors.onPrimary} style={{ marginTop: spacing.md }}>
                Drop files to upload
              </ThemedText>
            </View>
          )}
        </View>

        <RenameModal
          visible={renameTarget !== null}
          onClose={() => setRenameTarget(null)}
          initialName={renameTarget?.initialName ?? ''}
          onSave={handleRenameSave}
          title="Rename Record"
        />

        <SearchModal
          visible={isSearchModalOpen}
          title="Search Health Records"
          placeholder="Search records, facility, notes..."
          value={query}
          onApply={setQuery}
          onClose={() => setIsSearchModalOpen(false)}
        />
      </Screen>

      {/* Compact Floating Action Button (matches native FilesScreen) */}
      {isCompact && (
        <Pressable
          onPress={openUpload}
          accessibilityRole="button"
          accessibilityLabel="Add health record"
          style={({ pressed }) => [
            styles.fab,
            {
              width: sizes.avatarMd + 16,
              height: sizes.avatarMd + 16,
              borderRadius: radii.full,
              backgroundColor: colors.primary,
              right: spacing.lg,
              bottom: spacing.lg,
              opacity: pressed ? 0.9 : 1,
            },
            shadows.lg,
          ]}
        >
          <AppIcon name="plus" color={colors.onPrimary} size={sizes.iconLg} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
    minHeight: '100%',
  },
  layoutWrapper: {
    width: '100%',
    maxWidth: SCREEN_MAX_WIDTH.content,
    marginHorizontal: 'auto',
  },
  layoutRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  mainColumn: {
    flex: 1,
    minWidth: 0,
  },
  sideRail: {},
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
  },
  headerTextWrap: {
    flex: 1,
    minWidth: 240,
    gap: 4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  chipsAndControlsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  chipsFlex: {
    flex: 1,
    minWidth: 0,
  },
  viewControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  toggleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sortBtn: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  centerLoading: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  gridRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  fileGridCard: {
    flexBasis: '31%',
    flexGrow: 1,
    minWidth: 200,
  },
  gridCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardIconBox: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fab: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 50,
  },
  dragOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
  },
});
