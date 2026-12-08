import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import type { DirectoryClinicDto } from '../services/api/homeApi';
import {
  clinicMatchesLocationFilter,
  DEFAULT_SEARCH_RADIUS_KM,
  formatCoordinatesLabel,
  formatDistanceLabel,
  haversineDistanceMeters,
  MAX_SEARCH_RADIUS_KM,
  MIN_SEARCH_RADIUS_KM,
  parseCoordinatesInput,
  radiusKmToSliderValue,
  resolveClinicCoordinates,
  resolveClinicDistanceKm,
  resolveClinicDistanceMeters,
  SEARCH_RADIUS_ANY_SLIDER_VALUE,
  SEARCH_RADIUS_OPTIONS,
  sliderValueToRadiusKm,
  sortClinicsByDistance,
} from '../components/booking/bookingLocationUtils';

const APP_ROOT = path.resolve(import.meta.dir, '..');
const readAppFile = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

function makeClinic(
  id: string,
  name: string,
  address: string,
  coords?: { latitude: number; longitude: number },
): DirectoryClinicDto {
  return {
    id,
    name,
    primarySpecialty: 'Family Medicine',
    description: null,
    address,
    latitude: coords?.latitude ?? null,
    longitude: coords?.longitude ?? null,
    logoUrl: null,
    coverImageUrl: null,
    operatingHours: 'Mon-Sat 08:00 - 17:00',
    openStatusLabel: 'Open Today',
    isOpenNow: true,
    supportsAppointments: true,
    isPublic: true,
    isGated: false,
    isUnlocked: true,
    activeMemberCount: 1,
    nextAvailableAt: null,
    nextAvailableLabel: null,
    tags: [],
    isClinicOnline: true,
  };
}

