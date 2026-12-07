import React from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import ZoomableImage from '../ui/ZoomableImage';
import type { NativeImagePreviewProps } from './NativeImagePreview';

export function renderNativeImagePreview({ uri }: NativeImagePreviewProps): React.ReactNode {
  return (
    <GestureHandlerRootView style={styles.root}>
      <ZoomableImage uri={uri} />
    </GestureHandlerRootView>
  );
}

export const supportsNativeZoomableImage = true;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
});
