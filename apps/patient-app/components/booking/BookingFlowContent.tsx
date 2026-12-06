import React, { memo, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import { resolveDefaultAffiliation } from '../../services/search/directorySearchService';
import { MotionTransitionStage } from '../ui/Motion';
import { Skeleton } from '../ui/Skeleton';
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
  const { colors, radii, sizes, spacing } = useAppTheme();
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
          isLoadingCapabilities={flow.isLoadingCapabilities}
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
          isLoadingCapabilities={flow.isLoadingCapabilities}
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
        <View
          testID="booking-flow-loading-skeleton"
          style={{ marginTop: spacing.lg, gap: spacing.md }}
        >
          <Skeleton height={46} radius={radii.full} />
          <View style={[styles.skeletonRow, { gap: spacing.sm }]}>
            <Skeleton width={96} height={32} radius={radii.full} />
            <Skeleton width={118} height={32} radius={radii.full} />
            <Skeleton width={108} height={32} radius={radii.full} />
            <Skeleton width={126} height={32} radius={radii.full} />
          </View>
          {isWorkstation ? (
            <View style={[styles.skeletonGrid, { marginTop: spacing.sm, gap: spacing.xl }]}>
              <View style={[styles.skeletonPrimaryCol, { gap: spacing.md }]}>
                {Array.from({ length: 3 }, (_, idx) => (
                  <View
                    key={`choice-skel-${idx}`}
                    style={[
                      styles.skeletonChoiceCard,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.borderLight,
                        borderWidth: sizes.borderWidth,
                        borderRadius: radii.xl,
                        padding: spacing.lg,
                        gap: spacing.md,
                      },
                    ]}
                  >
                    <Skeleton width={48} height={48} radius={radii.lg} />
                    <View style={styles.skeletonFlexCol}>
                      <Skeleton width="62%" height={18} />
                      <Skeleton width="84%" height={12} style={{ marginTop: spacing.xs }} />
                    </View>
                  </View>
                ))}
              </View>
              <View style={[styles.skeletonRightRail, { gap: spacing.md }]}>
                <View style={[styles.skeletonRow, { gap: spacing.md }]}>
                  <Skeleton width={48} height={48} radius={radii.lg} />
                  <View style={styles.skeletonFlexCol}>
                    <Skeleton width="72%" height={18} />
                    <Skeleton width={88} height={20} radius={radii.full} style={{ marginTop: spacing.xs }} />
                  </View>
                </View>
                <View
                  style={{
                    borderTopWidth: sizes.borderWidth,
                    borderTopColor: colors.borderLight,
                    paddingTop: spacing.lg,
                    gap: spacing.sm,
                  }}
                >
                  <Skeleton width="55%" height={16} />
                  {Array.from({ length: 3 }, (_, idx) => (
                    <View key={`rail-row-skel-${idx}`} style={[styles.skeletonRow, { gap: spacing.sm }]}>
                      <Skeleton width={38} height={38} radius={radii.md} />
                      <View style={styles.skeletonFlexCol}>
                        <Skeleton width="70%" height={14} />
                        <Skeleton width="52%" height={12} style={{ marginTop: spacing.xxs }} />
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            </View>
          ) : (
            <View style={{ marginTop: spacing.sm, gap: spacing.md }}>
              {Array.from({ length: 3 }, (_, idx) => (
                <View
                  key={`mobile-choice-skel-${idx}`}
                  style={[
                    styles.skeletonChoiceCard,
                    {
                      backgroundColor: colors.card,
                      borderColor: colors.borderLight,
                      borderWidth: sizes.borderWidth,
                      borderRadius: radii.xl,
                      padding: spacing.lg,
                      gap: spacing.md,
                    },
                  ]}
                >
                  <Skeleton width={48} height={48} radius={radii.lg} />
                  <View style={styles.skeletonFlexCol}>
                    <Skeleton width="62%" height={18} />
                    <Skeleton width="84%" height={12} style={{ marginTop: spacing.xs }} />
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      ) : (
        <MotionTransitionStage stageKey={`booking-step-${flow.currentStep}`} direction={stepDirection}>
          {flow.currentStep === 3 && (flow.selectedDoctor || flow.isClinicAssigned) ? (
            <BookingSlotStep
              doctor={flow.selectedDoctor}
              clinic={flow.selectedClinic}
              isClinicAssigned={flow.isClinicAssigned}
              capabilities={flow.capabilities}
              isLoadingCapabilities={flow.isLoadingCapabilities}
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
              onViewAppointments={() => flow.navigateBackToTabs('AppointmentsScreen')}
              onChangeDoctor={() => flow.setCurrentStep(2)}
            />
          ) : flow.currentStep === 4 && ((flow.selectedDoctor && flow.selectedSlot) || flow.isClinicAssigned) ? (
            <BookingReviewStep
              doctor={flow.selectedDoctor}
              clinic={flow.selectedClinic}
              isClinicAssigned={flow.isClinicAssigned}
              capabilities={flow.capabilities}
              isLoadingCapabilities={flow.isLoadingCapabilities}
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
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  skeletonGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  skeletonPrimaryCol: {
    flex: 1,
    minWidth: 0,
  },
  skeletonRightRail: {
    width: 360,
    flexShrink: 0,
  },
  skeletonChoiceCard: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  skeletonFlexCol: {
    flex: 1,
    minWidth: 0,
  },
});

export const BookingFlowContent = memo(BookingFlowContentComponent);
export default BookingFlowContent;
