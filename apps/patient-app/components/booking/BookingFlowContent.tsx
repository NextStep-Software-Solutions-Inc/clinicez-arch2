import React, { memo, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { resolveDefaultAffiliation } from '../../services/search/directorySearchService';
import { MotionTransitionStage } from '../ui/Motion';
import { SkeletonCard } from '../ui/Skeleton';
import BookingConfirmationStep from './BookingConfirmationStep';
import BookingDoctorStep from './BookingDoctorStep';
import BookingLocationStep from './BookingLocationStep';
import BookingReviewStep from './BookingReviewStep';
import BookingSlotStep from './BookingSlotStep';
import BookingStepIndicator from './BookingStepIndicator';
import type { BookingFlowStep, BookingStep } from './bookingUtils';
import type { useBookingFlow } from './useBookingFlow';

export interface BookingFlowContentProps {
  flow: ReturnType<typeof useBookingFlow>;
  isWorkstation?: boolean;
  bottomPadding?: number;
}

/** Coordinates step indicator, skeletons, virtualized Steps 1-2, and Steps 3-5 transitions. */
function BookingFlowContentComponent({
  flow,
  isWorkstation = false,
  bottomPadding,
}: BookingFlowContentProps) {
  const { spacing } = useAppTheme();
  const prevStepRef = useRef<BookingFlowStep>(flow.currentStep);
  const stepDirection: -1 | 0 | 1 =
    flow.currentStep > prevStepRef.current
      ? 1
      : flow.currentStep < prevStepRef.current
        ? -1
        : 0;
  useEffect(() => {
    prevStepRef.current = flow.currentStep;
  }, [flow.currentStep]);
  const facilityName = flow.selectedClinic?.name || flow.selectedDoctor?.clinicName;

  const stepIndicatorNode =
    flow.currentStep < 5 ? (
      <BookingStepIndicator
        currentStep={flow.currentStep as BookingStep}
        onSelectStep={flow.handleSelectStep}
      />
    ) : null;

  if (!flow.isLoading && flow.currentStep === 1) {
    return (
      <View
        style={[
          styles.bodyInner,
          styles.step1Flex,
          isWorkstation ? styles.workstationInner : null,
        ]}
      >
        <BookingLocationStep
          clinics={flow.clinics}
          doctors={flow.doctors}
          selectedClinicId={flow.selectedClinic?.id}
          capabilities={flow.capabilities}
          scrollY={flow.scrollY}
          listBottomPadding={bottomPadding}
          headerSlot={stepIndicatorNode}
          onSelectClinicOnly={flow.handleSelectLocationClinic}
          onViewClinicInfo={(clinicId) => {
            flow.navigation.navigate('ClinicDetailsScreen', {
              clinicId,
              id: clinicId,
            });
          }}
          onViewAllHubs={() => {
            flow.navigation.navigate('ExploreClinicsScreen');
          }}
        />
      </View>
    );
  }

  if (!flow.isLoading && flow.currentStep === 2) {
    return (
      <View
        style={[
          styles.bodyInner,
          styles.step1Flex,
          isWorkstation ? styles.workstationInner : null,
        ]}
      >
        <BookingDoctorStep
          doctors={flow.doctors}
          clinics={flow.clinics}
          selectedDoctorId={flow.rawSelectedDoctor?.id ?? flow.selectedDoctor?.id}
          selectedClinicId={flow.selectedClinic?.id ?? flow.selectedDoctor?.clinicId}
          canChooseAnyProvider={flow.canChooseAnyProvider}
          isClinicAssigned={flow.isClinicAssigned}
          clinicProviderCount={flow.clinicProviderCount}
          capabilities={flow.capabilities}
          scrollY={flow.scrollY}
          listBottomPadding={bottomPadding}
          headerSlot={stepIndicatorNode}
          onSelectDoctor={flow.handleSelectDoctor}
          onSelectAnyProvider={flow.handleSelectAnyProvider}
          onSelectClinic={flow.handleSelectClinic}
          onChangeLocation={() => flow.setCurrentStep(1)}
          onViewClinicInfo={(clinicId) => {
            flow.navigation.navigate('ClinicDetailsScreen', {
              clinicId,
              id: clinicId,
            });
          }}
          onViewAllHubs={() => {
            flow.navigation.navigate('ExploreClinicsScreen');
          }}
        />
      </View>
    );
  }

  return (
    <View style={[styles.bodyInner, isWorkstation ? styles.workstationInner : null]}>
      {stepIndicatorNode}

      {flow.isLoading ? (
        <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
          <SkeletonCard />
          <SkeletonCard />
        </View>
      ) : (
        <MotionTransitionStage stageKey={`booking-step-${flow.currentStep}`} direction={stepDirection}>
          {flow.currentStep === 3 && (flow.selectedDoctor || flow.isClinicAssigned) ? (
            <BookingSlotStep
              doctor={flow.selectedDoctor}
              clinic={flow.selectedClinic}
              isClinicAssigned={flow.isClinicAssigned}
              capabilities={flow.capabilities}
              selectedClinicId={flow.selectedDoctor?.clinicId ?? flow.selectedClinic?.id}
              onSelectClinic={(clinicId) => flow.handleSelectClinic(clinicId)}
              selectedDate={flow.selectedDate}
              onSelectDate={flow.setSelectedDate}
              selectedSlot={flow.selectedSlot}
              onSelectSlot={flow.setSelectedSlot}
              availableSlots={flow.availableSlots}
              isLoadingSlots={flow.isLoadingSlots}
              checkedSlotCountsByDate={flow.checkedSlotCountsByDate}
              consultationMode={flow.consultationMode}
              onChangeConsultationMode={flow.setConsultationMode}
              serviceDurationMinutes={flow.selectedService?.durationMinutes ?? 30}
              quotaReason={flow.quotaLimitReason}
              activeGlobalBookings={flow.capabilities?.activeGlobalBookings}
              maxGlobalBookings={flow.capabilities?.maxGlobalBookings}
              activeClinicBookings={flow.capabilities?.activeClinicBookings}
              maxClinicBookings={flow.capabilities?.maxActiveBookingsPerPatient}
              onRetryCapabilities={flow.refreshLiveState}
              onViewClinicInfo={(clinicId) => {
                flow.navigation.navigate('ClinicDetailsScreen', {
                  clinicId,
                  id: clinicId,
                });
              }}
              onViewAppointments={() => flow.navigateBackToTabs('AppointmentsScreen')}
              onChangeDoctor={() => flow.setCurrentStep(2)}
            />
          ) : flow.currentStep === 4 && ((flow.selectedDoctor && flow.selectedSlot) || flow.isClinicAssigned) ? (
            <BookingReviewStep
              doctor={flow.selectedDoctor}
              clinic={flow.selectedClinic}
              isClinicAssigned={flow.isClinicAssigned}
              capabilities={flow.capabilities}
              service={flow.selectedService}
              isBookingPaused={flow.isBookingPaused}
              quotaReason={flow.quotaLimitReason}
              privacyPolicyUrl={flow.clinicPrivacyUrl}
              termsAndConditionsUrl={flow.clinicTermsUrl}
              selectedDate={flow.selectedDate}
              selectedSlot={flow.selectedSlot}
              consultationMode={flow.consultationMode}
              reasonForVisit={flow.reasonForVisit}
              onChangeReasonForVisit={flow.onChangeReasonForVisit}
              chiefComplaint={flow.chiefComplaint}
              onChangeChiefComplaint={flow.onChangeChiefComplaint}
              termsAccepted={flow.termsAccepted}
              onToggleTermsAccepted={flow.onToggleTermsAccepted}
              sendReminders={flow.sendReminders}
              onToggleSendReminders={flow.onToggleSendReminders}
              onChangeTimeOrMode={() => flow.setCurrentStep(3)}
              onViewAppointments={() => flow.navigateBackToTabs('AppointmentsScreen')}
            />
          ) : flow.currentStep === 5 && (flow.selectedDoctor || flow.isClinicAssigned) ? (
            <BookingConfirmationStep
              bookingReference={flow.bookingReference}
              patientEmail={flow.patientEmail}
              doctorName={flow.selectedDoctor?.name ?? null}
              doctorAvatarUrl={flow.selectedDoctor?.avatarUrl ?? flow.selectedClinic?.logoUrl}
              facilityName={
                flow.selectedDoctor
                  ? (resolveDefaultAffiliation(flow.selectedDoctor, flow.selectedClinic?.id)
                      ?.clinicName ?? facilityName)
                  : facilityName
              }
              appointmentDate={flow.selectedDate}
              slotLabel={
                flow.isClinicAssigned
                  ? 'Time TBD by clinic'
                  : flow.selectedSlot?.displayTime || flow.selectedSlot?.time
              }
              consultationMode={flow.consultationMode}
              isPendingClinicAssignment={flow.isClinicAssigned}
              onViewAppointments={() => flow.navigateBackToTabs('AppointmentsScreen')}
              onBackToHome={() => flow.navigateBackToTabs('HomeScreen')}
            />
          ) : null}
        </MotionTransitionStage>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bodyInner: {
    width: '100%',
  },
  step1Flex: {
    flex: 1,
    minHeight: 0,
  },
  workstationInner: {
    maxWidth: 1120,
    alignSelf: 'center',
  },
});

export const BookingFlowContent = memo(BookingFlowContentComponent);
export default BookingFlowContent;
