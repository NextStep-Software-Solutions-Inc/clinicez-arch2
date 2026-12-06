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
import ClinicJoinCodeModal from '../../components/clinics/ClinicJoinCodeModal';
import ClinicReceptionQrModal from '../../components/clinics/ClinicReceptionQrModal';
import { ClinicJoinConsentModal } from '../../components/clinics/ClinicDetailSections';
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
  const modalClinicId = flow.selectedClinic?.id ?? flow.selectedDoctor?.clinicId;
  const modalClinicName = flow.selectedClinic?.name ?? flow.selectedDoctor?.clinicName ?? 'Clinic';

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
          membershipStatus={flow.membershipRestriction.membershipStatus}
          isQuotaBlocked={flow.isQuotaBlocked}
          activeClinicBookings={flow.capabilities?.activeClinicBookings}
          maxClinicBookings={flow.capabilities?.maxActiveBookingsPerPatient}
          quotaReason={flow.quotaLimitReason}
          isLoadingCapabilities={flow.isLoadingCapabilities}
          isLoadingSlots={flow.isLoadingSlots}
          termsAccepted={flow.termsAccepted}
          selectedSlotSummary={flow.selectedSlotSummary}
          formattedCopay={flow.formattedCopay}
          consultationMode={flow.consultationMode}
          isSubmitting={flow.isSubmitting}
          onProceedStep1={flow.handleProceedStep1}
          onProceedStep2={flow.handleProceedStep2}
          onProceedStep3={flow.handleProceedStep3}
          onConfirmAndBook={flow.handleConfirmAndBook}
          onRequestJoinClinic={flow.handleOpenJoinClinicModal}
        />
      ) : null}

      <HomeOfflinePillBanner
        isOnline={flow.isOnline}
        bottomOffset={showFooter ? 124 : spacing.lg}
      />

      {modalClinicId ? (
        <>
          <ClinicJoinCodeModal
            visible={flow.showJoinCodeModal}
            clinicId={modalClinicId}
            clinicName={modalClinicName}
            onClose={flow.handleCloseJoinCodeModal}
            onScanQr={flow.handleOpenQrModalFromJoin}
            onRequestApproval={flow.isMembershipPending ? undefined : flow.handleOpenJoinRequestFromModal}
            onUnlock={flow.handleUnlockSelectedClinic}
          />
          <ClinicReceptionQrModal
            visible={flow.showQrModal}
            clinicId={modalClinicId}
            clinicName={modalClinicName}
            onClose={flow.handleCloseQrModal}
            onEnterManualCode={flow.handleSwitchQrToManualCode}
            onUnlock={flow.handleUnlockSelectedClinic}
          />
          <ClinicJoinConsentModal
            visible={flow.showJoinConsentModal}
            clinicName={modalClinicName}
            privacyPolicyUrl={flow.clinicPrivacyUrl}
            termsAndConditionsUrl={flow.clinicTermsUrl}
            consent={flow.joinConsent}
            canJoin={
              flow.joinConsent.acceptedPrivacyPolicy &&
              flow.joinConsent.acceptedTermsAndConditions &&
              flow.joinConsent.acceptedDataSharing
            }
            isJoining={flow.isRequestingJoin}
            onToggle={flow.handleToggleJoinConsent}
            onClose={flow.handleCloseJoinConsentModal}
            onConfirmJoin={() => void flow.handleSubmitJoinRequest()}
          />
        </>
      ) : null}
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
