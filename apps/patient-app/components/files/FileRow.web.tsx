import React, { useEffect, useState } from 'react';
import { ColorValue, DeviceEventEmitter, Pressable, StyleSheet, View } from 'react-native';
import { AppIcon, type IconName } from '@ui/Icon';
import IconButton from '@ui/IconButton';
import ThemedText from '@ui/ThemedText';
import { CircularProgress } from '../ui/CircularProgress';
import { FileBrowserFile } from '../../services/files';
import {
  formatRecordFileName,
  formatRecordSubtitle,
} from '../../services/files/recordPresentation';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import type { ColorToken } from '../../constants/theme';
import { ClinicalUrgencyBadge } from '../records/ClinicalUrgencyBadge';
import { SyncStatusDot } from './SyncStatusDot';
import { WebSwipeableRow } from './WebSwipeableRow.web';

type BrowserItem = FileBrowserFile;

const TYPE_META: Record<string, { colorToken: ColorToken; icon: IconName }> = {
  'file-type-xray': { colorToken: 'info', icon: 'activity' },
  'file-type-lab-result': { colorToken: 'success', icon: 'lab' },
  'file-type-medical-certificate': { colorToken: 'warning', icon: 'document' },
  'file-type-prescription': { colorToken: 'emergency', icon: 'pill' },
  'file-type-id': { colorToken: 'purple', icon: 'badge' },
};
const DEFAULT_META: { colorToken: ColorToken; icon: IconName } = {
  colorToken: 'textSecondary',
  icon: 'document',
};

function fileMeta(item: FileBrowserFile) {
  if (item.previewKind === 'image') return { colorToken: 'purple' as ColorToken, icon: 'image' as IconName };
  if (item.previewKind === 'pdf') return { colorToken: 'emergency' as ColorToken, icon: 'pdf' as IconName };
  return TYPE_META[item.documentTypeId ?? ''] ?? DEFAULT_META;
}

export function Icon({
  android,
  ios,
  name,
  color,
  size = 20,
}: {
  android?: string;
  ios?: string;
  name?: IconName;
  color?: ColorToken | ColorValue;
  size?: number;
}) {
  return <AppIcon android={android} ios={ios} name={name} size={size} color={color} />;
}

