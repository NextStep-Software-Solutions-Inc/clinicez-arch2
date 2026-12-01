import React from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import Tabs, { type TabOption, type TabsSize } from './Tabs';

export type SegmentedOption<T extends string> = TabOption<T>;

export interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: TabsSize;
  fullWidth?: boolean;
  edgeFade?: boolean;
  autoRevealActive?: boolean;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}

/**
 * Backwards-compatible segmented pill control powered by the canonical `<Tabs variant="segmented" />` primitive.
 */
export default function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  fullWidth = false,
  edgeFade = true,
  autoRevealActive = true,
  style,
  disabled = false,
  accessibilityLabel,
  testID,
}: SegmentedControlProps<T>) {
  return (
    <Tabs<T>
      variant="segmented"
      size={size}
      fullWidth={fullWidth}
      edgeFade={edgeFade}
      autoRevealActive={autoRevealActive}
      options={options}
      value={value}
      onChange={onChange}
      style={style}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    />
  );
}
