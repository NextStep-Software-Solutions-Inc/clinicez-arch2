import React, { useCallback, useEffect, useRef } from 'react';
import * as ReactNative from 'react-native';
import type { StyleProp, ViewStyle, View as ViewType } from 'react-native';
import { useOptionalTour } from './TourContext';
import type { TourTargetRect } from './core/types';

const Platform = (ReactNative as any).Platform ?? (ReactNative as any).default?.Platform;
const View = (ReactNative as any).View ?? (ReactNative as any).default?.View;

export interface TourTargetProps {
  id: string;
  padding?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

interface MeasurableView {
  measureInWindow?: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
  getBoundingClientRect?: () => {
    left: number;
    top: number;
    width: number;
    height: number;
  };
}

/**
 * Marks a UI element as an anchor target for `<SpotlightTourOverlay />`.
 * Safe to render even when no `<TourProvider>` is mounted (renders children directly).
 */
export function TourTarget({ id, padding, radius, style, children }: TourTargetProps) {
  const tour = useOptionalTour();
  const registerTarget = tour?.registerTarget;
  const viewRef = useRef<ViewType>(null);

  const measure = useCallback((): Promise<TourTargetRect | null> => {
    return new Promise((resolve) => {
      const node = viewRef.current as unknown as MeasurableView | null;
      if (!node) {
        resolve(null);
        return;
      }

      if (Platform.OS === 'web' && typeof node.getBoundingClientRect === 'function') {
        try {
          let rect = node.getBoundingClientRect();
          if (
            rect &&
            rect.width > 0 &&
            rect.height > 0 &&
            typeof window !== 'undefined' &&
            (rect.top < 64 || rect.top + rect.height > window.innerHeight - 64) &&
            typeof (node as any).scrollIntoView === 'function'
          ) {
            (node as any).scrollIntoView({ behavior: 'auto', block: 'center' });
            rect = node.getBoundingClientRect();
          }
          if (rect && rect.width > 0 && rect.height > 0) {
            resolve({
              x: rect.left,
              y: rect.top,
              width: rect.width,
              height: rect.height,
            });
            return;
          }
        } catch {
          // Fall back to measureInWindow
        }
      }

      if (typeof node.measureInWindow === 'function') {
        try {
          node.measureInWindow((x, y, width, height) => {
            if (width > 0 && height > 0) {
              resolve({ x, y, width, height });
            } else {
              resolve(null);
            }
          });
          return;
        } catch {
          resolve(null);
          return;
        }
      }

      resolve(null);
    });
  }, []);

  useEffect(() => {
    if (!registerTarget || !id) return undefined;
    return registerTarget(id, { measure, padding, radius });
  }, [registerTarget, id, measure, padding, radius]);

  return (
    <View ref={viewRef} collapsable={false} style={style}>
      {children}
    </View>
  );
}
