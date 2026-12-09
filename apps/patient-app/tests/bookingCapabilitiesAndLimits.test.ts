import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClinicBookingCapabilitiesDto, DirectoryClinicDto, DirectoryDoctorDto } from '../services/api/homeApi';
import {
  BOOKING_VISIT_REASON_OPTIONS,
  clinicMatchesSearch,
  clinicMatchesSpecialty,
  doctorHasTelehealthTag,
  getClinicDoctors,
  resolveMembershipRestriction,
  sortBookingClinics,
  sortBookingDoctors,
} from '../components/booking/bookingUtils';

const APP_ROOT = join(import.meta.dir, '..');
const readAppFile = (rel: string): string =>
  readFileSync(join(APP_ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const baseDoctor: DirectoryDoctorDto = {
  id: 'doc-1',
  practitionerId: 'prac-1',
  clinicId: 'clinic-1',
  name: 'Dr. Elena Mendoza',
  specialty: 'Family Medicine',
  role: 'Doctor',
  avatarUrl: null,
  professionalLicenseNo: '0098712',
  isVerified: true,
  clinicName: 'Demo Family Clinic',
  clinicAddress: 'Quezon City',
  clinicSupportsAppointments: true,
  nextAvailableAt: null,
  nextAvailableLabel: 'Schedule online',
  tags: ['Online Booking'],
};

const baseClinic: DirectoryClinicDto = {
  id: 'clinic-1',
  name: 'Demo Family Clinic',
  primarySpecialty: 'Family Medicine',
  description: null,
  address: 'Quezon City',
  logoUrl: null,
  coverImageUrl: null,
  operatingHours: 'Mon-Sat 8:00 AM - 5:00 PM',
  openStatusLabel: 'Open Today',
  isOpenNow: true,
  supportsAppointments: true,
  supportsTeleconsult: false,
  isClinicOnline: true,
  deploymentMode: 'SharedCloud',
  maxActiveBookingsPerPatient: 2,
  maxAdvanceBookingDays: 30,
  isPublic: true,
  isGated: false,
  isUnlocked: true,
  activeMemberCount: 12,
  nextAvailableAt: null,
  nextAvailableLabel: 'Schedule online',
  tags: ['Online Booking'],
};

const baseCapabilities: ClinicBookingCapabilitiesDto = {
  clinicId: 'clinic-1',
  isClinicOnline: true,
  isOnlineBookingEnabled: true,
  isGated: false,
  isUnlocked: true,
  membershipStatus: null,
  unavailableReason: null,
  supportsInPerson: true,
  supportsTeleconsult: false,
  teleconsultDefaultFee: null,
  teleconsultPaymentPolicy: null,
  defaultSlotDurationMinutes: 30,
  maxActiveBookingsPerPatient: 2,
  maxAdvanceBookingDays: 30,
  deploymentMode: 'SharedCloud',
  doctorFound: true,
  doctorIsBookable: true,
  isDoctorOnDuty: true,
  nonAvailabilityReason: null,
  activeGlobalBookings: 0,
  maxGlobalBookings: 5,
  activeClinicBookings: 0,
  canBookAtClinic: true,
  limitReason: null,
  activeServices: [],
  slots: [],
  evaluatedAtUtc: '2026-12-05T00:00:00Z',
};

describe('Patient Booking Capabilities, Membership Gates, Quotas, & Step 3 Consent', () => {
  test('1. Telehealth modality strictly follows clinic & live capability flags', () => {
    expect(doctorHasTelehealthTag(baseDoctor, baseClinic, baseCapabilities)).toBe(false);

    const teleDoctor = { ...baseDoctor, tags: ['Online Booking', 'In-Person & Telehealth'] };
    expect(doctorHasTelehealthTag(teleDoctor, baseClinic, baseCapabilities)).toBe(false);
    expect(
      doctorHasTelehealthTag(
        teleDoctor,
        { ...baseClinic, supportsTeleconsult: true },
        { ...baseCapabilities, supportsTeleconsult: true },
      ),
    ).toBe(true);
  });

  test('2. Membership-restricted gated clinics surface upfront restriction reason', () => {
    expect(resolveMembershipRestriction(baseClinic, baseCapabilities).isRestricted).toBe(false);

    const gatedClinic = { ...baseClinic, isGated: true, isUnlocked: false };
    const locked = resolveMembershipRestriction(gatedClinic, {
      ...baseCapabilities,
      isGated: true,
      isUnlocked: false,
      membershipStatus: null,
    });
    expect(locked.isRestricted).toBe(true);
    expect(locked.reason).toContain('not a member yet');

    const rejected = resolveMembershipRestriction(gatedClinic, {
      ...baseCapabilities,
      isGated: true,
      isUnlocked: false,
      membershipStatus: 'Rejected',
    });
    expect(rejected.isRestricted).toBe(true);
    expect(rejected.membershipStatus).toBe('Rejected');
    expect(rejected.reason).toContain('declined');

    const pending = resolveMembershipRestriction(
      { ...gatedClinic, isUnlocked: true },
      {
        ...baseCapabilities,
        isGated: true,
        isUnlocked: true,
        membershipStatus: 'Pending',
      },
    );
    expect(pending.isRestricted).toBe(false);
    expect(pending.membershipStatus).toBe('Pending');
    expect(pending.reason).toBeNull();
  });

  test('3. Hardcoded Step 3 Reason for Visit options exclude Urgent Care Visit', () => {
    const labels = BOOKING_VISIT_REASON_OPTIONS.map((o) => o.label);
    expect(labels).toEqual([
      'Routine Checkup',
      'Acute Illness Consultation',
      'Chronic Disease Follow-Up',
      'Preventive Health Assessment',
    ]);
    expect(labels.some((l) => /urgent/i.test(l))).toBe(false);
  });

  test('4. Step 1, Step 2, Step 3, Footer, and Hook wire membership prompt, teleconsult hiding, limits, complaint, and terms consent', () => {
    const locationStep = readAppFile('components/booking/BookingLocationStep.tsx');
    expect(locationStep.includes('Clinic Membership Required')).toBe(false);
    expect(locationStep.includes('View Clinic & Join')).toBe(false);
    expect(locationStep.includes('!restriction.isRestricted && !item.supportsAppointments')).toBe(true);

    const doctorStep = readAppFile('components/booking/BookingDoctorStep.tsx');
    expect(doctorStep.includes('Clinic Membership Required')).toBe(false);
    expect(doctorStep.includes('View Clinic & Join')).toBe(false);
    expect(doctorStep.includes('Clinic Currently Offline')).toBe(false);
    expect(doctorStep.includes('showOfflinePill={true}')).toBe(true);
    expect(doctorStep.includes('showOfflineBadge={!isDesktop}')).toBe(true);

    const doctorCard = readAppFile('components/booking/BookingDoctorCard.tsx');
    expect(doctorCard.includes('Clinic Offline')).toBe(true);
    expect(doctorCard.includes("label={isTelehealth ? 'Telehealth'")).toBe(false);

    const facilityCard = readAppFile('components/booking/BookingFacilityCard.tsx');
    expect(facilityCard.includes('const showOpenStatusBadge = !effectiveOffline && clinic.supportsAppointments;')).toBe(true);
    expect(facilityCard.includes('effectiveOffline && showOfflineBadge')).toBe(true);
    expect(facilityCard.includes('!showMembersOnlyBadge && !clinic.supportsAppointments')).toBe(true);
    expect(facilityCard.includes('Clinic Offline')).toBe(true);

    const slotStep = readAppFile('components/booking/BookingSlotStep.tsx');
    expect(slotStep.includes('Clinic Membership Required')).toBe(false);
    expect(slotStep.includes('View Clinic & Join')).toBe(false);
    expect(slotStep.includes('disabled: !supportsTeleconsult')).toBe(true);
    expect(slotStep.includes('accessibilityState={{ selected: isSelected, disabled: isDisabled }}')).toBe(true);
    expect(slotStep.includes('<BookingQuotaBanner')).toBe(false);
    expect(slotStep.includes('Retry Connection')).toBe(true);
    expect(slotStep.includes("'hospital'")).toBe(true);

    const quotaBanner = readAppFile('components/booking/BookingQuotaBanner.tsx');
    expect(quotaBanner.includes('padding="sm"')).toBe(true);
    expect(quotaBanner.includes('elevation="md"')).toBe(true);
    expect(quotaBanner.includes('Booking Limit Reached')).toBe(true);
    expect(quotaBanner.includes('You can still browse slots.')).toBe(true);
    expect(quotaBanner.includes('Clinic Limit')).toBe(false);
    expect(quotaBanner.includes('All Clinics')).toBe(false);
    expect(quotaBanner.includes('Manage My Appointments')).toBe(true);

    const dateStrip = readAppFile('components/booking/BookingDateStrip.tsx');
    expect(dateStrip.includes('maxAdvanceBookingDays?: number')).toBe(true);
    expect(dateStrip.includes('const isAtMaxDate = selectedIndex >= stripDays.length - 1;')).toBe(true);
    expect(dateStrip.includes('disabled={isAtMaxDate}')).toBe(true);

    expect(slotStep.includes('maxAdvanceBookingDays={maxAdvanceBookingDays}')).toBe(true);

    const reviewStep = readAppFile('components/booking/BookingReviewStep.tsx');
    expect(reviewStep.includes('Membership Required')).toBe(false);
    expect(reviewStep.includes('<BookingQuotaBanner')).toBe(false);
    expect(reviewStep.includes('BOOKING_VISIT_REASON_OPTIONS')).toBe(true);
    expect(reviewStep.includes('Chief Complaint / Symptoms (Optional)')).toBe(true);
    expect(reviewStep.includes('Accept Clinic Booking Terms &amp; Conditions *')).toBe(true);
    expect(reviewStep.includes('these appointment details are accurate')).toBe(true);
    expect(reviewStep.includes('Privacy Policy')).toBe(true);

    const costCard = readAppFile('components/booking/BookingCostBreakdownCard.tsx');
    expect(costCard.includes('name="badge"')).toBe(true);

    const footer = readAppFile('components/booking/BookingStickyFooter.tsx');
    expect(footer.includes('!termsAccepted')).toBe(true);
    expect(footer.includes('isQuotaBlocked')).toBe(true);
    expect(footer.includes('booking-footer-quota-context')).toBe(true);
    expect(footer.includes('Cancel or complete an existing')).toBe(true);
    expect(footer.includes('isClinicOffline')).toBe(true);
    expect(footer.includes('isMembershipRestricted')).toBe(true);
    expect(footer.includes('Unlock Access')).toBe(true);
    expect(footer.includes("icon: 'unlock'")).toBe(true);
    expect(footer.includes('Approval Pending')).toBe(false);
    expect(footer.includes('Enter a valid clinic join code')).toBe(true);
    expect(footer.includes('onRequestJoinClinic')).toBe(true);
    expect(footer.includes('booking-footer-join-clinic-btn')).toBe(true);

    const hook = readAppFile('components/booking/useBookingFlow.ts');
    expect(hook.includes('getClinicBookingCapabilities')).toBe(true);
    expect(hook.includes('unlockClinicAccess')).toBe(true);
    expect(hook.includes('handleOpenJoinClinicModal')).toBe(true);
    expect(hook.includes('maxAdvanceBookingDays')).toBe(true);
    expect(hook.includes('chiefComplaint: chiefComplaint.trim() || null')).toBe(true);
    expect(hook.includes('termsAccepted: true')).toBe(true);

    const draftNative = readAppFile('navigation/screens/BookingDraft.screen.tsx');
    const draftWeb = readAppFile('navigation/screens/BookingDraft.screen.web.tsx');
    for (const screenSrc of [draftNative, draftWeb]) {
      expect(screenSrc.includes('<ClinicJoinCodeModal')).toBe(true);
      expect(screenSrc.includes('<ClinicReceptionQrModal')).toBe(true);
      expect(screenSrc.includes('<ClinicJoinConsentModal')).toBe(false);
      expect(screenSrc.includes('onRequestApproval')).toBe(false);
    }
  });

  test('5. sortBookingDoctors distinguishes Availability timestamp order vs normalized Name order', () => {
    const dec7Jane: DirectoryDoctorDto = {
      ...baseDoctor,
      id: 'doc-jane',
      clinicId: 'clinic-jane',
      name: 'Dr. Jane Santos',
      clinicName: 'Metro Health Clinic',
      nextAvailableAt: '2026-12-07T01:00:00Z',
    };
    const dec5Elena: DirectoryDoctorDto = {
      ...baseDoctor,
      id: 'doc-elena',
      clinicId: 'clinic-1',
      name: 'MD Elena Mendoza',
      clinicName: 'Demo Family Clinic',
      nextAvailableAt: '2026-12-05T00:00:00Z',
    };
    const dec5OfflineJohn: DirectoryDoctorDto = {
      ...baseDoctor,
      id: 'doc-john',
      clinicId: 'clinic-off',
      name: 'Dr. John Cruz',
      clinicName: 'Offline Clinic',
      nextAvailableAt: '2026-12-05T00:00:00Z',
      clinicIsOnline: false,
    };

    const clinicsMap = new Map<string, DirectoryClinicDto>([
      ['clinic-1', baseClinic],
      ['clinic-jane', { ...baseClinic, id: 'clinic-jane', isClinicOnline: true }],
      ['clinic-off', { ...baseClinic, id: 'clinic-off', isClinicOnline: false }],
    ]);

    const byAvailability = sortBookingDoctors(
      [dec7Jane, dec5OfflineJohn, dec5Elena],
      'availability',
      clinicsMap,
    );
    expect(byAvailability.map((d) => d.id)).toEqual(['doc-elena', 'doc-jane', 'doc-john']);

    const byName = sortBookingDoctors(
      [dec7Jane, dec5OfflineJohn, dec5Elena],
      'name',
      clinicsMap,
    );
    expect(byName.map((d) => d.id)).toEqual(['doc-elena', 'doc-jane', 'doc-john']);

    const dec5Aaron: DirectoryDoctorDto = {
      ...baseDoctor,
      id: 'doc-zoe',
      clinicId: 'clinic-1',
      name: 'Dr. Zoe Alcantara',
      nextAvailableAt: '2026-12-05T00:00:00Z',
    };
    const dec7Aaron: DirectoryDoctorDto = {
      ...baseDoctor,
      id: 'doc-aaron',
      clinicId: 'clinic-jane',
      name: 'MD Aaron Reyes',
      nextAvailableAt: '2026-12-07T00:00:00Z',
    };
    expect(
      sortBookingDoctors([dec7Aaron, dec5Aaron], 'availability', clinicsMap).map((d) => d.id),
    ).toEqual(['doc-zoe', 'doc-aaron']);
    expect(
      sortBookingDoctors([dec5Aaron, dec7Aaron], 'name', clinicsMap).map((d) => d.id),
    ).toEqual(['doc-aaron', 'doc-zoe']);
  });

  test('6. Search, ClinicDetails, ProviderProfile, and OrganizationDetails wire real-time clinic online pills', () => {
    const searchSrc = readAppFile('navigation/screens/Search.screen.tsx');
    expect(searchSrc.includes("? 'Clinic Offline'")).toBe(true);
    expect(searchSrc.includes('label="Clinic Offline"')).toBe(false);
    expect(searchSrc.includes('Clinic offline right now')).toBe(false);
    expect(searchSrc.includes('Verified Clinic')).toBe(false);
    expect(searchSrc.includes('Currently Offline')).toBe(true);
    expect(searchSrc.includes('Available:')).toBe(true);
    expect(searchSrc.includes('Next:')).toBe(false);
    expect(searchSrc.includes('service.durationMinutes ?? 30')).toBe(false);
    expect(searchSrc.includes('service.durationMinutes != null && service.durationMinutes > 0')).toBe(true);
    expect(searchSrc.includes('service.isClinicOnline === false')).toBe(true);
    expect(searchSrc.includes("lower !== 'clinic offline'")).toBe(true);
    expect(searchSrc.includes('isClinicPaused || isClinicMembersOnly || !isClinicOffline')).toBe(true);

    const clinicSections = readAppFile('components/clinics/ClinicDetailSections.tsx');
    expect(clinicSections.includes("const isOffline = clinic.isClinicOnline === false")).toBe(true);
    expect(clinicSections.includes("? 'Currently Offline'")).toBe(true);
    expect(clinicSections.includes('{!isOffline ? (\n          <Badge label={statusLabel}')).toBe(true);
    expect(clinicSections.includes("label=\"Clinic Offline\"")).toBe(true);

    const clinicDetailsWeb = readAppFile('navigation/screens/ClinicDetails.screen.web.tsx');
    expect(clinicDetailsWeb.includes('getClinicBookingCapabilities')).toBe(true);

    const clinicDetailsNative = readAppFile('navigation/screens/ClinicDetails.screen.tsx');
    expect(clinicDetailsNative.includes('getClinicBookingCapabilities')).toBe(true);

    const orgSections = readAppFile('components/organizations/OrganizationDetailSections.tsx');
    expect(orgSections.includes('clinic.isClinicOnline === false')).toBe(true);
    expect(orgSections.includes('label="Clinic Offline"')).toBe(false);
    expect(orgSections.includes('label="Currently Offline"')).toBe(true);

    const exploreWeb = readAppFile('navigation/screens/ExploreClinics.screen.web.tsx');
    expect(exploreWeb.includes('item.isClinicOnline === false')).toBe(true);
    expect(exploreWeb.includes("'Clinic Offline'")).toBe(true);

    const exploreNative = readAppFile('navigation/screens/ExploreClinics.screen.tsx');
    expect(exploreNative.includes('item.isClinicOnline === false')).toBe(true);
    expect(exploreNative.includes("'Clinic Offline'")).toBe(true);

    const providerSrc = readAppFile('navigation/screens/appointments/ProviderProfile.screen.tsx');
    expect(providerSrc.includes('aff.isClinicOnline !== false')).toBe(true);
    expect(providerSrc.includes("? 'Clinic Offline'")).toBe(true);
    expect(providerSrc.includes("? 'Offline'")).toBe(false);
    expect(providerSrc.includes('<Badge label="Clinic Offline"')).toBe(false);
    expect(providerSrc.includes('Clinic is offline right now')).toBe(false);

    const flowSrc = readAppFile('components/booking/useBookingFlow.ts');
    expect(flowSrc.includes('clinicIsOnline: caps.isClinicOnline')).toBe(true);
  });

  test('7. Backend unavailable clinic messages avoid internal directory registration jargon', () => {
    const gatewaySrc = readFileSync(
      join(APP_ROOT, '../../services/patient-api/ClinicEz.Patient.Infrastructure/Interop/LiveClinicBookingGateway.cs'),
      'utf8',
    );
    const submitSrc = readFileSync(
      join(APP_ROOT, '../../services/patient-api/ClinicEz.Patient.Application/Features/BookingDrafts/Commands/SubmitBookingDraft/SubmitBookingDraftCommand.cs'),
      'utf8',
    );
    expect(/live directory|facility directory/i.test(gatewaySrc)).toBe(false);
    expect(/live directory|facility directory/i.test(submitSrc)).toBe(false);
    expect(gatewaySrc.includes('Please check back later or contact the clinic directly.')).toBe(true);
    expect(submitSrc.includes('Please check back later or contact the clinic directly.')).toBe(true);
  });

  test('8. Clinic Details screens use Registered / Register terminology instead of Joined / Join Clinic', () => {
    const clinicSections = readAppFile('components/clinics/ClinicDetailSections.tsx');
    expect(clinicSections.includes("? 'Registered'")).toBe(true);
    expect(clinicSections.includes("'Joined'")).toBe(false);
    expect(clinicSections.includes('label="Register"')).toBe(true);
    expect(clinicSections.includes('Join Clinic')).toBe(false);
    expect(clinicSections.includes('Register at ${clinicName}')).toBe(true);
    expect(clinicSections.includes('You are registered at this clinic.')).toBe(true);

    const clinicDetailsWeb = readAppFile('navigation/screens/ClinicDetails.screen.web.tsx');
    expect(clinicDetailsWeb.includes("'Registered Clinic'")).toBe(true);
    expect(clinicDetailsWeb.includes('label="Register"')).toBe(true);
    expect(clinicDetailsWeb.includes('Joined Clinic')).toBe(false);
    expect(clinicDetailsWeb.includes('Join Clinic')).toBe(false);
    expect(clinicDetailsWeb.includes('Register Now')).toBe(true);

    const clinicDetailsNative = readAppFile('navigation/screens/ClinicDetails.screen.tsx');
    expect(clinicDetailsNative.includes("'Registered Clinic'")).toBe(true);
    expect(clinicDetailsNative.includes('label="Register"')).toBe(true);
    expect(clinicDetailsNative.includes('Joined Clinic')).toBe(false);
    expect(clinicDetailsNative.includes('Join Clinic')).toBe(false);
    expect(clinicDetailsNative.includes('Register Now')).toBe(true);
  });

  test('9. Multi-provider Any Available Provider flow gates on >1 provider, omits slots, and labels unassigned times as Time TBD', () => {
    const flowSrc = readAppFile('components/booking/useBookingFlow.ts');
    expect(flowSrc.includes('clinicProviderCount > 1')).toBe(true);
    expect(flowSrc.includes('canChooseAnyProvider')).toBe(true);
    expect(flowSrc.includes('handleSelectAnyProvider')).toBe(true);
    expect(flowSrc.includes('if (isClinicAssigned || !slotDoctorId')).toBe(true);
    expect(flowSrc.includes('providerId: null')).toBe(true);
    expect(flowSrc.includes('preferredTime: null')).toBe(true);

    const doctorStepSrc = readAppFile('components/booking/BookingDoctorStep.tsx');
    expect(doctorStepSrc.includes('canChooseAnyProvider && selectedClinic && onSelectAnyProvider')).toBe(true);
    expect(doctorStepSrc.includes('testID="booking-any-provider-card"')).toBe(true);
    expect(doctorStepSrc.includes('Any Available Provider')).toBe(true);

    const slotStepSrc = readAppFile('components/booking/BookingSlotStep.tsx');
    expect(slotStepSrc.includes('testID="booking-clinic-assigns-slot-card"')).toBe(false);

    const footerClinicNoteSrc = readAppFile('components/booking/BookingStickyFooter.tsx');
    expect(footerClinicNoteSrc.includes('booking-footer-clinic-assigns-note')).toBe(true);
    expect(footerClinicNoteSrc.includes('assigns an available doctor and confirms your time.')).toBe(true);

    const confirmStepSrc = readAppFile('components/booking/BookingConfirmationStep.tsx');
    expect(confirmStepSrc.includes('Pending Clinic Assignment')).toBe(true);
    expect(confirmStepSrc.includes('Appointment Request Sent!')).toBe(true);

    const detailSrc = readAppFile('navigation/screens/appointments/AppointmentDetail.screen.tsx');
    expect(detailSrc.includes('item.isTimeSlotUnassigned')).toBe(true);
    expect(detailSrc.includes('Time TBD by clinic')).toBe(true);

    const upcomingCardSrc = readAppFile('components/appointments/UpcomingAppointmentCard.tsx');
    expect(upcomingCardSrc.includes('Time TBD by clinic')).toBe(true);
  });

  test('10. 4-step Facility-First flow filters clinics by location and specialty, scopes Step 2 providers, and proceeds sequentially', () => {
    const pediaDoc: DirectoryDoctorDto = {
      ...baseDoctor,
      id: 'doc-pedia',
      practitionerId: 'prac-pedia',
      clinicId: 'clinic-metro',
      name: 'Dr. Sofia Navarro',
      specialty: 'Pediatrics',
      clinicName: 'Metro Multi-Specialty Clinic',
    };
    const imDoc: DirectoryDoctorDto = {
      ...baseDoctor,
      id: 'doc-im',
      practitionerId: 'prac-im',
      clinicId: 'clinic-metro',
      name: 'Dr. Marco Villanueva',
      specialty: 'Internal Medicine',
      clinicName: 'Metro Multi-Specialty Clinic',
    };
    const metroClinic: DirectoryClinicDto = {
      ...baseClinic,
      id: 'clinic-metro',
      name: 'Metro Multi-Specialty Clinic',
      primarySpecialty: 'Multi-Specialty',
    };

    const metroDocs = getClinicDoctors('clinic-metro', [baseDoctor, pediaDoc, imDoc]);
    expect(metroDocs.map((d) => d.id)).toEqual(['doc-pedia', 'doc-im']);
    expect(clinicMatchesSpecialty(metroClinic, metroDocs, 'Pediatrics')).toBe(true);
    expect(clinicMatchesSpecialty(baseClinic, [baseDoctor], 'Pediatrics')).toBe(false);
    expect(clinicMatchesSearch(metroClinic, metroDocs, 'Sofia')).toBe(true);
    expect(clinicMatchesSearch(metroClinic, metroDocs, 'Cardiology')).toBe(false);

    const offlineClinic: DirectoryClinicDto = {
      ...baseClinic,
      id: 'clinic-offline',
      name: 'Zebra Clinic',
      isClinicOnline: false,
    };
    const sortedClinics = sortBookingClinics(
      [offlineClinic, baseClinic, metroClinic],
      'availability',
      new Map([
        ['clinic-offline', 2],
        ['clinic-1', 1],
        ['clinic-metro', 2],
      ]),
    );
    expect(sortedClinics[0].id).toBe('clinic-metro');

    const locStepSrc = readAppFile('components/booking/BookingLocationStep.tsx');
    expect(locStepSrc.includes('By Clinic')).toBe(false);
    expect(locStepSrc.includes('By Doctor')).toBe(false);
    expect(locStepSrc.includes('browseMode')).toBe(false);
    expect(locStepSrc.includes('booking-any-provider-card')).toBe(false);
    expect(locStepSrc.includes('All Clinics')).toBe(true);
    expect(locStepSrc.includes('All Specialists')).toBe(false);
    expect(locStepSrc.includes('BookingLocationPickerModal')).toBe(true);
    expect(locStepSrc.includes('clinicMatchesLocationFilter')).toBe(true);

    const docStepSrc = readAppFile('components/booking/BookingDoctorStep.tsx');
    expect(docStepSrc.includes('booking-selected-location-banner')).toBe(true);
    expect(docStepSrc.includes('getClinicDoctors')).toBe(true);

    const footerSrc = readAppFile('components/booking/BookingStickyFooter.tsx');
    expect(footerSrc.includes('formatDoctorDisplayName(selectedDoctor.name)} · ${selectedClinicName')).toBe(true);
    expect(footerSrc.includes('Proceed to Provider')).toBe(true);

    const flowSrc = readAppFile('components/booking/useBookingFlow.ts');
    expect(flowSrc.includes('clinicAssignsProvider && canChooseAnyProvider')).toBe(true);
    expect(flowSrc.includes('providerEntryMode')).toBe(false);
    expect(flowSrc.includes('browseMode')).toBe(false);
    expect(flowSrc.includes('setCurrentStep(5)')).toBe(true);
  });

  test('11. UI Review Polish: compact primitives, mobile typography, clean card badges, right-aligned CTA, and safe role parsing', async () => {
    const buttonSrc = readAppFile('components/ui/Button.tsx');
    expect(buttonSrc).toContain("'compact'");
    expect(buttonSrc).toContain('theme.sizes.controlCompact');
    expect(buttonSrc).toContain('hitSlop={resolvedHitSlop}');
    expect(buttonSrc).not.toContain('Math.max(height, theme.sizes.touchTarget)');

    const chipSrc = readAppFile('components/ui/Chip.tsx');
    expect(chipSrc).toContain("'compact'");
    expect(chipSrc).toContain('theme.sizes.controlCompact');

    const filterBarSrc = readAppFile('components/ui/FilterChipBar.tsx');
    expect(filterBarSrc).toContain('FilterChipBarSize');
    expect(filterBarSrc).toContain("compact={resolvedSize === 'compact'}");

    const themedTextSrc = readAppFile('components/ui/ThemedText.tsx');
    expect(themedTextSrc).toContain('compactTypography');

    const locStepSrc = readAppFile('components/booking/BookingLocationStep.tsx');
    expect(locStepSrc).not.toContain("label=\"Members Only\" icon=\"lock\"");
    expect(locStepSrc).not.toContain('`${docCount}');
    expect(locStepSrc).toContain('variant="bodyMedium"');
    expect(locStepSrc).toContain('compact={isCompact}');
    expect(locStepSrc).toContain('strokeWidth={1.5}');
    expect(locStepSrc).toContain('iconStrokeWidth={1.5}');

    const docStepSrc = readAppFile('components/booking/BookingDoctorStep.tsx');
    expect(docStepSrc).not.toContain('`${clinicProviderCount}');

    const docCardSrc = readAppFile('components/booking/BookingDoctorCard.tsx');
    expect(docCardSrc).toContain('variant="bodyMedium"');
    expect(docCardSrc).toContain('compact={isCompact}');
    expect(docCardSrc).toContain('strokeWidth={1.5}');
    expect(docCardSrc).toContain('iconStrokeWidth={1.5}');

    const badgeSrc = readAppFile('components/ui/Badge.tsx');
    expect(badgeSrc).toContain('variant="caption"');
    expect(badgeSrc).toContain('strokeWidth={1.5}');

    const filterChipBarSrc = readAppFile('components/ui/FilterChipBar.tsx');
    expect(filterChipBarSrc).toContain("fontWeight: isActive ? '500' : '400'");

    const facCardSrc = readAppFile('components/booking/BookingFacilityCard.tsx');
    expect(facCardSrc).not.toContain('label="Members Only" icon="lock"');

    const footerSrc = readAppFile('components/booking/BookingStickyFooter.tsx');
    expect(footerSrc).toContain("alignItems: 'flex-end'");

    const joinModalSrc = readAppFile('components/clinics/ClinicJoinCodeModal.tsx');
    expect(joinModalSrc).toContain("outlineStyle: 'none'");

    const lockedCardSrc = readAppFile('components/clinics/GatedServiceCatalogLockedCard.tsx');
    expect(lockedCardSrc).not.toContain('GATED_CATALOG_STRINGS.lockedCard.scanQrCta');
    expect(lockedCardSrc).not.toContain('GATED_CATALOG_STRINGS.lockedCard.reassurance');

    const { parseOrganizationRoles } = await import('../services/discovery/discoveryService');
    expect(parseOrganizationRoles('["Employee","Dependent","Institutional Member"]')).toEqual([
      { id: 'employee', name: 'Employee', description: '' },
      { id: 'dependent', name: 'Dependent', description: '' },
      { id: 'institutional_member', name: 'Institutional Member', description: '' },
    ]);
    expect(parseOrganizationRoles('[]')).toEqual([
      { id: 'member', name: 'Member', description: 'General access.' },
    ]);
  });

  test('15. Member-only clinic join code & QR workflow replaces Request Clinic Approval and supports immediate booking while Pending Verification', () => {
    const discoverySrc = readAppFile('services/discovery/discoveryService.ts');
    expect(discoverySrc).toContain('refreshed.membershipStatus = resolvedStatus');
    expect(discoverySrc).toContain("refreshed.isJoined = resolvedStatus === 'active'");

    const lockedCardSrc = readAppFile('components/clinics/GatedServiceCatalogLockedCard.tsx');
    expect(lockedCardSrc).not.toContain('Request Clinic Approval');
    expect(lockedCardSrc).not.toContain('onRequestJoin');
    expect(lockedCardSrc).not.toContain('Invite Required');
    expect(lockedCardSrc).not.toContain('GATED_CATALOG_STRINGS.lockedCard.badge');
    expect(lockedCardSrc).not.toContain('Affiliated with');
    expect(lockedCardSrc).toContain('icon="userCheck"');
    expect(lockedCardSrc).toContain('onCancelRequest');
    expect(lockedCardSrc).toContain('isCancelling');
    expect(lockedCardSrc).toContain('Join request pending clinic verification');

    const sectionsSrc = readAppFile('components/clinics/ClinicDetailSections.tsx');
    expect(sectionsSrc).not.toContain('Request Clinic Approval');
    expect(sectionsSrc).not.toContain('Invite Required');
    expect(sectionsSrc).not.toContain('Invite Only');
    expect(sectionsSrc).toContain('!isLocked && isOffline');
    expect(sectionsSrc).toContain('label="Register Now"');
    expect(sectionsSrc).toContain('icon="userCheck"');
    expect(sectionsSrc).toContain('onEnterJoinCode');
    expect(sectionsSrc).toContain('Pending Verification');
    expect(sectionsSrc).toContain('Cancel join');

    const locationStepSrc = readAppFile('components/booking/BookingLocationStep.tsx');
    expect(locationStepSrc).toContain('testID="booking-location-filter-trigger"');
    expect(locationStepSrc).toContain('icon="navigation"');
    expect(locationStepSrc).not.toContain("? 'navigation'\n            : 'location'");

    const joinModalSrc = readAppFile('components/clinics/ClinicJoinCodeModal.tsx');
    expect(joinModalSrc).not.toContain('onRequestApproval');
    expect(joinModalSrc).not.toContain('Request Clinic Approval');
    expect(joinModalSrc).not.toContain('GATED_CATALOG_STRINGS.modal.cancelButton');
    expect(joinModalSrc).toContain('codeInputRow');
    expect(joinModalSrc).toContain('<IconButton');
    expect(joinModalSrc).toContain('tone="plain"');
    expect(joinModalSrc).toContain('join-code-scan-qr-btn');

    const bookingFlowSrc = readAppFile('components/booking/useBookingFlow.ts');
    expect(bookingFlowSrc).not.toContain('showJoinConsentModal');
    expect(bookingFlowSrc).not.toContain('handleOpenJoinRequestFromModal');
    expect(bookingFlowSrc).not.toContain('handleSubmitJoinRequest');

    for (const draftPath of [
      'navigation/screens/BookingDraft.screen.tsx',
      'navigation/screens/BookingDraft.screen.web.tsx',
    ]) {
      const draftSrc = readAppFile(draftPath);
      expect(draftSrc).not.toContain('<ClinicJoinConsentModal');
      expect(draftSrc).not.toContain('showJoinConsentModal');
      expect(draftSrc).not.toContain('onRequestApproval');
    }

    for (const detailsPath of [
      'navigation/screens/ClinicDetails.screen.tsx',
      'navigation/screens/ClinicDetails.screen.web.tsx',
    ]) {
      const detailsSrc = readAppFile(detailsPath);
      expect(detailsSrc).not.toContain('Request Clinic Approval');
      expect(detailsSrc).not.toContain('Invite Required');
      expect(detailsSrc).not.toContain('Pending Approval');
      expect(detailsSrc).toContain('Pending Verification');
      expect(detailsSrc).toContain('Cancel join');
      expect(detailsSrc).toContain('onEnterJoinCode');
    }

    const rescheduleSrc = readAppFile('navigation/screens/appointments/Reschedule.screen.tsx');
    expect(rescheduleSrc).toContain('bodyMedium');
    expect(rescheduleSrc).toContain('captionMedium');

    const summarySrc = readAppFile('components/booking/BookingReviewSummaryCard.tsx');
    expect(summarySrc).toContain('useBreakpoint');
    expect(summarySrc).toContain("size={isCompact ? 'xs' : 'sm'}");
    expect(summarySrc).toContain('iconRight="navigation"');

    const qrModalPolishSrc = readAppFile('components/clinics/ClinicReceptionQrModal.tsx');
    expect(qrModalPolishSrc).toContain('footerInlineRow');
    expect(qrModalPolishSrc).toContain('label="Upload QR"');
    expect(qrModalPolishSrc).toContain('label="Use Join Code"');
    expect(qrModalPolishSrc).toContain('qr-viewfinder-boundary');
    expect(qrModalPolishSrc).toContain('CameraView');
    expect(qrModalPolishSrc).toContain('useCameraPermissions');
    expect(qrModalPolishSrc).toContain('onBarcodeScanned');

    const patientAppConfig = readAppFile('app.config.ts');
    expect(patientAppConfig).toContain("'expo-camera'");
    expect(patientAppConfig).toContain('NSCameraUsageDescription');
  });

  test('13. Open public clinics do not require prior registration and auto-activate membership on booking', () => {
    const clinicSections = readAppFile('components/clinics/ClinicDetailSections.tsx');
    expect(clinicSections).toContain('No prior registration required');
    expect(clinicSections).toContain("variant={canBook ? 'ghost' : 'outline'}");

    const submitSrc = readFileSync(
      join(
        APP_ROOT,
        '../../services/patient-api/ClinicEz.Patient.Application/Features/BookingDrafts/Commands/SubmitBookingDraft/SubmitBookingDraftCommand.cs',
      ),
      'utf8',
    );
    expect(submitSrc).toContain(
      'clinic.IsGated ? ClinicMembershipStatus.Pending : ClinicMembershipStatus.Active',
    );
  });
});
