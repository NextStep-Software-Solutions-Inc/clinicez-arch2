import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { iconNames } from '../components/ui/iconNames';
import {
  applyDoctorAffiliation,
  hasDateStripAvailability,
  isDirectoryBookingPaused,
  practitionerProfileToDoctorDto,
  resolveAvailableDaysOfWeek,
  resolveDefaultAffiliation,
} from '../services/search/directorySearchService';

const APP_ROOT = join(import.meta.dir, '..');
const readAppFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('Patient Appointment Booking Flow Replacement Suite', () => {
  test('1. Icon Registry: includes newly registered Lucide icons for booking flows', () => {
    expect(iconNames.includes('calendarX')).toBe(true);
    expect(iconNames.includes('video')).toBe(true);
    expect(iconNames.includes('helpCircle')).toBe(true);
    expect(iconNames.includes('sun')).toBe(true);
    expect(iconNames.includes('sunset')).toBe(true);
    expect(iconNames.includes('car')).toBe(true);
    expect(iconNames.includes('zap')).toBe(true);
    expect(iconNames.includes('shieldCheck')).toBe(true);

    const iconRegistrySrc = readAppFile('components/ui/iconRegistry.ts');
    expect(iconRegistrySrc.includes('calendarX:')).toBe(true);
    expect(iconRegistrySrc.includes('video:')).toBe(true);
    expect(iconRegistrySrc.includes('helpCircle:')).toBe(true);
    expect(iconRegistrySrc.includes('sun:')).toBe(true);
    expect(iconRegistrySrc.includes('sunset:')).toBe(true);
    expect(iconRegistrySrc.includes('car:')).toBe(true);
    expect(iconRegistrySrc.includes('zap:')).toBe(true);
    expect(iconRegistrySrc.includes('shieldCheck:')).toBe(true);
  });

  test('2. Step Indicator & Dedicated Seamless Chrome: renders 4 single-word steps, seamless header, and sticky bottom CTA bar', () => {
    const indicatorSrc = readAppFile('components/booking/BookingStepIndicator.tsx');
    expect(indicatorSrc.includes("label: 'Location'")).toBe(true);
    expect(indicatorSrc.includes("label: 'Provider'")).toBe(true);
    expect(indicatorSrc.includes("label: 'Schedule'")).toBe(true);
    expect(indicatorSrc.includes("label: 'Confirm'")).toBe(true);
    expect(indicatorSrc.includes('isDone')).toBe(true);
    expect(indicatorSrc.includes('isCurrent')).toBe(true);
    expect(indicatorSrc.includes('onSelectStep')).toBe(true);
    expect(indicatorSrc.includes('connectorLine')).toBe(true);
    expect(indicatorSrc.includes('checkSlot')).toBe(true);
    expect(indicatorSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    const headerSrc = readAppFile('components/booking/BookingSeamlessHeader.tsx');
    expect(headerSrc.includes('Book Appointment')).toBe(true);
    expect(headerSrc.includes('Done')).toBe(true);
    expect(headerSrc.includes('ClinicEzLogo')).toBe(true);
    expect(headerSrc.includes('colors.background')).toBe(true);
    expect(headerSrc.includes('colors.surface')).toBe(false);
    expect(headerSrc.includes('NO_OP')).toBe(false);
    expect(headerSrc.includes('helpCircle')).toBe(false);
    expect(headerSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    const footerSrc = readAppFile('components/booking/BookingStickyFooter.tsx');
    expect(footerSrc.includes('Selected Location')).toBe(true);
    expect(footerSrc.includes('Proceed to Provider')).toBe(true);
    expect(footerSrc.includes('Proceed to Schedule')).toBe(false);
    expect(footerSrc.includes('Selected Consultation')).toBe(true);
    expect(footerSrc.includes('Proceed to Choose Slot')).toBe(true);
    expect(footerSrc.includes('Selected Appointment Slot')).toBe(true);
    expect(footerSrc.includes('Continue to Review & Confirm')).toBe(true);
    expect(footerSrc.includes('&amp;')).toBe(false);
    expect(footerSrc.includes('Estimated Copay')).toBe(true);
    expect(footerSrc.includes('Confirm & Book')).toBe(true);
    expect(footerSrc.includes('formatDoctorDisplayName(')).toBe(true);
    expect(footerSrc.includes('useClinicalEmpathyTheme')).toBe(false);
  });

  test('3. Step 1 (Doctor Selection): uses @ui SearchBar, FilterChipBar, SquircleThumb, building icon, and removes dead sliders & rescheduling copy', () => {
    const doctorStepSrc = readAppFile('components/booking/BookingDoctorStep.tsx');
    const doctorCardSrc = readAppFile('components/booking/BookingDoctorCard.tsx');
    const facilityCardSrc = readAppFile('components/booking/BookingFacilityCard.tsx');

    expect(doctorStepSrc.includes('<SearchBar')).toBe(true);
    expect(doctorStepSrc.includes('<FilterChipBar')).toBe(true);
    expect(doctorStepSrc.includes('<MotionTransitionStage')).toBe(true);
    expect(doctorStepSrc.includes('Animated.FlatList')).toBe(true);
    expect(doctorStepSrc.includes('PROVIDER_PAGE_SIZE')).toBe(true);
    expect(doctorStepSrc.includes('initialNumToRender={10}')).toBe(true);
    expect(doctorStepSrc.includes('<EmptyState')).toBe(true);
    expect(doctorStepSrc.includes('Recommended Providers')).toBe(true);
    expect(doctorStepSrc.includes('Selected Facility')).toBe(true);
    expect(doctorStepSrc.includes('useBreakpoint')).toBe(true);
    expect(doctorStepSrc.includes('onViewAllHubs')).toBe(true);
    expect(doctorStepSrc.includes('NO_OP')).toBe(false);
    expect(doctorStepSrc.includes('onFilterSlidersPress')).toBe(false);
    expect(doctorStepSrc.includes('No-Hassle Rescheduling')).toBe(false);
    expect(doctorStepSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    expect(doctorCardSrc.includes('SquircleThumb')).toBe(true);
    expect(doctorCardSrc.includes('formatDoctorDisplayName(')).toBe(true);
    expect(doctorCardSrc.includes('name="building"')).toBe(true);
    expect(doctorCardSrc.includes("'location'")).toBe(false);
    expect(doctorCardSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    expect(facilityCardSrc.includes('onViewClinicInfo')).toBe(true);
    expect(facilityCardSrc.includes('SquircleThumb')).toBe(true);
    expect(facilityCardSrc.includes('numberOfLines={2}')).toBe(true);
    expect(facilityCardSrc.includes('accessibilityLabel={clinic.name}')).toBe(true);
    expect(facilityCardSrc.includes('coverImageUrl')).toBe(false);
    expect(facilityCardSrc.includes('selectedClinic') || facilityCardSrc.includes('clinic.openStatusLabel')).toBe(true);
    expect(facilityCardSrc.includes('useClinicalEmpathyTheme')).toBe(false);
  });

  test('4. Step 2 (Slot Selection): renders modular doctor header, mode toggle, Today pill, 6-day strip, @ui FilterChipBar tabs, and omits arrival guarantee copy', () => {
    const slotStepSrc = readAppFile('components/booking/BookingSlotStep.tsx');
    const dateStripSrc = readAppFile('components/booking/BookingDateStrip.tsx');
    const slotGridSrc = readAppFile('components/booking/BookingSlotGrid.tsx');
    const selectedDocCardSrc = readAppFile('components/booking/BookingSelectedDoctorCard.tsx');

    expect(slotStepSrc.includes('In-Person Visit')).toBe(true);
    expect(slotStepSrc.includes('Telehealth Video')).toBe(true);
    expect(slotStepSrc.includes('s.available !== false')).toBe(true);
    expect(slotStepSrc.includes('On-Time Clinic Arrival Guarantee')).toBe(false);
    expect(slotStepSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    expect(selectedDocCardSrc.includes('SquircleThumb')).toBe(true);
    expect(selectedDocCardSrc.includes('formatDoctorDisplayName(')).toBe(true);
    expect(selectedDocCardSrc.includes('name="building"')).toBe(true);
    expect(selectedDocCardSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    expect(dateStripSrc.includes('Today')).toBe(true);
    expect(dateStripSrc.includes('hasDateStripAvailability(')).toBe(true);
    expect(dateStripSrc.includes('checkedSlotCountsByDate')).toBe(true);
    expect(dateStripSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    expect(slotGridSrc.includes('<FilterChipBar')).toBe(true);
    expect(slotGridSrc.includes('<MotionTransitionStage')).toBe(true);
    expect(slotGridSrc.includes('Morning')).toBe(true);
    expect(slotGridSrc.includes('Afternoon')).toBe(true);
    expect(slotGridSrc.includes('Evening')).toBe(true);
    expect(slotGridSrc.includes('Fastest Option')).toBe(true);
    expect(slotGridSrc.includes('useClinicalEmpathyTheme')).toBe(false);
  });

  test('5. Step 3 (Review & Confirm): uses @ui Input, building icons, normalized provider name, DOM aria-checked, and strips fake timer & guarantees', () => {
    const reviewStepSrc = readAppFile('components/booking/BookingReviewStep.tsx');
    const summaryCardSrc = readAppFile('components/booking/BookingReviewSummaryCard.tsx');
    const costCardSrc = readAppFile('components/booking/BookingCostBreakdownCard.tsx');

    expect(reviewStepSrc.includes('<Input')).toBe(true);
    expect(reviewStepSrc.includes('label="Reason for Visit"')).toBe(true);
    expect(reviewStepSrc.includes('onChangeReasonForVisit')).toBe(true);
    expect(reviewStepSrc.includes('Appointment reminders')).toBe(true);
    expect(reviewStepSrc.includes("'aria-checked': sendReminders")).toBe(true);
    expect(reviewStepSrc.includes('Slot reserved for')).toBe(false);
    expect(reviewStepSrc.includes('setInterval')).toBe(false);
    expect(reviewStepSrc.includes('Clinic EZ Guarantees')).toBe(false);
    expect(reviewStepSrc.includes('Apple/Google Wallet')).toBe(false);
    expect(reviewStepSrc.includes('SMS')).toBe(false);
    expect(reviewStepSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    expect(summaryCardSrc.includes('Schedule &amp; Mode')).toBe(true);
    expect(summaryCardSrc.includes('calendarCheck')).toBe(false);
    expect(summaryCardSrc.includes('navigation')).toBe(true);
    expect(summaryCardSrc.includes("'building'")).toBe(true);
    expect(summaryCardSrc.includes("'location'")).toBe(false);
    expect(summaryCardSrc.includes('formatDoctorDisplayName(')).toBe(true);
    expect(summaryCardSrc.includes('useClinicalEmpathyTheme')).toBe(false);

    expect(costCardSrc.includes('Estimated Cost Breakdown')).toBe(true);
    expect(costCardSrc.includes('Total Patient Responsibility')).toBe(true);
    expect(costCardSrc.includes('formatDoctorDisplayName(')).toBe(true);
    expect(costCardSrc.includes('useClinicalEmpathyTheme')).toBe(false);
  });

  test('6. Step 4 (Confirmation): renders clean @ui hero, copyable reference with toast feedback, and strips hardcoded pre-visit checklist', () => {
    const confirmStepSrc = readAppFile('components/booking/BookingConfirmationStep.tsx');
    const headerSrc = readAppFile('components/booking/BookingSeamlessHeader.tsx');
    expect(headerSrc.includes('Booking Submitted')).toBe(true);
    expect(confirmStepSrc.includes('Pending Clinic Confirmation')).toBe(true);
    expect(confirmStepSrc.includes('Appointment Request Sent!')).toBe(true);
    expect(confirmStepSrc.includes('Booking Confirmed')).toBe(false);
    expect(confirmStepSrc.includes('via SMS')).toBe(false);
    expect(confirmStepSrc.includes('Booking Ref')).toBe(true);
    expect(confirmStepSrc.includes('Copied')).toBe(true);
    expect(confirmStepSrc.includes('setStringAsync')).toBe(true);
    expect(confirmStepSrc.includes('Before Your Visit')).toBe(false);
    expect(confirmStepSrc.includes('No Fasting Required')).toBe(false);
    expect(confirmStepSrc.includes('STEP 3 OF 3 • COMPLETED')).toBe(false);
    expect(confirmStepSrc.includes('View in My Appointments')).toBe(true);
    expect(confirmStepSrc.includes('Back to Home')).toBe(true);
    expect(confirmStepSrc.includes('useClinicalEmpathyTheme')).toBe(false);
  });

  test('7. Dedicated Screen Integration, Modular Hook & Zero Mock Data: configures shared flow hook, @ui motion/overscroll rules, and purges fake placeholders', () => {
    const webFrameSrc = readAppFile('components/layout/WebAppFrame.web.tsx');
    expect(webFrameSrc.includes("'BookingDraftScreen'")).toBe(true);
    expect(webFrameSrc.includes('{isWorkstation ? (')).toBe(true);
    expect(webFrameSrc.includes('DEDICATED_FULLSCREEN_SCREENS')).toBe(false);

    const mainStackSrc = readAppFile('navigation/navigators/MainStack.tsx');
    const bookingRouteSection = mainStackSrc.slice(
      mainStackSrc.indexOf('BookingDraftScreen:'),
      mainStackSrc.indexOf('AppointmentDetailScreen:'),
    );
    expect(bookingRouteSection.includes("presentation: 'formSheet'")).toBe(false);
    expect(bookingRouteSection.includes('headerShown: false')).toBe(true);

    const screenNativeSrc = readAppFile('navigation/screens/BookingDraft.screen.tsx');
    const screenWebSrc = readAppFile('navigation/screens/BookingDraft.screen.web.tsx');
    const flowHookSrc = readAppFile('components/booking/useBookingFlow.ts');
    const flowContentSrc = readAppFile('components/booking/BookingFlowContent.tsx');

    for (const src of [screenNativeSrc, screenWebSrc]) {
      expect(src.includes('<BookingSeamlessHeader')).toBe(true);
      expect(src.includes('<BookingStickyFooter')).toBe(true);
      expect(src.includes('<BookingFlowContent')).toBe(true);
      expect(src.includes('<HomeOfflinePillBanner')).toBe(true);
      expect(src.includes('useBookingFlow(')).toBe(true);
      expect(src.includes('overScrollMode="never"')).toBe(true);
      expect(src.includes('bounces={false}')).toBe(true);
      expect(src.includes('NO_OP')).toBe(false);
      expect(src.includes('useClinicalEmpathyTheme')).toBe(false);
    }

    const loaderSrc = readAppFile('components/booking/bookingCatalogLoader.ts');

    expect(flowHookSrc.includes('formatDoctorDisplayName(')).toBe(true);
    expect(flowHookSrc.includes('getTokenRef')).toBe(true);
    expect(flowHookSrc.includes('hasLoadedCatalogRef')).toBe(true);
    expect(loaderSrc.includes('sortBookingDoctors(')).toBe(true);
    expect(loaderSrc.includes('queryDirectorySearchCatalog')).toBe(true);
    expect(flowHookSrc.includes('createBookingDraftOnline')).toBe(true);
    expect(flowHookSrc.includes('submitBookingDraftOnline')).toBe(true);
    expect(flowHookSrc.includes('saveBookingDraft')).toBe(true);
    expect(flowHookSrc.includes('checkedSlotCountsByDate')).toBe(true);
    expect(flowHookSrc.includes('AppointmentsTab')).toBe(false);
    expect(flowHookSrc.includes("'AppointmentsScreen'")).toBe(true);
    expect(flowHookSrc.includes("'HomeScreen'")).toBe(true);
    expect(flowHookSrc.includes('Booking Assistance')).toBe(false);
    expect(flowHookSrc.includes('Booking Notice')).toBe(false);
    expect(flowHookSrc.includes('Math.random()')).toBe(false);

    expect(flowContentSrc.includes('MotionTransitionStage')).toBe(true);
    expect(flowContentSrc.includes("'ClinicDetailsScreen'")).toBe(true);
    expect(flowContentSrc.includes("'ExploreClinicsScreen'")).toBe(true);

    // Keyboard avoidance & safe insets on native
    expect(screenNativeSrc.includes('useKeyboardVisible')).toBe(true);
    expect(screenNativeSrc.includes('isKeyboardVisible')).toBe(true);

    // Zero hardcoded booking mock data across screens & components
    const forbiddenBookingMocks = [
      'Blue Shield PPO',
      '450 Elm Blvd',
      'Medical District, Metro City',
      'Diagnostic 12-Lead ECG',
      '₱180.00',
      'EZ-84920',
      '128 reviews',
      'Health Parkway',
      'Clinic Suite',
      'Routine Cardiology Follow-up',
      'Ste 320',
      'Open Now • Walk-ins Welcome',
      'No Fasting Required',
    ];
    const bookingFiles = [
      'navigation/screens/BookingDraft.screen.tsx',
      'navigation/screens/BookingDraft.screen.web.tsx',
      'components/booking/bookingUtils.ts',
      'components/booking/useBookingFlow.ts',
      'components/booking/BookingFlowContent.tsx',
      'components/booking/BookingSeamlessHeader.tsx',
      'components/booking/BookingStickyFooter.tsx',
      'components/booking/BookingStepIndicator.tsx',
      'components/booking/BookingDoctorCard.tsx',
      'components/booking/BookingFacilityCard.tsx',
      'components/booking/BookingLocationStep.tsx',
      'components/booking/BookingDoctorStep.tsx',
      'components/booking/BookingSelectedDoctorCard.tsx',
      'components/booking/BookingDateStrip.tsx',
      'components/booking/BookingSlotGrid.tsx',
      'components/booking/BookingSlotStep.tsx',
      'components/booking/BookingReviewSummaryCard.tsx',
      'components/booking/BookingCostBreakdownCard.tsx',
      'components/booking/BookingQuotaBanner.tsx',
      'components/booking/BookingReviewStep.tsx',
      'components/booking/BookingConfirmationStep.tsx',
    ];
    for (const file of bookingFiles) {
      const content = readAppFile(file);
      for (const forbidden of forbiddenBookingMocks) {
        expect(content.includes(forbidden)).toBe(false);
      }
    }
  });

  test('8. Header & Routing: Appointments screens use seamless scroll-animated HomeHeader, exempt outer headers, and wire NotificationScreen/BookingDraftScreen', () => {
    const webFrameSrc = readAppFile('components/layout/WebAppFrame.web.tsx');
    expect(webFrameSrc.includes("headerInfo.tabKey !== 'AppointmentsScreen'")).toBe(true);
    expect(webFrameSrc.includes("'AppointmentDetailScreen'")).toBe(true);
    expect(webFrameSrc.includes("'BookingDraftScreen'")).toBe(true);

    const apptsStackSrc = readAppFile('navigation/navigators/AppointmentsStack.tsx');
    expect(apptsStackSrc.includes('headerShown: false')).toBe(true);

    const mainStackSrc = readAppFile('navigation/navigators/MainStack.tsx');
    expect(mainStackSrc.includes('AppointmentDetailScreen')).toBe(true);

    for (const screenPath of [
      'navigation/screens/Appointments.screen.tsx',
      'navigation/screens/Appointments.screen.web.tsx',
    ]) {
      const src = readAppFile(screenPath);
      expect(src.includes('<HomeHeader')).toBe(true);
      expect(src.includes('Animated.ScrollView')).toBe(true);
      expect(src.includes('Animated.event')).toBe(true);
      expect(src.includes('title="Appointments"')).toBe(true);
      expect(src.includes('subtitle="Scheduled visits across open network"')).toBe(true);
      expect(src.includes('alwaysShowTitle={false}')).toBe(true);
      expect(src.includes("navigateToMainRoute('NotificationScreen')")).toBe(true);
      expect(src.includes("navigateToMainRoute('NotificationsScreen')")).toBe(false);
      expect(src.includes("navigateToMainRoute('ProfileScreen')")).toBe(true);
      expect(src.includes("navigateToMainRoute('BookingDraftScreen')")).toBe(true);
      expect(src.includes('<HomeOfflinePillBanner')).toBe(true);
      expect(src.includes('isOnline={isOnline}')).toBe(true);
    }

    const apptsWebSrc = readAppFile('navigation/screens/Appointments.screen.web.tsx');
    expect(apptsWebSrc.includes('!isWorkstation')).toBe(true);
    expect(apptsWebSrc.includes('showAccountActions={!isWorkstation}')).toBe(true);
  });

  test('9. Wired Controls & Consistent UI Primitives: cards/screens use @ui primitives, active rings, clean headings, and omit unbacked clinical prep copy', () => {
    const filterChipSrc = readAppFile('components/ui/FilterChipBar.tsx');
    expect(filterChipSrc.includes("'aria-selected': isActive")).toBe(true);
    expect(filterChipSrc.includes('boxShadow')).toBe(true);

    const upcomingCardSrc = readAppFile('components/appointments/UpcomingAppointmentCard.tsx');
    expect(upcomingCardSrc.includes('onPrepGuidePress')).toBe(false);
    expect(upcomingCardSrc.includes('stopPropagation?.()')).toBe(true);
    expect(upcomingCardSrc.includes('useAppTheme')).toBe(true);
    expect(upcomingCardSrc.includes('ThemedText')).toBe(true);
    expect(upcomingCardSrc.includes('Button')).toBe(true);
    expect(upcomingCardSrc.includes('SquircleThumb')).toBe(true);
    expect(upcomingCardSrc.includes('name="building"')).toBe(true);
    expect(upcomingCardSrc.includes("'location'")).toBe(false);

    const pastCardSrc = readAppFile('components/appointments/PastAppointmentCard.tsx');
    expect(pastCardSrc.includes('stopPropagation?.()')).toBe(true);
    expect(pastCardSrc.includes('SquircleThumb')).toBe(true);
    expect(pastCardSrc.includes('useAppTheme')).toBe(true);
    expect(pastCardSrc.includes('Button')).toBe(true);

    const emptyViewSrc = readAppFile('components/appointments/EmptyAppointmentsView.tsx');
    expect(emptyViewSrc.includes('onQuickConnectPress ?')).toBe(true);
    expect(emptyViewSrc.includes('onQuickConnectPress ?? (() => {})')).toBe(false);
    expect(emptyViewSrc.includes('SquircleThumb')).toBe(true);
    expect(emptyViewSrc.includes('<EmptyState')).toBe(true);
    expect(emptyViewSrc.includes('MotionCardEnter')).toBe(true);

    const filterBarSrc = readAppFile('components/appointments/AppointmentsFilterBar.tsx');
    expect(filterBarSrc.includes('onFilterSlidersPress ?')).toBe(true);
    expect(filterBarSrc.includes('onFilterSlidersPress ?? (() => {})')).toBe(false);
    expect(filterBarSrc.includes('SearchBar')).toBe(true);
    expect(filterBarSrc.includes('FilterChipBar')).toBe(true);
    expect(filterBarSrc.includes("key: 'drafts'")).toBe(true);
    expect(filterBarSrc.includes("label: 'Drafts'")).toBe(true);
    expect(filterBarSrc.includes("'Waitlist'")).toBe(false);

    for (const screenPath of [
      'navigation/screens/Appointments.screen.tsx',
      'navigation/screens/Appointments.screen.web.tsx',
    ]) {
      const src = readAppFile(screenPath);
      expect(src.includes("buttonLabel: 'Book Virtual'")).toBe(true);
      expect(src.includes('onPress: () => {}')).toBe(false);
      expect(src.includes('formatDoctorDisplayName(')).toBe(true);
      expect(src.includes('VisitPrepGuideModal')).toBe(false);
      expect(src.includes('onPrepGuidePress')).toBe(false);
      expect(src.includes('overScrollMode="never"')).toBe(true);
      expect(src.includes('bounces={false}')).toBe(true);
      expect(src.includes('MotionTransitionStage')).toBe(true);
      expect(src.includes('MotionCardEnter')).toBe(true);
      expect(src.includes('onQuickConnectPress')).toBe(false);
      expect(src.includes('clinicId: item.clinic.id')).toBe(true);
      expect(src.includes('currentScheduledAt: item.scheduledAt')).toBe(true);
      expect(src.includes('drafts: drafts.length')).toBe(true);
      expect(src.includes("activeTab === 'drafts'")).toBe(true);
    }

    const detailSrc = readAppFile('navigation/screens/appointments/AppointmentDetail.screen.tsx');
    expect(detailSrc.includes('CollapsibleHeader')).toBe(true);
    expect(detailSrc.includes('useAppTheme')).toBe(true);
    expect(detailSrc.includes('DigitalClinicPassCard')).toBe(false);
    expect(detailSrc.includes('handleShareAppointment')).toBe(true);
    expect(detailSrc.includes('handleAddToCalendar')).toBe(true);
    expect(detailSrc.includes('BEGIN:VCALENDAR')).toBe(true);
    expect(detailSrc.includes('clinicPhone ?')).toBe(true);
    expect(detailSrc.includes('clinicPhone ? handleCallClinic : () => {}')).toBe(false);
    expect(detailSrc.includes('isCheckInWindowOpen')).toBe(false);
    expect(detailSrc.includes('RefreshControl')).toBe(true);
    expect(detailSrc.includes('providerData: item.provider')).toBe(false);
    expect(detailSrc.includes('id: item.provider.id')).toBe(true);
    expect(detailSrc.includes('buildVisitPrepGuide')).toBe(false);
    expect(detailSrc.includes('Pre-Visit Checklist')).toBe(false);
    expect(detailSrc.includes('Pay at Clinic Reception')).toBe(false);
    expect(detailSrc.includes('Standard Visit')).toBe(false);
    expect(detailSrc.includes('overScrollMode="never"')).toBe(true);

    const passCardSrc = readAppFile('components/appointments/DigitalClinicPassCard.tsx');
    expect(passCardSrc.includes('onTapEnlarge ?')).toBe(true);
    expect(passCardSrc.includes('onTapEnlarge ?? (() => {})')).toBe(false);
    expect(passCardSrc.includes('isCheckInEnabled')).toBe(true);
    expect(passCardSrc.includes('DIGITAL CLINIC PASS')).toBe(false);
    expect(passCardSrc.includes('Express Kiosk Pass')).toBe(false);
    expect(passCardSrc.includes('Touchless Check-in')).toBe(false);
  });

  test('9b. Responsive Join Dialogs & WeeklyDatePicker Month Synchronization', () => {
    const responsiveModalSrc = readAppFile('components/ui/ResponsiveModal.tsx');
    expect(responsiveModalSrc.includes('useBreakpoint')).toBe(true);
    expect(responsiveModalSrc.includes("alignItems: 'flex-start'")).toBe(true);
    expect(responsiveModalSrc.includes('ResponsiveModalActions')).toBe(true);
    expect(responsiveModalSrc.includes('ConsentToggleRow')).toBe(true);

    const clinicSectionsSrc = readAppFile('components/clinics/ClinicDetailSections.tsx');
    expect(clinicSectionsSrc.includes('<ResponsiveModal')).toBe(true);
    expect(clinicSectionsSrc.includes('<ConsentToggleRow')).toBe(true);
    expect(clinicSectionsSrc.includes('clinicLogoUrl')).toBe(false);

    const orgSectionsSrc = readAppFile('components/organizations/OrganizationDetailSections.tsx');
    expect(orgSectionsSrc.includes('<ResponsiveModal')).toBe(true);
    expect(orgSectionsSrc.includes('<ConsentToggleRow')).toBe(true);
    expect(orgSectionsSrc.includes('organizationLogoUrl')).toBe(false);

    const joinCodeModalSrc = readAppFile('components/clinics/ClinicJoinCodeModal.tsx');
    expect(joinCodeModalSrc.includes('<ResponsiveModal')).toBe(true);

    const pickerSrc = readAppFile('components/appointments/WeeklyDatePicker.tsx');
    expect(pickerSrc.includes('Math.floor(viewableItems.length / 2)')).toBe(true);
    expect(pickerSrc.includes('viewableItems[0].item.date')).toBe(false);
  });

  test('10. Zero Mock Data: purges hardcoded demo clinical strings across all appointment screens and components', () => {
    const forbiddenMocks = [
      'Fellow ACC',
      'BlueCross BlueShield',
      'Lisinopril',
      'Room 304',
      'Bay Terminal',
      '0281234567',
      '128 verified reviews',
      'Garage B',
      '$25.00',
      'Medical Arts Wing',
      '1.2 miles away',
      'Deductible Met',
      'Ready at 10:15 AM',
    ];

    const filesToSweep = [
      'navigation/screens/Appointments.screen.tsx',
      'navigation/screens/Appointments.screen.web.tsx',
      'navigation/screens/appointments/AppointmentDetail.screen.tsx',
      'components/appointments/UpcomingAppointmentCard.tsx',
      'components/appointments/PastAppointmentCard.tsx',
      'components/appointments/EmptyAppointmentsView.tsx',
      'components/appointments/DigitalClinicPassCard.tsx',
    ];

    for (const file of filesToSweep) {
      const content = readAppFile(file);
      for (const forbidden of forbiddenMocks) {
        expect(content.includes(forbidden)).toBe(false);
      }
    }
  });

  test('11. Multi-Clinic Affiliations, Provider Attribution (providerId/providerName), and Booking Paused Blocking', () => {
    const bookingApiSrc = readAppFile('services/api/bookingApi.ts');
    const discoverySrc = readAppFile('services/discovery/discoveryService.ts');
    expect(bookingApiSrc.includes('providerId?: string | null')).toBe(true);
    expect(bookingApiSrc.includes('providerName?: string | null')).toBe(true);
    expect(discoverySrc.includes('providerId?: string | null')).toBe(true);
    expect(discoverySrc.includes('providerName?: string | null')).toBe(true);

    const flowHookSrc = readAppFile('components/booking/useBookingFlow.ts');
    expect(flowHookSrc.includes('providerId: selectedDoctor.id')).toBe(true);
    expect(flowHookSrc.includes('providerName: selectedDoctor.name')).toBe(true);
    expect(flowHookSrc.includes('if (isBookingPaused)')).toBe(true);
    expect(flowHookSrc.includes('handleSelectClinic')).toBe(true);

    for (const screenPath of [
      'navigation/screens/BookingDraft.screen.tsx',
      'navigation/screens/BookingDraft.screen.web.tsx',
    ]) {
      const src = readAppFile(screenPath);
      expect(src.includes('useBookingFlow(')).toBe(true);
    }

    const doctorCardSrc = readAppFile('components/booking/BookingDoctorCard.tsx');
    const selectedDocCardSrc = readAppFile('components/booking/BookingSelectedDoctorCard.tsx');
    const slotStepSrc = readAppFile('components/booking/BookingSlotStep.tsx');
    const slotGridSrc = readAppFile('components/booking/BookingSlotGrid.tsx');
    const reviewStepSrc = readAppFile('components/booking/BookingReviewStep.tsx');
    const footerSrc = readAppFile('components/booking/BookingStickyFooter.tsx');
    expect(doctorCardSrc.includes('Booking Paused')).toBe(true);
    expect(doctorCardSrc.includes('Clinic locations')).toBe(true);
    expect(selectedDocCardSrc.includes('Booking Paused')).toBe(true);
    expect(slotStepSrc.includes('isBookingPaused')).toBe(true);
    expect(slotGridSrc.includes('disabled={isBookingPaused}')).toBe(true);
    expect(reviewStepSrc.includes('Booking Paused')).toBe(true);
    expect(footerSrc.includes('Booking Paused')).toBe(true);
    expect(footerSrc.includes('disabled: isSubmitting || bookingPaused')).toBe(true);

    const multiClinicDoctor = practitionerProfileToDoctorDto({
      id: 'prac-1',
      practitionerId: 'prac-1',
      name: 'Dr. Maria Santos',
      firstName: 'Maria',
      lastName: 'Santos',
      role: 'Doctor',
      primarySpecialty: 'Internal Medicine',
      bio: null,
      avatarUrl: null,
      displayPrcLicenseNo: '0012345',
      prcExpiryDate: null,
      verificationLevel: 'Verified',
      isVerified: true,
      verifiedAtUtc: null,
      affiliations: [
        {
          clinicId: 'clinic-paused',
          clinicName: 'Paused Satellite Clinic',
          clinicAddress: '1 Paused Ave',
          supportsAppointments: false,
          localSpecialty: 'General Medicine',
          nextAvailableAt: null,
          nextAvailableLabel: 'Booking Paused',
          availabilities: [],
          providerId: 'prov-paused',
        },
        {
          clinicId: 'clinic-open',
          clinicName: 'Active Heart Center',
          clinicAddress: '2 Open Blvd',
          supportsAppointments: true,
          localSpecialty: 'Cardiology',
          nextAvailableAt: '2026-11-19T09:00:00.000Z',
          nextAvailableLabel: 'Tomorrow, 9:00 AM',
          availabilities: [{ dayOfWeek: 'Thursday', startTime: '09:00', endTime: '17:00' }],
          providerId: 'prov-open',
        },
      ],
    });
    expect(multiClinicDoctor).not.toBeNull();

    // Default affiliation prefers bookable clinic
    const defaultAff = resolveDefaultAffiliation(multiClinicDoctor!);
    expect(defaultAff?.clinicId).toBe('clinic-open');
    expect(defaultAff?.providerId).toBe('prov-open');
    const activeDoc = applyDoctorAffiliation(multiClinicDoctor!, defaultAff);
    expect(activeDoc.id).toBe('prov-open');
    expect(activeDoc.specialty).toBe('Cardiology');
    expect(isDirectoryBookingPaused(activeDoc, null)).toBe(false);

    // Selecting paused affiliation blocks booking
    const pausedAff = resolveDefaultAffiliation(multiClinicDoctor!, 'clinic-paused');
    const pausedDoc = applyDoctorAffiliation(multiClinicDoctor!, pausedAff);
    expect(pausedDoc.id).toBe('prov-paused');
    expect(pausedDoc.clinicSupportsAppointments).toBe(false);
    expect(isDirectoryBookingPaused(pausedDoc, null)).toBe(true);
  });

  test('12. Date Strip Availability Dot: reflects weekly schedule availability, live selected-day slots, and booking pause state', () => {
    const weekdaySet = resolveAvailableDaysOfWeek([
      { dayOfWeek: 'Monday', startTime: '09:00', endTime: '17:00' },
      { dayOfWeek: 2, startTime: '09:00', endTime: '17:00' },
      { dayOfWeek: 'Wed', startTime: '09:00', endTime: '17:00' },
      { dayOfWeek: '4', startTime: '09:00', endTime: '17:00' },
      { dayOfWeek: 'Friday', startTime: '09:00', endTime: '17:00' },
    ]);

    expect(Array.from(weekdaySet).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(resolveAvailableDaysOfWeek([]).size).toBe(0);
    expect(resolveAvailableDaysOfWeek(null).size).toBe(0);

    // 2026-11-23 is Monday, 2026-11-28 is Saturday, 2026-11-29 is Sunday
    const monday = new Date(2026, 10, 23);
    const saturday = new Date(2026, 10, 28);
    const sunday = new Date(2026, 10, 29);

    // Unselected scheduled weekday shows dot; off-duty weekend days do not
    expect(
      hasDateStripAvailability({
        day: monday,
        isSelected: false,
        isBookingPaused: false,
        isLoadingSlots: false,
        openSlotsCount: 0,
        availableDaysOfWeek: weekdaySet,
      }),
    ).toBe(true);
    expect(
      hasDateStripAvailability({
        day: saturday,
        isSelected: false,
        isBookingPaused: false,
        isLoadingSlots: false,
        openSlotsCount: 0,
        availableDaysOfWeek: weekdaySet,
      }),
    ).toBe(false);
    expect(
      hasDateStripAvailability({
        day: sunday,
        isSelected: false,
        isBookingPaused: false,
        isLoadingSlots: false,
        openSlotsCount: 0,
        availableDaysOfWeek: weekdaySet,
      }),
    ).toBe(false);

    // Selected weekday with 0 open slots (fully booked) hides dot once loaded
    expect(
      hasDateStripAvailability({
        day: monday,
        isSelected: true,
        isBookingPaused: false,
        isLoadingSlots: false,
        openSlotsCount: 0,
        availableDaysOfWeek: weekdaySet,
      }),
    ).toBe(false);
    expect(
      hasDateStripAvailability({
        day: monday,
        isSelected: true,
        isBookingPaused: false,
        isLoadingSlots: false,
        openSlotsCount: 4,
        availableDaysOfWeek: weekdaySet,
      }),
    ).toBe(true);

    // Booking paused hides dots on all days
    expect(
      hasDateStripAvailability({
        day: monday,
        isSelected: true,
        isBookingPaused: true,
        isLoadingSlots: false,
        openSlotsCount: 4,
        availableDaysOfWeek: weekdaySet,
      }),
    ).toBe(false);

    // Checked date with 0 open slots keeps dot hidden even when another day is selected
    const checkedZero = new Map<string, number>([['2026-11-23', 0]]);
    expect(
      hasDateStripAvailability({
        day: monday,
        dateKey: '2026-11-23',
        isSelected: false,
        isBookingPaused: false,
        isLoadingSlots: false,
        openSlotsCount: 4,
        availableDaysOfWeek: weekdaySet,
        checkedSlotCountsByDate: checkedZero,
      }),
    ).toBe(false);
  });
});
