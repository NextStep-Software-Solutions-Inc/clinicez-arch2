import React from 'react';
import { Animated, Platform, StyleSheet, View, type ViewStyle } from 'react-native';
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
import { useBreakpoint } from '../../hooks/useBreakpoint';

type Props = StaticScreenProps<BookingRouteParams>;

/** Web entry screen supporting virtualized Step 1 and scrollable Steps 2-4. */
export default function BookingDraftScreenWeb(props: Props) {
  const { colors, spacing } = useAppTheme();
  const route = useRoute<any>();
  const { isDesktop, width } = useBreakpoint();
  const isWorkstation = isDesktop || width >= 768;

  const routeParams = (route.params ?? props.route?.params) as BookingRouteParams;
  const flow = useBookingFlow(routeParams);

  const horizontalPadding = isWorkstation ? spacing.xl : spacing.lg;
  const chromeMaxWidth = isWorkstation ? 1120 : undefined;
  const showFooter = flow.currentStep < 5 && !flow.isLoading;
  const useVirtualizedList = !flow.isLoading && (flow.currentStep === 1 || flow.currentStep === 2);
  const modalClinicId = flow.selectedClinic?.id ?? flow.selectedDoctor?.clinicId;
  const modalClinicName = flow.selectedClinic?.name ?? flow.selectedDoctor?.clinicName ?? 'Clinic';

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <BookingSeamlessHeader
        scrollY={flow.scrollY}
        isConfirmedStep={flow.currentStep === 5}
        showBrandOnConfirmed={!isWorkstation}
        maxContentWidth={chromeMaxWidth}
        horizontalPadding={horizontalPadding}
        onBackPress={flow.handleBack}
        onDonePress={() => flow.navigateBackToTabs('AppointmentsScreen')}
      />

      {useVirtualizedList ? (
        <View
          style={[
            styles.step1Wrap,
            { paddingHorizontal: horizontalPadding, paddingTop: 4 },
          ]}
        >
          <BookingFlowContent
            flow={flow}
            isWorkstation={isWorkstation}
            bottomPadding={spacing['2xl']}
          />
        </View>
      ) : (
        <Animated.ScrollView
          ref={flow.scrollRef}
          style={[
            styles.flex,
            Platform.OS === 'web'
              ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle)
              : null,
          ]}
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
              paddingHorizontal: horizontalPadding,
              paddingBottom: spacing['2xl'],
            },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <BookingFlowContent flow={flow} isWorkstation={isWorkstation} />
        </Animated.ScrollView>
      )}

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
          maxContentWidth={chromeMaxWidth}
          horizontalPadding={horizontalPadding}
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
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
  },
  flex: {
    flex: 1,
  },
  step1Wrap: {
    flex: 1,
    minHeight: 0,
  },
  scrollContent: {
    paddingTop: 4,
  },
});
