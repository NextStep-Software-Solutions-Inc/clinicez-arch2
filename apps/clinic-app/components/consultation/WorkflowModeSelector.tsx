import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Card, CardHeader } from '../ui/Card';
import Tabs, { type TabOption } from '../ui/Tabs';
import Badge from '../ui/Badge';
import Chip from '../ui/Chip';
import Button from '../ui/Button';
import Input from '../ui/Input';
import { theme } from '../../constants/theme';
import type { VisitWorkflowMode } from '../../services/clinicService';

export type DraftSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface WorkflowModeSelectorProps {
  mode: VisitWorkflowMode;
  onChange: (nextMode: VisitWorkflowMode) => void;
  disabled?: boolean;
  atcValue?: string;
  onChangeAtc?: (value: string) => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  draftSaveStatus?: DraftSaveStatus;
  draftSavedAtLabel?: string | null;
  onRetryDraftSave?: () => void;
}

const WORKFLOW_MODE_OPTIONS: ReadonlyArray<TabOption<VisitWorkflowMode>> = [
  {
    value: 'Regular',
    label: 'Regular Consultation',
    icon: 'consultations',
    tooltip: 'Standard EHR clinical consultation (Cash, HMO, Corporate, Walk-in)',
    testID: 'workflow-mode-regular',
  },
  {
    value: 'YakapAvailment',
    label: 'Yakap Availment',
    icon: 'yakap',
    tooltip: 'PhilHealth YAKAP 2.0 statutory consultation encounter with full audit trail',
    testID: 'workflow-mode-yakap',
  },
];

export default function WorkflowModeSelector({
  mode,
  onChange,
  disabled = false,
  atcValue,
  onChangeAtc,
  isExpanded = false,
  onToggleExpand,
  draftSaveStatus = 'idle',
  draftSavedAtLabel = null,
  onRetryDraftSave,
}: WorkflowModeSelectorProps) {
  const isYakap = mode === 'YakapAvailment';
  const showDraftIndicator = !disabled && draftSaveStatus !== 'idle';

  const renderDraftIndicator = () => {
    if (!showDraftIndicator) return null;

    if (draftSaveStatus === 'saving') {
      return (
        <View
          testID="workflow-draft-status-indicator"
          accessibilityLiveRegion="polite"
        >
          <Badge label="Saving draft..." variant="neutral" size="sm" icon="clock" />
        </View>
      );
    }

    if (draftSaveStatus === 'error') {
      const label = onRetryDraftSave
        ? 'Draft save failed · Tap to retry'
        : 'Draft save failed';
      if (onRetryDraftSave) {
        return (
          <Chip
            testID="workflow-draft-status-indicator"
            label={label}
            active
            tone="danger"
            size="sm"
            icon="alertCircle"
            onPress={onRetryDraftSave}
            accessibilityLabel="Retry saving consultation draft"
          />
        );
      }
      return (
        <View
          testID="workflow-draft-status-indicator"
          accessibilityLiveRegion="polite"
        >
          <Badge label={label} variant="emergency" size="sm" icon="alertCircle" />
        </View>
      );
    }

    const savedText = draftSavedAtLabel
      ? `Saved as draft · ${draftSavedAtLabel}`
      : 'Saved as draft';
    return (
      <View
        testID="workflow-draft-status-indicator"
        accessibilityLiveRegion="polite"
      >
        <Badge label={savedText} variant="success" size="sm" icon="checkCircle" />
      </View>
    );
  };

  return (
    <Card style={styles.container}>
      <CardHeader
        title="Clinical Workflow Mode"
        icon="workflow"
        subtitle={
          isYakap
            ? 'PhilHealth YAKAP 2.0 statutory consultation encounter with full audit trail'
            : 'Standard EHR clinical consultation (Cash, HMO, Corporate, Walk-in)'
        }
        rightAction={
          showDraftIndicator || onToggleExpand ? (
            <View style={styles.headerActions}>
              {renderDraftIndicator()}
              {onToggleExpand ? (
                <Button
                  iconOnly
                  icon={isExpanded ? 'layoutSplit' : 'maximize'}
                  variant="ghost"
                  size="sm"
                  onPress={onToggleExpand}
                  tooltip={
                    isExpanded
                      ? 'Switch back to 2-column split pane'
                      : 'Expand consultation workspace'
                  }
                  accessibilityLabel={
                    isExpanded
                      ? 'Switch back to 2-column split pane'
                      : 'Expand consultation workspace'
                  }
                  testID={
                    isExpanded
                      ? 'toggle-split-pane-btn'
                      : 'expand-consultation-workspace-btn'
                  }
                />
              ) : null}
            </View>
          ) : undefined
        }
      />

      <Tabs<VisitWorkflowMode>
        variant="segmented"
        fullWidth
        options={WORKFLOW_MODE_OPTIONS}
        value={mode}
        onChange={onChange}
        disabled={disabled}
        accessibilityLabel="Clinical Workflow Mode"
        testID="workflow-mode-tabs"
      />

      {isYakap && onChangeAtc ? (
        <View style={styles.atcSection}>
          <Input
            label="PhilHealth Visit Code"
            placeholder="e.g. WALKEDIN or visit code from PhilHealth"
            value={atcValue ?? ''}
            onChangeText={onChangeAtc}
            editable={!disabled}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
    flexShrink: 0,
  },
  atcSection: {
    paddingTop: theme.spacing.xs,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
});