describe('Booking Location Filter, Double-Border Removal, Appointment Detail & Reschedule Overhaul', () => {
  test('1. bookingLocationUtils resolves coordinates, distances, sorting & radar coverage radius accurately', () => {
    const manoloOrigin = { lat: 8.3678, lng: 124.8663 };
    const clinics = [
      makeClinic('c-makati', 'Makati Multi-Specialty', 'Ayala Ave., Makati, Metro Manila', {
        latitude: 14.5547,
        longitude: 121.0244,
      }),
      makeClinic('c-near', 'Metro Multi-Specialty Clinic', 'Tankulan, Manolo Fortich, Bukidnon', {
        latitude: 8.403071,
        longitude: 124.889016,
      }),
      makeClinic('c-cdo', 'Cagayan de Oro Family Health', 'Cagayan de Oro City, Misamis Oriental', {
        latitude: 8.4542,
        longitude: 124.6319,
      }),
      makeClinic('c-unpinned', 'Unpinned Partner Clinic', 'Malaybalay, Bukidnon'),
    ];

    expect(DEFAULT_SEARCH_RADIUS_KM).toBe(50);
    expect(MIN_SEARCH_RADIUS_KM).toBe(5);
    expect(MAX_SEARCH_RADIUS_KM).toBe(100);
    expect(SEARCH_RADIUS_ANY_SLIDER_VALUE).toBe(105);
    expect(SEARCH_RADIUS_OPTIONS.map((o) => o.value)).toEqual([5, 10, 25, 50, 100, null]);
    expect(radiusKmToSliderValue(5)).toBe(5);
    expect(radiusKmToSliderValue(50)).toBe(50);
    expect(radiusKmToSliderValue(100)).toBe(100);
    expect(radiusKmToSliderValue(null)).toBe(105);
    expect(sliderValueToRadiusKm(5)).toBe(5);
    expect(sliderValueToRadiusKm(50)).toBe(50);
    expect(sliderValueToRadiusKm(100)).toBe(100);
    expect(sliderValueToRadiusKm(105)).toBeNull();

    // Radar coverage filtering relative to Manolo Fortich (~4.6 km to c-near, ~27.5 km to c-cdo, ~792 km to c-makati)
    expect(
      clinics
        .filter((c) =>
          clinicMatchesLocationFilter(c, {
            mode: 'place',
            label: 'Manolo Fortich, Bukidnon',
            shortLabel: 'Manolo Fortich',
            coords: manoloOrigin,
            radiusKm: 5,
          }),
        )
        .map((c) => c.id),
    ).toEqual(['c-near']);

    expect(
      clinics
        .filter((c) =>
          clinicMatchesLocationFilter(c, {
            mode: 'place',
            label: 'Manolo Fortich, Bukidnon',
            shortLabel: 'Manolo Fortich',
            coords: manoloOrigin,
            radiusKm: 50,
          }),
        )
        .map((c) => c.id),
    ).toEqual(['c-near', 'c-cdo']);

    expect(
      clinics.filter((c) =>
        clinicMatchesLocationFilter(c, {
          mode: 'place',
          label: 'Manolo Fortich, Bukidnon',
          shortLabel: 'Manolo Fortich',
          coords: manoloOrigin,
          radiusKm: null,
        }),
      ).length,
    ).toBe(4);
    expect(clinics.filter((c) => clinicMatchesLocationFilter(c, { mode: 'all' })).length).toBe(4);

    // Coordinate input parser, clinic coordinates, and distance estimator
    expect(parseCoordinatesInput('8.4542, 124.6319')).toEqual({ lat: 8.4542, lng: 124.6319 });
    expect(parseCoordinatesInput('91, 124')).toBeNull();
    expect(parseCoordinatesInput('Cagayan de Oro')).toBeNull();
    expect(formatCoordinatesLabel(8.4542, 124.6319)).toBe('8.4542° N, 124.6319° E');
    expect(resolveClinicCoordinates(clinics[2])).toEqual({ lat: 8.4542, lng: 124.6319 });
    expect(resolveClinicCoordinates(clinics[3])).toBeNull();
    expect(resolveClinicDistanceKm(clinics[2], { lat: 8.4542, lng: 124.6319 })).toBe(0);
    expect(resolveClinicDistanceKm(clinics[0], null)).toBeNull();

    // Distance-based clinic sorting (Nearest vs Farthest) keeps unpinned clinics last
    const nearestClinics = sortClinicsByDistance(clinics, 'nearest', manoloOrigin);
    expect(nearestClinics.map((c) => c.id)).toEqual(['c-near', 'c-cdo', 'c-makati', 'c-unpinned']);
    const farthestClinics = sortClinicsByDistance(clinics, 'farthest', manoloOrigin);
    expect(farthestClinics.map((c) => c.id)).toEqual(['c-makati', 'c-cdo', 'c-near', 'c-unpinned']);
  });

  test('2. Step 1 & Step 2 apply icon-only SearchBar location button, Nearest/Farthest sort, Offline badge, ring padding, and No Preference card restyle', () => {
    const locSrc = readAppFile('components/booking/BookingLocationStep.tsx');
    const modalSrc = readAppFile('components/booking/BookingLocationPickerModal.tsx');
    const utilsSrc = readAppFile('components/booking/bookingLocationUtils.ts');
    const docCardSrc = readAppFile('components/booking/BookingDoctorCard.tsx');
    const docStepSrc = readAppFile('components/booking/BookingDoctorStep.tsx');
    const facilityCardSrc = readAppFile('components/booking/BookingFacilityCard.tsx');

    // No s.focused solid outline box inside cards
    expect(locSrc).not.toContain('outlineStyle: \'solid\'');
    expect(docCardSrc).not.toContain('outlineStyle: \'solid\'');
    expect(docStepSrc).not.toContain('outlineStyle: \'solid\'');
    expect(locSrc).toContain('outlineStyle: \'none\'');

    // Zero synthesized SVG map elements or mapX/mapY positioning
    expect(modalSrc).not.toContain('react-native-svg');
    expect(modalSrc).not.toContain('<Svg');
    expect(modalSrc).not.toContain('Interactive Network Hub Map');
    expect(modalSrc).not.toContain('mapX');
    expect(modalSrc).not.toContain('mapY');
    expect(utilsSrc).not.toContain('mapX');
    expect(utilsSrc).not.toContain('mapY');
    expect(modalSrc).toContain('parseCoordinatesInput');
    expect(modalSrc).toContain('locationService');
    expect(modalSrc).toContain('SEARCH RADIUS');
    expect(modalSrc).toContain("{currentFilter.mode !== 'all' ? (");
    expect(modalSrc).toContain('booking-location-radius-section');
    expect(modalSrc).toContain('booking-radius-slider');
    expect(modalSrc).toContain('sliderValueToRadiusKm');
    expect(modalSrc).not.toContain('QUICK AREAS');
    expect(modalSrc).not.toContain('NEAREST LOCATIONS');
    expect(modalSrc).not.toContain('PHILIPPINE_LOCATION_AREAS');
    expect(utilsSrc).not.toContain('PHILIPPINE_LOCATION_AREAS');
    expect(utilsSrc).not.toContain('DEFAULT_REFERENCE_COORDS');

    // Pure Facility-First UI & comment refinements
    expect(locSrc).not.toContain('By Clinic');
    expect(locSrc).not.toContain('By Doctor');
    expect(locSrc).not.toContain('browseMode');
    expect(locSrc).not.toContain('BookingDoctorCard');
    expect(locSrc).not.toContain('filteredDoctors');
    expect(locSrc).not.toContain('Area & Map Filter');
    expect(locSrc).not.toContain('Any Provider Option');
    expect(locSrc).not.toContain('Select clinic to view providers');
    expect(locSrc).not.toContain('icon="cloudOff"');
    expect(locSrc).toContain('label="Offline"');
    expect(locSrc).toContain('Sort: Nearest');
    expect(locSrc).toContain('Sort: Farthest');
    expect(locSrc).toContain('rightSlot={searchLocationSlot}');
    expect(locSrc).toContain('paddingHorizontal: ringClearance');
    expect(locSrc).toContain('Select Facility');
    expect(locSrc).toContain('booking-location-filter-trigger');
    expect(locSrc).toContain('BookingLocationPickerModal');
    expect(locSrc).toContain('booking-facility-providers-preview');
    expect(locSrc).toContain('Available Providers');
    expect(locSrc).toContain('You will select your provider in Step 2.');

    // Step 2 Any Available Provider card omits redundant No Preference badge
    expect(docStepSrc).toContain('Any Available Provider');
    expect(docStepSrc).not.toContain('label="No Preference"');
    expect(docStepSrc).toContain("isClinicAssigned ? 'solid' : 'dashed'");

    // Facility card no longer middle-truncates full clinic names into ellipsis soup
    expect(facilityCardSrc).not.toContain('FACILITY_TITLE_MAX_CHARS');
    expect(facilityCardSrc).toContain('numberOfLines={2}');
  });

  test('3. Icon alias & CollapsibleHeader transparency fixes plus AppointmentDetailScreen sectional layout & fixed footer', () => {
    const iconSrc = readAppFile('components/ui/Icon.tsx');
    const headerSrc = readAppFile('components/ui/CollapsibleHeader.tsx');
    const detailSrc = readAppFile('navigation/screens/appointments/AppointmentDetail.screen.tsx');

    const upcomingCardSrc = readAppFile('components/appointments/UpcomingAppointmentCard.tsx');
    const slotGridSrc = readAppFile('components/booking/BookingSlotGrid.tsx');
    const dateStripSrc = readAppFile('components/booking/BookingDateStrip.tsx');

    expect(iconSrc).toContain("chevronright: 'forward'");
    expect(headerSrc).toContain('borderBottomWidth: sizes.borderWidth');
    expect(headerSrc).toContain('borderBottomColor: colors.borderLight');
    expect(headerSrc).toContain('opacity: headerBgOpacity');
    expect(headerSrc).not.toContain('alwaysShowTitle ? 1 : headerBgOpacity');

    expect(detailSrc).toContain('useFocusEffect');
    expect(detailSrc).toContain('DetailHeroTitle');
    expect(detailSrc).toContain('const chromeMaxWidth = layout.isWorkstation ? SCREEN_MAX_WIDTH.content : undefined;');
    expect(detailSrc).toContain('maxContentWidth={chromeMaxWidth}');
    expect(detailSrc).toContain('RefreshControl');
    expect(detailSrc).toContain('isCanceling');
    expect(detailSrc).toContain('ClinicDetailsScreen');
    expect(detailSrc).toContain('prescriptionPublicVerificationUrl');
    expect(detailSrc).toContain('appointment-detail-pending-card');
    expect(detailSrc).toContain('appointment-detail-closed-card');
    expect(detailSrc).toContain('appointment-detail-arrival-reminder');
    expect(detailSrc).toContain('appointment-detail-sticky-footer');
    expect(detailSrc).toContain('appointment-detail-calendar-modal');
    expect(detailSrc).toContain('calendar.google.com/calendar/render');
    expect(detailSrc).toContain('outlook.live.com/calendar');
    expect(detailSrc).toContain('public.calendar-event');
    expect(detailSrc).toContain('Book Again');
    expect(detailSrc).toContain('name="forward"');
    expect(detailSrc).not.toContain('<Card');
    expect(detailSrc).not.toContain('<Badge');
    expect(detailSrc).not.toContain('Attach Pre-Visit Files');
    expect(detailSrc).not.toContain('appointment-detail-confirmed-card');
    expect(detailSrc).not.toContain('scheduleSummaryBar');
    expect(detailSrc).not.toContain('DigitalClinicPassCard');
    expect(detailSrc).not.toContain('checkInAppointment');
    expect(detailSrc).not.toContain('Check-in window opens in');
    expect(detailSrc).not.toContain('TeleconsultRecordingPlayerModal');
    expect(upcomingCardSrc).toContain('label="View Details"');
    expect(upcomingCardSrc).not.toContain('label="Check-in Pass"');
    expect(slotGridSrc).toContain("'aria-checked': isSelected");
    expect(slotGridSrc).toContain('visiblePeriodItems');
    expect(slotGridSrc).not.toContain('label="Prime"');
    expect(dateStripSrc).toContain('!isAtToday ?');
  });

  test('4. RescheduleScreen uses transparent overlay header, sectional layout, upfront availability dots, AbortController, and slot accessibility', () => {
    const webFrameSrc = readAppFile('components/layout/WebAppFrame.web.tsx');
    const stackSrc = readAppFile('navigation/navigators/MainStack.tsx');
    const reschedSrc = readAppFile('navigation/screens/appointments/Reschedule.screen.tsx');

    expect(webFrameSrc).toContain("'RescheduleScreen'");
    expect(stackSrc).toContain('RescheduleScreen');
    expect(stackSrc).toContain('sheetPresentationOptions');
    expect(stackSrc).toContain("animation: 'slide_from_bottom'");
    expect(reschedSrc).toContain('CollapsibleHeader');
    expect(reschedSrc).toContain('overlay');
    expect(reschedSrc).toContain('DETAIL_HEADER_OFFSET');
    expect(reschedSrc).toContain('const chromeMaxWidth = layout.isWorkstation ? SCREEN_MAX_WIDTH.content : undefined;');
    expect(reschedSrc).toContain('maxContentWidth={chromeMaxWidth}');
    expect(reschedSrc).toContain('BookingDateStrip');
    expect(reschedSrc).toContain('BookingSlotGrid');
    expect(reschedSrc).toContain('topMargin={0}');
    expect(reschedSrc).toContain('showFastestBadge={false}');
    expect(reschedSrc).toContain('showModeInSubtitle={false}');
    expect(reschedSrc).toContain('AbortController');
    expect(reschedSrc).toContain('resolveAvailableDaysOfWeek');
    expect(reschedSrc).toContain('isSameDateForClinicAssigned');
    expect(reschedSrc).toContain('getClinicBookingCapabilities');
    expect(reschedSrc).toContain('recommendedSlotId={recommendedSlotId}');
    expect(reschedSrc).toContain('RESCHEDULE_REASON_PRESETS');
    expect(reschedSrc).toContain('stickyFooterOuter');
    expect(reschedSrc).toContain('nestedScrollEnabled');
    expect(reschedSrc).toContain('Clinic Assigns Doctor &amp; Time Slot');
    expect(reschedSrc).toContain('isClinicAssigned');
    expect(reschedSrc).not.toContain('<Card');
    expect(reschedSrc).not.toContain('label="Reschedule Reason"');
    expect(reschedSrc).not.toContain('icon="hospital"');
    expect(reschedSrc).not.toContain('reschedule-status-reset-notice');
  });

  test('5. resolveClinicCoordinates prefers explicit backend clinic coordinates and TeleconsultWaitingRoom applies red Leave pill without Camera Paused badge', () => {
    const pinnedClinic: DirectoryClinicDto = {
      ...makeClinic('c-pinned', 'Custom Pinned Clinic', 'Makati, Metro Manila'),
      latitude: 7.0731,
      longitude: 125.6128,
    };
    expect(resolveClinicCoordinates(pinnedClinic)).toEqual({ lat: 7.0731, lng: 125.6128 });
    expect(resolveClinicCoordinates(makeClinic('c-unpinned', 'No Coords Clinic', 'Makati, Metro Manila'))).toBeNull();

    const waitingRoomSrc = readAppFile('navigation/screens/teleconsult/TeleconsultWaitingRoom.screen.tsx');
    const empathySrc = readAppFile('constants/clinicalEmpathy.ts');
    expect(empathySrc).toContain('dangerGlassBg');
    expect(empathySrc).toContain('dangerGlassBorder');
    expect(waitingRoomSrc).toContain('ce.dangerGlassBg');
    expect(waitingRoomSrc).toContain('ce.dangerGlassBorder');
    expect(waitingRoomSrc).toContain('Leave Waiting Room');
    expect(waitingRoomSrc).not.toContain("'Camera Live'");
  });

  test('6. Dynamic geocoded search origin & radar coverage radius work without static PSGC region lists', () => {
    const clinics = [
      makeClinic('c-cdo-1', 'Northern Mindanao Cardiology Clinic', 'Northern Mindanao, Philippines', {
        latitude: 8.4542,
        longitude: 124.6319,
      }),
      makeClinic('c-cdo-2', 'Cagayan de Oro Family Health', 'Cagayan de Oro City, Misamis Oriental', {
        latitude: 8.4811,
        longitude: 124.6498,
      }),
    ];

    // Distance formatting (meters vs kilometers) and search-origin sorting from Manolo Fortich
    expect(formatDistanceLabel(30)).toBe('< 50 m away');
    expect(formatDistanceLabel(448)).toBe('450 m away');
    expect(formatDistanceLabel(2450)).toBe('2.5 km away');
    expect(formatDistanceLabel(28400)).toBe('28 km away');
    const manoloOrigin = { lat: 8.3672, lng: 124.8644 };
    const distFromManolo = resolveClinicDistanceMeters(clinics[0], manoloOrigin);
    expect(distFromManolo).not.toBeNull();
    expect(haversineDistanceMeters(manoloOrigin.lat, manoloOrigin.lng, 8.4542, 124.6319)).toBe(distFromManolo!);
    expect(formatDistanceLabel(distFromManolo!)).toMatch(/km away$/);

    const modalSrc = readAppFile('components/booking/BookingLocationPickerModal.tsx');
    expect(modalSrc).toContain('Set Search Origin');
    expect(modalSrc).toContain('geocodePlace');
    expect(modalSrc).toContain('Set Origin');
    expect(modalSrc).not.toContain('PSGC LOCATIONS');
    expect(modalSrc).not.toContain('Nearest to Metro Manila');
    expect(modalSrc).not.toContain("'0 exact'");

    const locSrc = readAppFile('components/booking/BookingLocationStep.tsx');
    const slotMatch = locSrc.match(/const searchLocationSlot = \(([\s\S]*?)\n  \);/);
    expect(slotMatch).toBeTruthy();
    expect(slotMatch![1]).not.toContain('icon="close"');
    expect(locSrc).toContain('rightIcon="close"');
    expect(locSrc).toContain('testID="booking-location-filter-clear"');
    expect(locSrc).toContain('locationFilter.radiusKm !== null');
    expect(locSrc).toContain('Expand to Any Distance');
    expect(locSrc).toContain('referenceCoords && filteredClinics.length > 1');
    expect(locSrc).not.toContain('${filteredClinics.length} in ');
    expect(locSrc).not.toContain('label="Telehealth"');
    expect(locSrc).toContain('resolveClinicDistanceMeters');
    expect(locSrc).toContain('formatDistanceLabel');
    expect(locSrc).toContain('return detectedCoords ?? null;');

    // Step 2 removes per-provider Telehealth badge & gates Sort button on >1 providers
    const doctorStepSrc = readAppFile('components/booking/BookingDoctorStep.tsx');
    expect(doctorStepSrc).toContain('filteredDoctors.length > 1');
    const doctorCardSrc = readAppFile('components/booking/BookingDoctorCard.tsx');
    expect(doctorCardSrc).not.toContain('doctorHasTelehealthTag');
    expect(doctorCardSrc).not.toContain("label={isTelehealth ? 'Telehealth'");

    // Step 3 mode toggle animates without focus ring
    const slotStepSrc = readAppFile('components/booking/BookingSlotStep.tsx');
    expect(slotStepSrc).toContain('booking-mode-sliding-pill');
    expect(slotStepSrc).toContain('Animated.spring');
    expect(slotStepSrc).not.toContain('outlineColor: colors.focusRing');

    // ClinicDetails avoids flashing stale local fallback while online fetch is still loading
    const clinicDetailsWebSrc = readAppFile('navigation/screens/ClinicDetails.screen.web.tsx');
    const clinicDetailsNativeSrc = readAppFile('navigation/screens/ClinicDetails.screen.tsx');
    expect(clinicDetailsWebSrc.indexOf('getClinicDetailOnline')).toBeLessThan(
      clinicDetailsWebSrc.indexOf('getClinicDetail(patientId'),
    );
    expect(clinicDetailsNativeSrc.indexOf('getClinicDetailOnline')).toBeLessThan(
      clinicDetailsNativeSrc.indexOf('getClinicDetail(patientId'),
    );
  });

  test('7. Booking Draft Steps 1-4 apply selective sectional spacing while keeping choice cards bordered and rendering skeletons on slow networks', () => {
    const flowSrc = readAppFile('components/booking/useBookingFlow.ts');
    expect(flowSrc).toContain('isLoadingCapabilities');
    expect(flowSrc).toContain('setIsLoadingCapabilities(true)');
    expect(flowSrc).toContain('setIsLoadingCapabilities(false)');

    const facCardSrc = readAppFile('components/booking/BookingFacilityCard.tsx');
    expect(facCardSrc).toContain("variant = 'card'");
    expect(facCardSrc).toContain('booking-facility-status-skeleton');

    const locStepSrc = readAppFile('components/booking/BookingLocationStep.tsx');
    expect(locStepSrc).toContain('booking-clinic-card-${item.id}');
    expect(locStepSrc).toContain('variant="section"');
    expect(locStepSrc).not.toContain('<Card padding="lg" testID="booking-facility-providers-preview"');
    expect(locStepSrc).toContain('testID="booking-facility-providers-preview"');

    const docStepSrc = readAppFile('components/booking/BookingDoctorStep.tsx');
    expect(docStepSrc).toContain('testID="booking-any-provider-card"');
    expect(docStepSrc).toContain('BookingDoctorCard');
    expect(docStepSrc).toContain('variant="section"');
    expect(docStepSrc).not.toContain('<Card\n      padding="md"\n      testID="booking-selected-location-banner"');
    expect(docStepSrc).toContain('testID="booking-selected-location-banner"');

    const selDocSrc = readAppFile('components/booking/BookingSelectedDoctorCard.tsx');
    expect(selDocSrc).toContain('booking-selected-doctor-section');
    expect(selDocSrc).not.toContain('<Card');

    const slotGridSrc = readAppFile('components/booking/BookingSlotGrid.tsx');
    expect(slotGridSrc).toContain('booking-slots-skeleton');
    expect(slotGridSrc).not.toContain('Loading available slots...');

    const slotStepSrc = readAppFile('components/booking/BookingSlotStep.tsx');
    expect(slotStepSrc).toContain('booking-mode-toggle-skeleton');
    expect(slotStepSrc).toContain('booking-date-strip-skeleton');
    expect(slotStepSrc).toContain('isLoadingSlots={isLoadingSlots || isLoadingCapabilities}');
    expect(slotStepSrc).not.toContain('booking-clinic-assigns-slot-card');

    const revSumSrc = readAppFile('components/booking/BookingReviewSummaryCard.tsx');
    expect(revSumSrc).toContain('booking-review-summary-section');
    expect(revSumSrc).toContain('booking-review-duration-skeleton');
    expect(revSumSrc).not.toContain('<Card');

    const costSrc = readAppFile('components/booking/BookingCostBreakdownCard.tsx');
    expect(costSrc).toContain('booking-cost-breakdown-section');
    expect(costSrc).not.toContain('<Card');

    const revStepSrc = readAppFile('components/booking/BookingReviewStep.tsx');
    expect(revStepSrc).toContain('booking-visit-purpose-section');
    expect(revStepSrc).toContain('booking-consent-reminders-card');
    expect(revStepSrc).not.toContain('<Card padding="lg">');

    const flowContentSrc = readAppFile('components/booking/BookingFlowContent.tsx');
    expect(flowContentSrc).toContain('booking-flow-loading-skeleton');
    expect(flowContentSrc).toContain('isLoadingCapabilities={flow.isLoadingCapabilities}');

    const footerSrc = readAppFile('components/booking/BookingStickyFooter.tsx');
    expect(footerSrc).toContain('booking-footer-summary-skeleton');
    expect(footerSrc).toContain('booking-footer-clinic-assigns-note');
    expect(footerSrc).toContain('isLoadingCapabilities');
    expect(footerSrc).toContain('isLoadingSlots');
  });

  test('8. Shared BookingQuotaBanner enforces compact elevated layout across Steps 3-4 and ClinicDetails wires ClinicReceptionQrModal', () => {
    const quotaSrc = readAppFile('components/booking/BookingQuotaBanner.tsx');
    expect(quotaSrc).toContain('padding="sm"');
    expect(quotaSrc).toContain('elevation="md"');
    expect(quotaSrc).toContain('testID="booking-limit-banner"');
    expect(quotaSrc).toContain('Booking Limit Reached');
    expect(quotaSrc).toContain('Manage My Appointments');
    expect(quotaSrc).not.toContain('Clinic Limit');
    expect(quotaSrc).not.toContain('All Clinics');
    expect(quotaSrc).not.toContain('borderTopWidth: sizes.borderWidth');
    expect(quotaSrc).not.toContain('backgroundColor: colors.card');

    const slotStepSrc = readAppFile('components/booking/BookingSlotStep.tsx');
    const revStepSrc = readAppFile('components/booking/BookingReviewStep.tsx');
    expect(slotStepSrc).not.toContain('<BookingQuotaBanner');
    expect(revStepSrc).not.toContain('<BookingQuotaBanner');

    const stickyFooterSrc = readAppFile('components/booking/BookingStickyFooter.tsx');
    expect(stickyFooterSrc).toContain('booking-footer-quota-context');
    expect(stickyFooterSrc).toContain('Booking Limit Reached');

    const qrModalSrc = readAppFile('components/clinics/ClinicReceptionQrModal.tsx');
    expect(qrModalSrc).toContain('parseReceptionQrPayload');
    expect(qrModalSrc).toContain('parsePermanentClinicQrUrl');
    expect(qrModalSrc).toContain('scannerModalTitle');
    expect(qrModalSrc).toContain('testID="clinic-reception-qr-modal"');
    expect(qrModalSrc).not.toContain('reception-qr-payload-input');
    expect(qrModalSrc).not.toContain('Unlock from QR');
    expect(qrModalSrc).toContain('submitScannedPayload(rawValue)');
    expect(qrModalSrc).toContain('testID="reception-qr-passcode-step"');
    expect(qrModalSrc).toContain('testID="reception-qr-passcode-input"');

    for (const screenPath of [
      'navigation/screens/ClinicDetails.screen.web.tsx',
      'navigation/screens/ClinicDetails.screen.tsx',
    ]) {
      const src = readAppFile(screenPath);
      expect(src).toContain('<ClinicReceptionQrModal');
      expect(src).toContain('onScanQr={() => setShowQrModal(true)}');
      expect(src).toContain('handleUnlockWithJoinCode');
    }

    const selectedDoctorSrc = readAppFile('components/booking/BookingSelectedDoctorCard.tsx');
    expect(selectedDoctorSrc).toContain('testID="booking-any-provider-avatar"');
    expect(selectedDoctorSrc).toContain('useBreakpoint');
    expect(selectedDoctorSrc).not.toContain('iconRight="arrowLeftRight"');
    expect(selectedDoctorSrc).toContain('name="users"');
    expect(selectedDoctorSrc).not.toContain('name="stethoscope"');
    expect(selectedDoctorSrc).toContain('variant="ghost"');
    expect(selectedDoctorSrc).not.toContain('label="Flexible"');

    const dateStripSrc = readAppFile('components/booking/BookingDateStrip.tsx');
    const slotGridUiSrc = readAppFile('components/booking/BookingSlotGrid.tsx');
    expect(dateStripSrc).not.toContain('variant="h3"');
    expect(slotGridUiSrc).not.toContain('variant="h3"');

    const inputSrc = readAppFile('components/ui/Input.tsx');
    expect(inputSrc).toContain('typography.small');
    expect(inputSrc).toContain('typography.body');

    const revStepUiSrc = readAppFile('components/booking/BookingReviewStep.tsx');
    expect(revStepUiSrc).toContain('size="sm"');
    const reschedUiSrc = readAppFile('navigation/screens/appointments/Reschedule.screen.tsx');
    expect(reschedUiSrc).toContain('size="sm"');

    const locStepUiSrc = readAppFile('components/booking/BookingLocationStep.tsx');
    const docStepUiSrc = readAppFile('components/booking/BookingDoctorStep.tsx');
    expect(locStepUiSrc).toContain('size="xs"');
    expect(docStepUiSrc).toContain('size="xs"');
  });

  test('10. Booking UI polish regressions: slot grid growth, users icon/ghost Change buttons, brief join subtitle, auto QR scanner, org section spacing, and translucent waiting room banner + back fallback', () => {
    const revSumSrc = readAppFile('components/booking/BookingReviewSummaryCard.tsx');
    expect(revSumSrc).toContain('testID="booking-review-any-provider-avatar"');
    expect(revSumSrc).toContain('name="users"');
    expect(revSumSrc).toContain('variant="ghost"');

    const slotGridSrc = readAppFile('components/booking/BookingSlotGrid.tsx');
    expect(slotGridSrc).toContain('flexGrow: 1');
    expect(slotGridSrc).not.toContain("width: '48.2%'");

    const joinModalSrc = readAppFile('components/clinics/ClinicJoinCodeModal.tsx');
    const gatedStringsSrc = readAppFile('constants/gatedCatalogStrings.ts');
    expect(gatedStringsSrc).toContain("subtitle: 'Enter the front desk join passcode to send a membership verification request and access services and booking.'");
    expect(joinModalSrc).toContain('subtitle={GATED_CATALOG_STRINGS.modal.subtitle}');

    const qrModalSrc = readAppFile('components/clinics/ClinicReceptionQrModal.tsx');
    expect(qrModalSrc).toContain('void handleStartCamera();');
    expect(qrModalSrc).toContain('label="Upload QR"');
    expect(qrModalSrc).toContain('variant="ghost"');

    const orgSectionsSrc = readAppFile('components/organizations/OrganizationDetailSections.tsx');
    expect(orgSectionsSrc).not.toContain('label="Members Only"');
    expect(orgSectionsSrc).toContain('Shared Profile Info');
    expect(orgSectionsSrc).not.toContain('title="Info Shared When Joining"');

    const waitingRoomSrc = readAppFile('navigation/screens/teleconsult/TeleconsultWaitingRoom.screen.tsx');
    expect(waitingRoomSrc).toContain('ce.backdropScrim');
    expect(waitingRoomSrc).toContain('ce.glassPillBorder');
    expect(waitingRoomSrc).not.toContain('waiting-room-payment-gate-banner');
    expect(waitingRoomSrc).toContain('navigation.canGoBack()');
    expect(waitingRoomSrc).toContain("'AppointmentDetailScreen'");
    expect(waitingRoomSrc).toContain("'AppointmentsScreen'");
    expect(waitingRoomSrc).toContain('zIndex: 30');
  });

  test('9. parsePermanentClinicQrUrl recognizes permanent placard URLs without codes and ignores legacy code links', async () => {
    const { parsePermanentClinicQrUrl, parseReceptionQrPayload } = await import(
      '../utils/receptionQrParser'
    );

    const perm = parsePermanentClinicQrUrl(
      'https://portal.clinicez.com/join/demo-health/summit-wellness'
    );
    expect(perm).toEqual({
      tenantSlug: 'demo-health',
      facilitySlug: 'summit-wellness',
    });
    expect(
      parseReceptionQrPayload('https://portal.clinicez.com/join/demo-health/summit-wellness')
    ).toBeNull();

    // Legacy ?code= link is handled by parseReceptionQrPayload, not parsePermanentClinicQrUrl
    expect(
      parsePermanentClinicQrUrl(
        'https://portal.clinicez.com/join/demo-health/summit-wellness?code=SUMM-2026VIP'
      )
    ).toBeNull();
    expect(
      parseReceptionQrPayload(
        'https://portal.clinicez.com/join/demo-health/summit-wellness?code=SUMM-2026VIP'
      )?.joinCode
    ).toBe('SUMM-2026VIP');
  });
});
