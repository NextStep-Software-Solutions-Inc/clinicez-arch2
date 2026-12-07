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
import HomeOfflinePillBanner from '../../components/home/HomeOfflinePillBanner';
import { useAppTheme } from '../../contexts/ThemeContext';
import { SCREEN_MAX_WIDTH, useScreenLayout } from '../../hooks/useScreenLayout';

type Props = StaticScreenProps<BookingRouteParams>;

/** Web entry screen supporting virtualized Step 1 and scrollable Steps 2-4. */
export default function BookingDraftScreenWeb(props: Props) {
  const { colors } = useAppTheme();
  const route = useRoute<any>();
  const layout = useScreenLayout();
  const isWorkstation = layout.isWorkstation;

  const routeParams = (route.params ?? props.route?.params) as BookingRouteParams;
  const flow = useBookingFlow(routeParams);

  const horizontalPadding = layout.horizontalPadding;
  const chromeMaxWidth = isWorkstation ? SCREEN_MAX_WIDTH.content : undefined;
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
            { paddingHorizontal: horizontalPadding, paddingTop: layout.headerBelowTopPadding },
          ]}
        >
          <BookingFlowContent
            flow={flow}
            isWorkstation={isWorkstation}
            bottomPadding={layout.stickyFooterScrollBottomPadding}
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
              paddingTop: layout.headerBelowTopPadding,
              paddingBottom: layout.stickyFooterScrollBottomPadding,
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
        bottomOffset={showFooter ? 124 : layout.horizontalPadding}
      />

      {modalClinicId ? (
        <>
          <ClinicJoinCodeModal
            visible={flow.showJoinCodeModal}
            clinicId={modalClinicId}
            clinicName={modalClinicName}
            onClose={flow.handleCloseJoinCodeModal}
            onScanQr={flow.handleOpenQrModalFromJoin}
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
  scrollContent: {},
});