export function FileRow({
  item,
  showDivider = false,
  onPress,
  onDelete,
  onShare,
  onDownload,
  onRename,
  onErrorPress,
}: {
  item: BrowserItem;
  showDivider?: boolean;
  onPress: () => void;
  onMove?: () => void;
  onDelete: () => void;
  onShare?: () => void;
  onDownload?: () => void;
  onRename?: () => void;
  onErrorPress?: () => void;
}) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const [isHovered, setIsHovered] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  useEffect(() => {
    if (item.syncStatus !== 'syncing') return;

    const sub = DeviceEventEmitter.addListener('file-sync-progress', (e) => {
      if (e.fileId === item.id) {
        setUploadProgress(e.progress);
      }
    });
    return () => sub.remove();
  }, [item.id, item.syncStatus]);

  const meta = fileMeta(item);
  const displayFileName = formatRecordFileName(item);
  const recordSubtitle = formatRecordSubtitle(item);

  const hasExportAction = Boolean(onShare || onDownload);
  const preferShareLabel = Boolean(
    onShare && typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  );
  const actionCount = (hasExportAction ? 1 : 0) + (onRename ? 1 : 0) + 1;
  const actionWidth = actionCount * sizes.avatarLg;

  const handleExportClick = () => {
    if (preferShareLabel && onShare) {
      onShare();
    } else if (onDownload) {
      onDownload();
    } else if (onShare) {
      onShare();
    }
  };

  return (
    <WebSwipeableRow
      rowId={item.id}
      enabled={isCompact}
      borderRadius={0}
      actionWidth={actionWidth}
      renderRightActions={(close) => (
        <View style={styles.swipeWrap}>
          {hasExportAction ? (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                close();
                handleExportClick();
              }}
              accessibilityRole="button"
              accessibilityLabel={preferShareLabel ? 'Share' : 'Download'}
              style={[styles.swipeBtn, { backgroundColor: colors.infoBg, width: sizes.avatarLg }]}
            >
              <AppIcon
                name={preferShareLabel ? 'share' : 'download'}
                color="infoText"
                size={sizes.iconMd}
              />
              <ThemedText variant="captionMedium" color="infoText">
                {preferShareLabel ? 'Share' : 'Download'}
              </ThemedText>
            </Pressable>
          ) : null}
          {onRename ? (
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                close();
                onRename();
              }}
              accessibilityRole="button"
              accessibilityLabel="Rename"
              style={[styles.swipeBtn, { backgroundColor: colors.surfaceSubtle, width: sizes.avatarLg }]}
            >
              <AppIcon name="edit" color="textSecondary" size={sizes.iconMd} />
              <ThemedText variant="captionMedium" color="textSecondary">
                Rename
              </ThemedText>
            </Pressable>
          ) : null}
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              close();
              onDelete();
            }}
            accessibilityRole="button"
            accessibilityLabel="Delete"
            style={[styles.swipeBtn, { backgroundColor: colors.emergencyBg, width: sizes.avatarLg }]}
          >
            <AppIcon name="trash" color="emergencyText" size={sizes.iconMd} />
            <ThemedText variant="captionMedium" color="emergencyText">
              Delete
            </ThemedText>
          </Pressable>
        </View>
      )}
    >
      {({ isOpen, close, consumeDragGuard }) => (
        <View
          style={[
            styles.rowWrap,
            {
              backgroundColor: isHovered ? colors.surfaceSubtle : colors.background,
              borderBottomWidth: showDivider ? StyleSheet.hairlineWidth : 0,
              borderBottomColor: colors.borderLight,
            },
          ]}
        >
          <Pressable
            onPress={() => {
              if (consumeDragGuard()) return;
              if (isOpen) {
                close();
                return;
              }
              onPress();
            }}
            onHoverIn={() => setIsHovered(true)}
            onHoverOut={() => setIsHovered(false)}
            accessibilityRole="button"
            accessibilityLabel={displayFileName}
            style={({ pressed }) => [
              styles.row,
              styles.flex,
              {
                paddingVertical: spacing.md + spacing.xxs,
                paddingHorizontal: spacing.xs,
                gap: spacing.md,
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <View
              style={[
                styles.rowIcon,
                {
                  width: 40,
                  height: 40,
                  borderRadius: radii.full,
                  backgroundColor: colors[
                    meta.colorToken === 'info' ? 'infoBg' :
                      meta.colorToken === 'success' ? 'successBg' :
                        meta.colorToken === 'warning' ? 'warningBg' :
                          meta.colorToken === 'emergency' ? 'emergencyBg' :
                            meta.colorToken === 'purple' ? 'purpleBg' : 'surfaceSubtle'
                  ],
                },
              ]}
            >
              <AppIcon name={meta.icon} color={meta.colorToken} size={sizes.iconMd} />
            </View>

            <View style={styles.rowBody}>
              {/* Filename.ext + Urgent/STAT clinical indicator */}
              <View style={[styles.titleRow, { gap: spacing.xs, marginBottom: spacing.xxs }]}>
                <ThemedText variant="bodyMedium" numberOfLines={1} style={styles.titleText}>
                  {displayFileName}
                </ThemedText>
                <ClinicalUrgencyBadge
                  urgency={(item as any).urgency}
                  isCritical={(item as any).isCritical}
                />
              </View>

              {/* Timestamp + file size subtitle */}
              <View style={[styles.subtitleRow, { gap: spacing.xs }]}>
                {recordSubtitle ? (
                  <ThemedText variant="small" color="textMuted" numberOfLines={1} style={styles.subtitleText}>
                    {recordSubtitle}
                  </ThemedText>
                ) : null}
              </View>

              {item.syncStatus === 'failed' && (item.syncError || item.lastSyncError) ? (
                <ThemedText variant="caption" color="emergencyText" numberOfLines={2} style={{ marginTop: spacing.xxs }}>
                  {item.syncError || item.lastSyncError}
                </ThemedText>
              ) : null}
            </View>

            {/* Color-coded sync status dot (or progress ring while syncing) */}
            {item.syncStatus === 'failed' ? (
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  onErrorPress?.();
                }}
                style={{ padding: spacing.xs, margin: -spacing.xs }}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Sync error details"
              >
                <SyncStatusDot status={item.syncStatus} />
              </Pressable>
            ) : item.syncStatus === 'syncing' ? (
              <CircularProgress
                progress={uploadProgress}
                size={sizes.iconLg}
                color={colors.info}
                trackColor={colors.surfaceSubtle}
              />
            ) : (
              <SyncStatusDot status={item.syncStatus} />
            )}
          </Pressable>

          {/* Inline row actions on desktop/tablet Web (mobile Web uses swipe) */}
          {!isCompact ? (
            <View style={[styles.inlineActions, { gap: spacing.xxs, paddingRight: spacing.xs }]}>
              {hasExportAction ? (
                <IconButton
                  icon={preferShareLabel ? 'share' : 'download'}
                  accessibilityLabel={preferShareLabel ? 'Share' : 'Download'}
                  color="infoText"
                  tone="plain"
                  hitSize={34}
                  size={17}
                  onPress={handleExportClick}
                />
              ) : null}
              {onRename ? (
                <IconButton
                  icon="edit"
                  accessibilityLabel="Rename"
                  color="textSecondary"
                  tone="plain"
                  hitSize={34}
                  size={17}
                  onPress={onRename}
                />
              ) : null}
              <IconButton
                icon="trash"
                accessibilityLabel="Delete"
                color="emergency"
                tone="plain"
                hitSize={34}
                size={17}
                onPress={onDelete}
              />
            </View>
          ) : null}
        </View>
      )}
    </WebSwipeableRow>
  );
}

export default FileRow;

const styles = StyleSheet.create({
  rowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flex: {
    flex: 1,
    minWidth: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  inlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  rowIcon: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  titleText: {
    flexShrink: 1,
  },
  subtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  subtitleText: {
    flexShrink: 1,
  },
  swipeWrap: {
    flexDirection: 'row',
    alignItems: 'stretch',
    overflow: 'hidden',
    height: '100%',
  },
  swipeBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
});
