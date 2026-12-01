import React, { useMemo } from 'react';
import { View } from 'react-native';
import Tabs, { type TabOption } from '../ui/Tabs';
import { CHART_LAYOUT_OPTIONS, type ChartLayoutMode } from './types';

interface ChartLayoutSwitcherProps {
  currentLayout: ChartLayoutMode;
  onSwitchLayout: (layout: ChartLayoutMode) => void;
  showLabels?: boolean;
}

export default function ChartLayoutSwitcher({
  currentLayout,
  onSwitchLayout,
  showLabels = false,
}: ChartLayoutSwitcherProps) {
  const options = useMemo<TabOption<ChartLayoutMode>[]>(
    () =>
      CHART_LAYOUT_OPTIONS.map((opt) => ({
        value: opt.id,
        label: `Switch to ${opt.label}`,
        icon: opt.icon,
        iconOnly: !showLabels,
        tooltip: opt.label,
        testID: `chart-layout-option-${opt.id}`,
      })),
    [showLabels],
  );

  return (
    <View accessibilityRole="toolbar" accessibilityLabel="Chart Layout Selector">
      <Tabs<ChartLayoutMode>
        variant="segmented"
        size="sm"
        options={options}
        value={currentLayout}
        onChange={onSwitchLayout}
        accessibilityLabel="Chart Layout Selector"
      />
    </View>
  );
}
