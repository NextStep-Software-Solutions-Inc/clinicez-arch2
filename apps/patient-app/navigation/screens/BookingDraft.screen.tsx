import React from 'react';
import {
  Animated,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import type { StaticScreenProps } from '@react-navigation/native';
import BookingFlowContent from '../../components/booking/BookingFlowContent';
import BookingSeamlessHeader from '../../components/booking/BookingSeamlessHeader';
import BookingStickyFooter from '../../components/booking/BookingStickyFooter';
import type {
  BookingRouteParams,
  BookingStep,
} from '../../components/booking/bookingUtils';
import { useBookingFlow } from '../../components/booking/useBookingFlow';
import HomeOfflinePillBanner from '../../components/home/HomeOfflinePillBanner';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useKeyboardVisible } from '../../hooks/useKeyboardVisible';
import { useSafeHeaderHeight } from '../../hooks/useSafeHeaderHeight';

type Props = StaticScreenProps<BookingRouteParams>;

/** Native entry screen supporting virtualized Step 1 and scrollable Steps 2-4. */
export default function BookingDraftScreen(props: Props) {
  const { colors, spacing } = useAppTheme();
  const route = useRoute<any>();
  const insets = useSafeAreaInsets();
  const headerHeight = useSafeHeaderHeight();
  const isKeyboardVisible = useKeyboardVisible();

  const routeParams = (route.params ?? props.route?.params) as BookingRouteParams;
  const flow = useBookingFlow(routeParams);

  const showFooter = flow.currentStep < 5 && !flow.isLoading && !isKeyboardVisible;
  const useVirtualizedList = !flow.isLoading && (flow.currentStep === 1 || flow.currentStep === 2);
  const contentBottomPad = isKeyboardVisible
    ? spacing['2xl']
    : insets.bottom + spacing['2xl'];

  return (
    <SafeAreaView
      edges={['top']}
      style={[styles.root, { backgroundColor: colors.background }]}
    >
      <BookingSeamlessHeader
        scrollY={flow.scrollY}
        isConfirmedStep={flow.currentStep === 5}
        onBackPress={flow.handleBack}
        onDonePress={() => flow.navigateBackToTabs('AppointmentsScreen')}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={headerHeight}
        style={styles.keyboardContainer}
      >
        {useVirtualizedList ? (
          <View
            style={[
              styles.keyboardContainer,
              { paddingHorizontal: spacing.lg, paddingTop: 4 },
            ]}
          >
            <BookingFlowContent flow={flow} bottomPadding={contentBottomPad} />
          </View>
        ) : (
          <Animated.ScrollView
            ref={flow.scrollRef}
            style={styles.keyboardContainer}
            overScrollMode="never"
            bounces={false}
            onScroll={Animated.event(
              [{ nativeEvent: { contentOffset: { y: flow.scrollY } } }],
              { useNativeDriver: false },
            )}
            scrollEventThrottle={16}
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingHorizontal: spacing.lg,
                paddingBottom: contentBottomPad,
              },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
          >
            <BookingFlowContent flow={flow} />
          </Animated.ScrollView>
        )}
      </KeyboardAvoidingView>

      {showFooter ? (
        <BookingStickyFooter
          currentStep={flow.currentStep as BookingStep}
          selectedDoctor={flow.selectedDoctor}
          hasSelectedClinic={Boolean(flow.selectedClinic)}
          isClinicAssigned={flow.isClinicAssigned}
          selectedClinicName={flow.selectedClinic?.name}
          clinicSupportsAppointments={flow.selectedClinic?.supportsAppointments}
          isBookingPaused={flow.isBookingPaused}
          isClinicOffline={flow.isClinicOffline}
          isMembershipRestricted={flow.isMembershipRestricted}
          isQuotaBlocked={flow.isQuotaBlocked}
          termsAccepted={flow.termsAccepted}
          selectedSlotSummary={flow.selectedSlotSummary}
          formattedCopay={flow.formattedCopay}
          consultationMode={flow.consultationMode}
          isSubmitting={flow.isSubmitting}
          onProceedStep1={flow.handleProceedStep1}
          onProceedStep2={flow.handleProceedStep2}
          onProceedStep3={flow.handleProceedStep3}
          onConfirmAndBook={flow.handleConfirmAndBook}
        />
      ) : null}

      <HomeOfflinePillBanner
        isOnline={flow.isOnline}
        bottomOffset={showFooter ? 124 : spacing.lg}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
  },
  keyboardContainer: {
    flex: 1,
    minHeight: 0,
  },
  scrollContent: {
    paddingTop: 4,
  },
});
