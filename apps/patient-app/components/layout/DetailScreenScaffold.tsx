import React, { useCallback, useRef } from 'react';
import * as RN from 'react-native';
import {
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type Animated as AnimatedType,
  type ViewStyle,
} from 'react-native';
import * as SafeAreaContext from 'react-native-safe-area-context';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type CollapsibleHeaderType from '../ui/CollapsibleHeader';
import type { DetailAmbientBackdrop as DetailAmbientBackdropType } from '../discovery/DetailUiParts';
import { LiveHomeOfflinePillBanner } from '../home/HomeOfflinePillBanner';
import { useAppTheme } from '../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';

const Animated = (RN as unknown as { Animated?: typeof AnimatedType }).Animated;
const KeyboardAvoidingView = (RN as unknown as { KeyboardAvoidingView?: typeof RN.KeyboardAvoidingView })
  .KeyboardAvoidingView;
const SafeAreaView = (SafeAreaContext as unknown as { SafeAreaView?: typeof SafeAreaContext.SafeAreaView })
  .SafeAreaView;

export interface DetailScreenScaffoldProps {
  headerTitle: string;
  headerSubtitle?: string;
  alwaysShowHeaderTitle?: boolean;
  headerRight?: React.ReactNode;
  showAmbientBackdrop?: boolean;
  maxWidth?: number | null;
  footer?: React.ReactNode;
  footerMaxWidth?: number | null;
  refreshing?: boolean;
  onRefresh?: () => void;
  onBackPress?: () => void;
  showOfflineBanner?: boolean;
  offlineBottomOffset?: number;
  contentPaddingBottomExtra?: number;
  children: React.ReactNode;
}

/**
 * Shared Clinical Empathy scaffold for pushed detail/form sub-screens across
 * iOS, Android, and Web: seamless overlay CollapsibleHeader, soft top ambient wash,
 * pull-to-refresh Animated.ScrollView driving header reveal, keyboard avoidance,
 * responsive centered container, optional fixed footer bar, and offline pill indicator.
 */
export default function DetailScreenScaffold({
  headerTitle,
  headerSubtitle,
  alwaysShowHeaderTitle = false,
  headerRight,
  showAmbientBackdrop = true,
  maxWidth = SCREEN_MAX_WIDTH.detail,
  footer,
  footerMaxWidth,
  refreshing = false,
  onRefresh,
  onBackPress,
  showOfflineBanner = true,
  offlineBottomOffset = 16,
  contentPaddingBottomExtra = 28,
  children,
}: DetailScreenScaffoldProps) {
  const { colors, spacing } = useAppTheme();
  const layout = useScreenLayout();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const SafeAnimatedValue = Animated?.Value;
  const scrollY = useRef(
    SafeAnimatedValue
      ? new SafeAnimatedValue(0)
      : ({ interpolate: () => 0 } as unknown as AnimatedType.Value),
  ).current;

  const isWeb = Platform.OS === 'web';
  const RootWrapper = isWeb || !SafeAreaView ? View : SafeAreaView;
  const rootProps = isWeb || !SafeAreaView ? {} : { edges: [] as const };
  const horizontalPadding = layout.horizontalPadding;
  const ScrollContainer: any = Animated?.ScrollView ?? ScrollView;
  const hasNativeAnimated = Boolean(
    (Animated as unknown as { View?: unknown } | undefined)?.View &&
      (Animated as unknown as { ScrollView?: unknown } | undefined)?.ScrollView &&
      typeof (scrollY as unknown as { interpolate?: unknown })?.interpolate === 'function',
  );

  const handleBack = useCallback(() => {
    if (onBackPress) {
      onBackPress();
      return;
    }
    if (navigation.canGoBack()) {
      navigation.goBack();
    } else {
      navigation.navigate('BottomTabs', { screen: 'HomeScreen' });
    }
  }, [navigation, onBackPress]);

  const KeyboardWrap: any = KeyboardAvoidingView ?? View;
  const ambientBackdropNode =
    hasNativeAnimated && showAmbientBackdrop
      ? (() => {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { DetailAmbientBackdrop } = require('../discovery/DetailUiParts') as {
            DetailAmbientBackdrop: typeof DetailAmbientBackdropType;
          };
          return <DetailAmbientBackdrop height={insets.top + 260} />;
        })()
      : null;

  const scrollNode = (
    <ScrollContainer
      style={[
        styles.flex,
        isWeb ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle) : null,
      ]}
      nestedScrollEnabled
      overScrollMode="never"
      bounces={false}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      onScroll={
        Animated?.event
          ? Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
              useNativeDriver: !isWeb,
            })
          : undefined
      }
      scrollEventThrottle={16}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        ) : undefined
      }
      contentContainerStyle={[
        styles.scrollContent,
        {
          paddingHorizontal: horizontalPadding,
          paddingTop: layout.overlayHeaderTopPadding,
          paddingBottom: footer
            ? layout.stickyFooterScrollBottomPadding + contentPaddingBottomExtra
            : layout.pageBottomPadding + contentPaddingBottomExtra,
        },
      ]}
    >
      {ambientBackdropNode}
      <View
        style={[
          styles.maxContainer,
          maxWidth != null ? { maxWidth } : null,
          { gap: spacing['2xl'] },
        ]}
      >
        {children}
      </View>
    </ScrollContainer>
  );

  const resolvedFooterMaxWidth = footerMaxWidth !== undefined ? footerMaxWidth : maxWidth;

  const footerNode = footer ? (
    <View
      style={[
        styles.footerBar,
        {
          backgroundColor: colors.background,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.borderLight,
          ...layout.stickyFooterBarPadding,
        },
      ]}
    >
      <View
        style={[
          styles.footerInner,
          resolvedFooterMaxWidth != null ? { maxWidth: resolvedFooterMaxWidth } : null,
        ]}
      >
        {footer}
      </View>
    </View>
  ) : null;

  const collapsibleHeaderNode = hasNativeAnimated
    ? (() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const CollapsibleHeader = require('../ui/CollapsibleHeader').default as typeof CollapsibleHeaderType;
        return (
          <CollapsibleHeader
            scrollY={scrollY}
            title={headerTitle}
            subtitle={headerSubtitle}
            alwaysShowTitle={alwaysShowHeaderTitle}
            overlay
            revealRange={[48, 112]}
            maxContentWidth={maxWidth}
            horizontalPadding={horizontalPadding}
            onBackPress={handleBack}
            right={headerRight}
          />
        );
      })()
    : null;

  return (
    <RootWrapper {...rootProps} style={[styles.root, { backgroundColor: colors.background }]}>
      {collapsibleHeaderNode}

      {Platform.OS === 'ios' ? (
        <KeyboardWrap style={styles.flex} behavior="padding">
          {scrollNode}
          {footerNode}
        </KeyboardWrap>
      ) : (
        <>
          {scrollNode}
          {footerNode}
        </>
      )}

      {showOfflineBanner ? (
        <LiveHomeOfflinePillBanner bottomOffset={footer ? offlineBottomOffset + 76 : offlineBottomOffset} />
      ) : null}
    </RootWrapper>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    position: 'relative',
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    alignItems: 'center',
  },
  maxContainer: {
    width: '100%',
  },
  footerBar: {
    width: '100%',
    alignItems: 'center',
    zIndex: 20,
    elevation: 8,
  },
  footerInner: {
    width: '100%',
  },
});
