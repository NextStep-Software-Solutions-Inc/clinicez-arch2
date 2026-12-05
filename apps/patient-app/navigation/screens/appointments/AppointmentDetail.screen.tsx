import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  Animated,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  Share,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { StaticScreenProps } from '@react-navigation/native';
import { addMinutes, format, isToday, parseISO } from 'date-fns';
import { useAuth as useClerkAuth } from '@clerk/expo';
import AppointmentStatusBadge from '../../../components/appointments/AppointmentStatusBadge';
import { AppIcon } from '../../../components/ui/Icon';
import Button from '../../../components/ui/Button';
import CollapsibleHeader from '../../../components/ui/CollapsibleHeader';
import EmptyState from '../../../components/ui/EmptyState';
import IconButton from '../../../components/ui/IconButton';
import MarkdownText from '../../../components/ui/MarkdownText';
import { ResponsiveModal } from '../../../components/ui/ResponsiveModal';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import ThemedText from '../../../components/ui/ThemedText';
import {
  DETAIL_HEADER_OFFSET,
  DetailAmbientBackdrop,
  DetailHeroTitle,
  SquircleThumb,
} from '../../../components/discovery/DetailUiParts';
import {
  isTelehealthAppointment,
  resolveDisplayProviderName,
} from '../../../components/appointments/prepGuideModel';
import HomeOfflinePillBanner from '../../../components/home/HomeOfflinePillBanner';
import AfterVisitSummaryCard, {
  type LinkedVisitDocument,
} from '../../../components/records/AfterVisitSummaryCard';
import { useAppTheme } from '../../../contexts/ThemeContext';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { useNetworkOnline } from '../../../hooks/useNetworkOnline';
import { db } from '../../../db/index';
import {
  getAppointmentDetail,
  fetchAppointments,
  cancelAppointment,
} from '../../../services/appointments/appointmentsService';
import { fetchClinicDetailOnline } from '../../../services/discovery/discoveryService';
import type { AppointmentItem } from '../../../services/appointments/types';
import { usePatientId } from '../../../hooks/usePatientId';
import { dialog } from '../../../utils/dialog';

type Props = StaticScreenProps<{ appointmentId?: string; id?: string }>;

function formatIcsUtc(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
}

function extractCancellationReason(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const match = /Cancellation reason:\s*(.+)/i.exec(notes);
  return match?.[1]?.trim() || null;
}

function formatAttachmentBytes(bytes: number | null | undefined): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

export default function AppointmentDetailScreen({ route }: Props) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const navigation = useNavigation<any>();
  const { getToken } = useClerkAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const patientId = usePatientId();
  const { isOnline } = useNetworkOnline();
  const { isDesktop, width } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const stackClinicActions = width < 360;

  const horizontalPadding = isDesktop ? spacing.xl : spacing.lg;
  const chromeMaxWidth = isDesktop ? 1120 : undefined;

  const appointmentId = route.params?.appointmentId ?? (route.params as any)?.id ?? '';

  const scrollY = useRef(new Animated.Value(0)).current;

  const [item, setItem] = useState<AppointmentItem | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [isCanceling, setIsCanceling] = useState(false);
  const [showCalendarModal, setShowCalendarModal] = useState(false);
  const [clinicCoords, setClinicCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [liveClinicPhone, setLiveClinicPhone] = useState<string | null>(null);

  const loadAppointment = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!appointmentId) {
        setNotFound(true);
        setIsLoading(false);
        return;
      }

      const silent = Boolean(opts?.silent);
      let hadCached = false;

      try {
        const cached = await getAppointmentDetail(appointmentId, db);
        if (cached) {
          hadCached = true;
          setItem(cached);
          setNotFound(false);
          if (!silent) {
            setIsLoading(false);
          }
        }

        if (isOnline && patientId) {
          try {
            await fetchAppointments(patientId, db, () => getTokenRef.current());
            const refreshed = await getAppointmentDetail(appointmentId, db);
            if (refreshed) {
              setItem(refreshed);
              setNotFound(false);
              return;
            }
          } catch {
            // Keep cached appointment cleanly when background online refresh fails
          }
        }

        if (!cached) {
          setItem(null);
          setNotFound(true);
        }
      } catch {
        if (!hadCached) {
          setNotFound(true);
        }
      } finally {
        setIsLoading(false);
      }
    },
    [appointmentId, isOnline, patientId],
  );

  useFocusEffect(
    useCallback(() => {
      void loadAppointment();
    }, [loadAppointment]),
  );

  // Hydrate clinic coordinates and phone number cleanly for Directions & Call actions
  useEffect(() => {
    const clinicId = item?.clinic.id;
    if (!clinicId || !isOnline) return;

    let active = true;
    fetchClinicDetailOnline(() => getTokenRef.current(), clinicId, patientId ?? undefined)
      .then((detail) => {
        if (!active || !detail) return;
        if (
          typeof detail.latitude === 'number' &&
          Number.isFinite(detail.latitude) &&
          typeof detail.longitude === 'number' &&
          Number.isFinite(detail.longitude)
        ) {
          setClinicCoords({ lat: detail.latitude, lng: detail.longitude });
        }
        const phone = detail.contactNumber?.trim();
        if (phone) {
          setLiveClinicPhone(phone);
        }
      })
      .catch(() => {
        // Non-blocking enrichment
      });

    return () => {
      active = false;
    };
  }, [isOnline, item?.clinic.id, patientId]);

  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await loadAppointment({ silent: true });
    } finally {
      setIsRefreshing(false);
    }
  }, [loadAppointment]);

  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    navigation.navigate('Main', {
      screen: 'BottomTabs',
      params: { screen: 'AppointmentsScreen' },
    });
  };

  const resolvedCoords = useMemo(() => {
    if (
      typeof item?.clinic.latitude === 'number' &&
      Number.isFinite(item.clinic.latitude) &&
      typeof item?.clinic.longitude === 'number' &&
      Number.isFinite(item.clinic.longitude)
    ) {
      return { lat: item.clinic.latitude, lng: item.clinic.longitude };
    }
    return clinicCoords;
  }, [clinicCoords, item?.clinic.latitude, item?.clinic.longitude]);

  const handleGetDirections = () => {
    if (!item) return;
    const label = [item.clinic.name, item.clinic.address].filter(Boolean).join(', ');
    const query = resolvedCoords
      ? `${resolvedCoords.lat},${resolvedCoords.lng}`
      : label;
    const encodedQuery = encodeURIComponent(query);
    const url = Platform.select({
      ios: `http://maps.apple.com/?q=${encodedQuery}`,
      android: resolvedCoords
        ? `geo:${resolvedCoords.lat},${resolvedCoords.lng}?q=${encodedQuery}(${encodeURIComponent(item.clinic.name)})`
        : `geo:0,0?q=${encodedQuery}`,
      default: `https://www.google.com/maps/search/?api=1&query=${encodedQuery}`,
    });
    if (url) {
      Linking.openURL(url).catch(() => {});
    }
  };

  const clinicPhone = item?.clinic.phoneNumber?.trim() || liveClinicPhone || null;

  const handleCallClinic = () => {
    if (!clinicPhone) return;
    Linking.openURL(`tel:${clinicPhone}`).catch(() => {});
  };

  const handleViewClinicDetails = () => {
    if (!item?.clinic.id) return;
    navigation.navigate('Main', {
      screen: 'ClinicDetailsScreen',
      params: { clinicId: item.clinic.id, id: item.clinic.id },
    });
  };

  const hasAssignedProvider = Boolean(
    item?.provider.id &&
      item.provider.id !== 'local-pending' &&
      item.provider.id !== '00000000-0000-0000-0000-000000000000',
  );
  const handleViewProviderProfile = () => {
    if (!item || !hasAssignedProvider) return;
    navigation.navigate('Main', {
      screen: 'ProviderProfileScreen',
      params: { id: item.provider.id, providerId: item.provider.id },
    });
  };

  const handleReschedule = () => {
    if (!item) return;
    navigation.navigate('Main', {
      screen: 'RescheduleScreen',
      params: {
        appointmentId: item.id,
        id: item.id,
        clinicId: item.clinic.id,
        currentScheduledAt: item.scheduledAt,
      },
    });
  };

  const handleCancel = async () => {
    if (!item || isCanceling) return;
    const confirmed = await dialog.confirm({
      title: 'Cancel Appointment',
      message:
        'Are you sure you want to cancel this scheduled visit? This will release your reserved slot across the care network.',
      confirmLabel: 'Cancel Appointment',
      cancelLabel: 'Keep',
      destructive: true,
    });

    if (!confirmed) return;

    setIsCanceling(true);
    try {
      await cancelAppointment(item.id, 'Cancelled by patient', db, getToken, patientId);
      dialog.alert('Appointment Canceled', 'Your appointment has been canceled successfully.', [
        { text: 'OK', onPress: () => handleBack() },
      ]);
    } catch {
      dialog.alert(
        'Cancellation Failed',
        'Could not cancel your appointment right now. Please check your connection and try again.',
      );
    } finally {
      setIsCanceling(false);
    }
  };

  if (isLoading) {
    return (
      <SafeAreaView edges={[]} style={[styles.root, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          alwaysShowTitle
          title="Appointment Details"
          maxContentWidth={chromeMaxWidth}
          horizontalPadding={horizontalPadding}
          backAccessibilityLabel="Back to Appointments"
          onBackPress={handleBack}
        />
        <View
          style={[
            styles.scrollInner,
            {
              maxWidth: chromeMaxWidth,
              paddingHorizontal: horizontalPadding,
              paddingTop: spacing.lg,
              gap: spacing.lg,
            },
          ]}
        >
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </View>
      </SafeAreaView>
    );
  }

  if (notFound || !item) {
    return (
      <SafeAreaView edges={[]} style={[styles.root, { backgroundColor: colors.background }]}>
        <CollapsibleHeader
          scrollY={scrollY}
          alwaysShowTitle
          title="Appointment Details"
          maxContentWidth={chromeMaxWidth}
          horizontalPadding={horizontalPadding}
          backAccessibilityLabel="Back to Appointments"
          onBackPress={handleBack}
        />
        <View
          style={[
            styles.scrollInner,
            {
              flex: 1,
              paddingHorizontal: horizontalPadding,
              paddingTop: spacing['2xl'],
              maxWidth: chromeMaxWidth,
            },
          ]}
        >
          <EmptyState
            centered
            icon="calendarX"
            title="Appointment Not Found"
            message="This appointment may have been removed or is not yet available on this device."
            actionLabel="Back to Appointments"
            onActionPress={handleBack}
          />
        </View>
      </SafeAreaView>
    );
  }

  const isFinalStatus =
    item.status === 'canceled' || item.status === 'completed' || item.status === 'no_show';
  const isClosedStatus = item.status === 'canceled' || item.status === 'no_show';

  const isTimeSlotUnassigned = Boolean(item.isTimeSlotUnassigned);
  let parsedDate: Date | null = null;
  let dateLabel = '';
  let shortDateLabel = '';
  let timeLabel = '';
  let isTodayVisit = false;
  try {
    parsedDate = parseISO(item.scheduledAt);
    dateLabel = format(parsedDate, 'EEEE, MMMM d, yyyy');
    shortDateLabel = format(parsedDate, 'EEE, MMM d');
    timeLabel = isTimeSlotUnassigned ? '' : format(parsedDate, 'h:mm a');
    isTodayVisit = isToday(parsedDate);
  } catch {
    dateLabel = item.scheduledAt;
    shortDateLabel = item.scheduledAt;
  }

  const passCode = `#APT-${item.id.replace(/-/g, '').slice(0, 5).toUpperCase()}`;
  const displayProviderName = resolveDisplayProviderName(item.provider.name, item.status);

  const providerCredentialsLine = [
    item.provider.specialty || 'Healthcare Provider',
    ...(item.provider.credentials ?? []),
  ]
    .filter(Boolean)
    .join(' • ');

  const isVirtualAppointment = isTelehealthAppointment(item);
  const isYakapExempt =
    item.teleconsultPaymentPolicy === 'Exempt' ||
    item.teleconsultPaymentStatus === 'Exempt' ||
    item.paymentStatus === 'waived';

  const handleShareAppointment = async () => {
    const shareMessage = [
      `Appointment with ${displayProviderName}`,
      `${item.clinic.name}${!isVirtualAppointment && item.clinic.address ? ` (${item.clinic.address})` : ''}`,
      `${dateLabel}${timeLabel ? ` at ${timeLabel}` : ''}`,
      `Reference: ${passCode}`,
    ].join('\n');

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
          await navigator.share({
            title: `Appointment with ${displayProviderName}`,
            text: shareMessage,
            url: window.location.href,
          });
          return;
        }
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareMessage);
          dialog.alert('Summary Copied', 'Appointment summary copied to clipboard.');
          return;
        }
      } catch {
        return;
      }
      dialog.alert('Share Summary', shareMessage);
      return;
    }

    try {
      await Share.share({
        title: `Appointment with ${displayProviderName}`,
        message: shareMessage,
      });
    } catch {
      // Ignore native share sheet dismissal
    }
  };

  const buildCalendarEventDetails = () => {
    const start = parsedDate ?? new Date();
    const end = addMinutes(start, item.durationMinutes || 30);
    const summary = `Consultation with ${displayProviderName} — ${item.clinic.name}`;
    const location = isVirtualAppointment
      ? 'Virtual Teleconsultation'
      : [item.clinic.name, item.clinic.address].filter(Boolean).join(', ');
    const description = `${item.serviceType || 'Consultation'} (${passCode})`;
    return { start, end, summary, location, description };
  };

  const handleOpenGoogleCalendar = () => {
    const { start, end, summary, location, description } = buildCalendarEventDetails();
    const url =
      `https://calendar.google.com/calendar/render?action=TEMPLATE` +
      `&text=${encodeURIComponent(summary)}` +
      `&dates=${formatIcsUtc(start)}/${formatIcsUtc(end)}` +
      `&details=${encodeURIComponent(description)}` +
      `&location=${encodeURIComponent(location)}`;
    setShowCalendarModal(false);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    Linking.openURL(url).catch(() => {
      dialog.alert('Calendar Unavailable', 'Unable to open Google Calendar right now.');
    });
  };

  const handleOpenOutlookCalendar = () => {
    const { start, end, summary, location, description } = buildCalendarEventDetails();
    const url =
      `https://outlook.live.com/calendar/0/deeplink/compose?path=/calendar/action/compose&rru=addevent` +
      `&subject=${encodeURIComponent(summary)}` +
      `&startdt=${encodeURIComponent(start.toISOString())}` +
      `&enddt=${encodeURIComponent(end.toISOString())}` +
      `&body=${encodeURIComponent(description)}` +
      `&location=${encodeURIComponent(location)}`;
    setShowCalendarModal(false);
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    Linking.openURL(url).catch(() => {
      dialog.alert('Calendar Unavailable', 'Unable to open Outlook Calendar right now.');
    });
  };

  const handleSystemCalendarIcs = async () => {
    const { start, end, summary, location, description } = buildCalendarEventDetails();
    const icsLines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Clinic EZ//Patient Portal//EN',
      'BEGIN:VEVENT',
      `UID:${item.id}@clinicez.com`,
      `DTSTAMP:${formatIcsUtc(new Date())}`,
      `DTSTART:${formatIcsUtc(start)}`,
      `DTEND:${formatIcsUtc(end)}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `LOCATION:${escapeIcsText(location)}`,
      `DESCRIPTION:${escapeIcsText(description)}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const filename = `clinicez-appointment-${passCode.replace('#', '').toLowerCase()}.ics`;
    setShowCalendarModal(false);

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      try {
        const blob = new Blob([icsLines], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        dialog.alert('Calendar Export Failed', 'Unable to download the calendar event file.');
      }
      return;
    }

    try {
      const { File, Paths } = await import('expo-file-system');
      const Sharing = await import('expo-sharing');
      const icsFile = new File(Paths.cache, filename);
      icsFile.create({ overwrite: true });
      icsFile.write(icsLines);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(icsFile.uri, {
          mimeType: 'text/calendar',
          UTI: 'public.calendar-event',
          dialogTitle: 'Add to Calendar',
        });
        return;
      }
    } catch {
      // Fallback to native text share if calendar file sharing fails
    }

    try {
      await Share.share({
        title: summary,
        message: `${summary}\n${dateLabel}${timeLabel ? ` at ${timeLabel}` : ''}\n${location}\n${passCode}`,
      });
    } catch {
      // Ignore native share sheet dismissal
    }
  };

  const handleAddToCalendar = () => {
    if (isTimeSlotUnassigned) {
      dialog.alert(
        'Time Not Confirmed Yet',
        'Your clinic will assign a doctor and exact time slot soon. You can add this visit to your calendar once confirmed.',
      );
      return;
    }
    setShowCalendarModal(true);
  };

  const hasRealBilling =
    item.invoiceAmount != null ||
    item.paymentStatus != null ||
    (isVirtualAppointment && Boolean(item.teleconsultPaymentPolicy));

  const billingTitle =
    item.invoiceAmount != null
      ? `${item.currency ?? 'PHP'} ${item.invoiceAmount.toFixed(2)}`
      : isVirtualAppointment && item.teleconsultPaymentPolicy
        ? `${item.teleconsultPaymentPolicy} Teleconsultation`
        : 'Payment Status';

  const billingStatusLabel =
    item.paymentStatus === 'paid'
      ? 'Paid'
      : item.paymentStatus === 'waived'
        ? 'Waived'
        : item.paymentStatus === 'unpaid'
          ? 'Unpaid'
          : null;
  const isPaidOrWaived = item.paymentStatus === 'paid' || item.paymentStatus === 'waived';

  const isPendingVisit = item.status === 'pending' || item.status === 'action_required';
  const isConfirmedVisit = item.status === 'confirmed';
  const showHeaderShareAndCal = !isClosedStatus;
  const showHeaderCalendar = !isFinalStatus && !isTimeSlotUnassigned;
  const isCompactFooter = width < 520;
  const isVeryNarrow = width < 360;
  const cancellationReason = extractCancellationReason(item.notes);

  const subjectText = (item.subject ?? '').trim();
  const detailText = (item.chiefComplaint || item.notes || '').trim();
  const hasVisitReason = Boolean(subjectText || detailText);
  const showDetailNotes =
    detailText.length > 0 && detailText.toLowerCase() !== subjectText.toLowerCase();
  const hasConsultationDetails = hasVisitReason || hasRealBilling;

  const hasClinicalSummary = Boolean(
    item.clinicalAssessment || item.doctorPlan || item.prescriptionsSummary,
  );
  const isCompletedSummary = item.status === 'completed' && hasClinicalSummary;
  const rxVerifyUrl = item.prescriptionPublicVerificationUrl?.trim() || null;

  const completedLinkedDocs: LinkedVisitDocument[] = [];
  if (rxVerifyUrl) {
    completedLinkedDocs.push({
      id: 'rx-verify',
      type: 'prescription',
      title: 'Verify Digital E-Prescription',
      subtitle: 'Open official prescription verification record',
      onPress: () => {
        Linking.openURL(rxVerifyUrl).catch(() => {});
      },
    });
  }

  const headerActions = showHeaderShareAndCal ? (
    <View style={[styles.navActions, { gap: spacing.xs }]}>
      <IconButton
        icon="share"
        tone="outline"
        size={18}
        hitSize={34}
        accessibilityLabel="Share appointment"
        tooltipPlacement="bottom"
        onPress={() => void handleShareAppointment()}
      />
      {showHeaderCalendar ? (
        <IconButton
          icon="calendarPlus"
          tone="outline"
          size={18}
          hitSize={34}
          accessibilityLabel="Add to Calendar"
          tooltipPlacement="bottom"
          onPress={handleAddToCalendar}
        />
      ) : null}
    </View>
  ) : null;

  const handleBookAgain = () => {
    navigation.navigate('Main', {
      screen: 'BookingDraftScreen',
      params: {
        clinicId: item.clinic.id,
        providerId: hasAssignedProvider ? item.provider.id : undefined,
      },
    });
  };

  const heroSection = (
    <View style={{ gap: spacing.xs, marginTop: spacing.xs }}>
      <View style={[styles.statusLeftCluster, { gap: spacing.sm }]}>
        <AppointmentStatusBadge status={item.status} size="sm" />
        <ThemedText variant="captionBold" color="textSecondary">
          Ref {passCode}
        </ThemedText>
      </View>
      <DetailHeroTitle>
        {isVirtualAppointment
          ? 'Virtual Teleconsultation'
          : item.serviceType || 'Clinic Consultation'}
      </DetailHeroTitle>
      <View style={[styles.heroScheduleRow, { gap: spacing.xs, marginTop: spacing.xxs }]}>
        <AppIcon name="calendar" size={15} color="primaryText" />
        <ThemedText variant="small" color="textSecondary" style={styles.flexOne}>
          {isTimeSlotUnassigned
            ? `${dateLabel} · Time TBD by clinic`
            : `${isTodayVisit ? 'Today · ' : ''}${dateLabel}${timeLabel ? ` · ${timeLabel}` : ''} · ${item.durationMinutes} min`}
        </ThemedText>
      </View>
    </View>
  );

  const statusPrimarySection = isPendingVisit ? (
    <View
      testID="appointment-detail-pending-card"
      style={{
        borderRadius: radii.lg,
        padding: spacing.md,
        gap: spacing.xs,
        backgroundColor: colors.warningBg,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <AppIcon name="clock" size={18} color="warningText" />
        <ThemedText variant="bodyBold" color="warningText">
          {item.status === 'action_required'
            ? 'Clinic Action Required'
            : 'Awaiting Clinic Confirmation'}
        </ThemedText>
      </View>
      <ThemedText variant="small" color="warningText">
        {isTimeSlotUnassigned
          ? `${item.clinic.name} will assign an available practitioner and confirm your exact appointment slot soon.`
          : isVirtualAppointment
            ? `Your telehealth room link will unlock once ${item.clinic.name} confirms your request.`
            : `Your visit request is pending confirmation from ${item.clinic.name}.`}
      </ThemedText>
    </View>
  ) : isClosedStatus ? (
    <View
      testID="appointment-detail-closed-card"
      style={{
        borderRadius: radii.lg,
        padding: spacing.md,
        gap: spacing.md,
        backgroundColor: colors.surfaceSubtle,
      }}
    >
      <View style={{ gap: spacing.xxs }}>
        <ThemedText variant="h3" color="text">
          {item.status === 'canceled' ? 'Appointment Canceled' : 'Missed Appointment'}
        </ThemedText>
        <ThemedText variant="small" color="textSecondary">
          {cancellationReason
            ? `Reason: ${cancellationReason}`
            : item.status === 'canceled'
              ? 'This visit slot was released and is no longer active.'
              : 'This scheduled appointment window has closed.'}
        </ThemedText>
      </View>

      <Button
        label="Book Again"
        variant="primary"
        size="md"
        shape="pill"
        icon="calendarPlus"
        fullWidth
        accessibilityLabel="Book another appointment"
        onPress={handleBookAgain}
      />
    </View>
  ) : isConfirmedVisit && isVirtualAppointment ? (
    <View
      testID="appointment-detail-teleconsult-card"
      style={{
        borderRadius: radii.lg,
        padding: spacing.md,
        gap: spacing.sm,
        backgroundColor: colors.primarySubtle,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <AppIcon name="video" size={18} color="primaryText" />
        <ThemedText variant="h3">Ready for Video Consultation</ThemedText>
      </View>
      <ThemedText variant="small" color="textSecondary">
        Join the virtual waiting room ahead of time for camera preview and physician admission.
      </ThemedText>
      <View style={{ marginTop: spacing.xxs }}>
        <Button
          label="Enter Teleconsult Waiting Room"
          variant="primary"
          size="lg"
          shape="pill"
          fullWidth
          icon="video"
          accessibilityLabel="Enter Teleconsult Waiting Room"
          onPress={() =>
            navigation.navigate('Main', {
              screen: 'TeleconsultWaitingRoomScreen',
              params: {
                appointmentId: item.id,
                callId: item.callId ?? undefined,
                clinicianName: displayProviderName,
                scheduledTime: isTimeSlotUnassigned
                  ? `${dateLabel} (Time TBD)`
                  : `${dateLabel} ${timeLabel}`,
                paymentPolicy:
                  (item.teleconsultPaymentPolicy as 'Prepaid' | 'Postpaid' | 'Exempt' | undefined) ?? 'Prepaid',
                paymentStatus:
                  item.teleconsultPaymentStatus === 'Paid'
                    ? 'Paid'
                    : item.teleconsultPaymentStatus === 'Exempt'
                      ? 'Exempt'
                      : item.teleconsultPaymentStatus === 'Overridden'
                        ? 'Overridden'
                        : 'Unpaid',
                isYakapExempt,
              },
            })
          }
        />
      </View>
    </View>
  ) : isConfirmedVisit ? (
    <View testID="appointment-detail-arrival-reminder" style={{ gap: spacing.xxs }}>
      <ThemedText variant="captionBold" color="textMuted">
        BEFORE YOUR VISIT
      </ThemedText>
      <ThemedText variant="small" color="textSecondary">
        Please arrive 10–15 minutes early and share reference {passCode} at {item.clinic.name} reception.
      </ThemedText>
    </View>
  ) : null;

  const providerAndClinicSection = (
    <View style={{ gap: spacing.lg }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View provider ${displayProviderName}`}
        disabled={!hasAssignedProvider}
        onPress={handleViewProviderProfile}
        style={(state: any) => [
          styles.interactiveRow,
          {
            borderRadius: radii.lg,
            padding: spacing.xs,
            marginHorizontal: -spacing.xs,
            backgroundColor:
              hasAssignedProvider && state.hovered ? colors.surfaceSubtle : colors.transparent,
            opacity: state.pressed && hasAssignedProvider ? 0.85 : 1,
          },
          Platform.OS === 'web' && hasAssignedProvider
            ? ({ cursor: 'pointer' } as unknown as ViewStyle)
            : null,
        ]}
      >
        <SquircleThumb
          name={displayProviderName}
          logoUrl={item.provider.avatarUrl}
          size={52}
        />

        <View style={styles.doctorTextColumn}>
          <ThemedText variant="h3">{displayProviderName}</ThemedText>
          <ThemedText variant="small" color="textSecondary" style={{ marginTop: 2 }}>
            {hasAssignedProvider ? providerCredentialsLine : 'Clinic assigns provider on confirmation'}
          </ThemedText>
          {item.provider.rating > 0 ? (
            <View style={styles.ratingRow}>
              <AppIcon name="star" size={13} color="warning" />
              <ThemedText variant="captionBold" style={{ marginLeft: spacing.xs }}>
                {item.provider.rating.toFixed(1)}
              </ThemedText>
            </View>
          ) : null}
        </View>

        {hasAssignedProvider ? (
          <AppIcon name="forward" size={18} color="textMuted" />
        ) : null}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`View clinic ${item.clinic.name}`}
        onPress={handleViewClinicDetails}
        style={(state: any) => [
          styles.interactiveRow,
          {
            borderRadius: radii.lg,
            padding: spacing.xs,
            marginHorizontal: -spacing.xs,
            backgroundColor: state.hovered ? colors.surfaceSubtle : colors.transparent,
            opacity: state.pressed ? 0.85 : 1,
          },
          Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
        ]}
      >
        <View style={styles.iconLineWrap}>
          <AppIcon
            name={isVirtualAppointment ? 'video' : 'building'}
            size={18}
            color="primaryText"
          />
        </View>
        <View style={{ flex: 1, marginLeft: spacing.sm }}>
          <ThemedText variant="smallBold">{item.clinic.name}</ThemedText>
          {isVirtualAppointment ? (
            <ThemedText variant="small" color="textSecondary" style={{ marginTop: 2 }}>
              Online Video Consultation
            </ThemedText>
          ) : item.clinic.address ? (
            <ThemedText variant="small" color="textSecondary" style={{ marginTop: 2 }}>
              {item.clinic.address}
            </ThemedText>
          ) : null}
        </View>
        <AppIcon name="forward" size={16} color="textMuted" />
      </Pressable>

      {(clinicPhone || (!isVirtualAppointment && !isClosedStatus)) ? (
        <View
          style={[
            stackClinicActions ? styles.doctorActionsStacked : styles.doctorActionsRow,
            { gap: spacing.sm },
          ]}
        >
          {clinicPhone ? (
            <View
              style={
                stackClinicActions || isVirtualAppointment || isClosedStatus
                  ? styles.fullSlot
                  : styles.equalSlot
              }
            >
              <Button
                label="Call Clinic"
                variant="outline"
                size="md"
                shape="pill"
                icon="phone"
                fullWidth
                accessibilityLabel="Call Clinic"
                onPress={handleCallClinic}
              />
            </View>
          ) : null}

          {!isVirtualAppointment && !isClosedStatus ? (
            <View style={stackClinicActions || !clinicPhone ? styles.fullSlot : styles.equalSlot}>
              <Button
                label="Directions"
                variant="outline"
                size="md"
                shape="pill"
                icon="cornerUpRight"
                fullWidth
                accessibilityLabel="Get Directions to Clinic"
                onPress={handleGetDirections}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  const sectionDividerStyle = {
    borderTopWidth: sizes.borderWidth,
    borderTopColor: colors.borderLight,
    paddingTop: spacing.lg,
  };

  const consultationDetailsSection = hasConsultationDetails ? (
    <View
      style={[
        { gap: spacing.md },
        statusPrimarySection ? sectionDividerStyle : null,
      ]}
    >
      <ThemedText variant="h3">Consultation Details</ThemedText>

      {hasVisitReason ? (
        <View style={{ gap: spacing.xxs }}>
          <ThemedText variant="captionBold" color="textMuted">
            Reason for Visit
          </ThemedText>
          <ThemedText variant="smallBold">
            {subjectText || detailText}
          </ThemedText>
          {showDetailNotes ? (
            <MarkdownText
              size="small"
              compact
              color={colors.textSecondary}
              style={{ marginTop: spacing.xs }}
            >
              {detailText}
            </MarkdownText>
          ) : null}
        </View>
      ) : null}

      {hasRealBilling ? (
        <View style={[styles.insuranceTopRow, { gap: spacing.sm }]}>
          <View style={styles.flexOne}>
            <ThemedText variant="captionBold" color="textMuted" style={{ marginBottom: spacing.xxs }}>
              Payment
            </ThemedText>
            <ThemedText variant="smallBold">{billingTitle}</ThemedText>
          </View>
          {billingStatusLabel ? (
            <ThemedText
              variant="smallBold"
              color={isPaidOrWaived ? 'successText' : 'textSecondary'}
            >
              {billingStatusLabel}
            </ThemedText>
          ) : null}
        </View>
      ) : null}
    </View>
  ) : null;

  const clinicalSummarySection = isCompletedSummary ? (
    <View style={sectionDividerStyle}>
      <AfterVisitSummaryCard
        consultation={{
          id: item.id,
          visitDate: item.scheduledAt,
          visitType: item.serviceType,
          clinicName: item.clinic.name,
          clinicId: item.clinic.id,
          doctorName: displayProviderName,
          doctorSpecialty: item.provider.specialty,
          chiefComplaint: item.chiefComplaint,
          primaryDiagnosis: item.clinicalAssessment || undefined,
          treatmentPlan: item.doctorPlan || undefined,
        }}
        linkedDocuments={completedLinkedDocs}
        onBookFollowUp={handleBookAgain}
      />
    </View>
  ) : hasClinicalSummary ? (
    <View style={[sectionDividerStyle, { gap: spacing.sm }]}>
      <ThemedText variant="h3">Clinical Visit Summary</ThemedText>
      {item.clinicalAssessment ? (
        <MarkdownText size="small" compact color={colors.text}>
          {item.clinicalAssessment}
        </MarkdownText>
      ) : null}
      {item.doctorPlan ? (
        <MarkdownText size="small" compact color={colors.textSecondary}>
          {item.doctorPlan}
        </MarkdownText>
      ) : null}
      {item.prescriptionsSummary ? (
        <ThemedText variant="smallBold" color="primaryText">
          {item.prescriptionsSummary}
        </ThemedText>
      ) : null}
      {rxVerifyUrl ? (
        <View style={{ alignItems: 'flex-start', marginTop: spacing.xs }}>
          <Button
            label="Verify E-Prescription"
            variant="outline"
            size="sm"
            shape="pill"
            icon="externalLink"
            onPress={() => {
              Linking.openURL(rxVerifyUrl).catch(() => {});
            }}
          />
        </View>
      ) : null}
    </View>
  ) : null;

  const attachedDocumentsSection =
    item.attachedDocuments.length > 0 ? (
      <View style={[sectionDividerStyle, { gap: spacing.sm }]}>
        <ThemedText variant="h3">
          Attached Documents ({item.attachedDocuments.length})
        </ThemedText>
        <View>
          {item.attachedDocuments.map((doc, idx) => {
            const sizeText = formatAttachmentBytes(doc.sizeBytes);
            const metaLine = [
              sizeText,
              doc.uploadedBy === 'clinic' ? 'From Clinic' : 'Uploaded by Patient',
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <View
                key={doc.id}
                style={{
                  paddingVertical: spacing.sm,
                  borderTopWidth: idx === 0 ? 0 : sizes.borderWidth,
                  borderTopColor: colors.borderLight,
                }}
              >
                <ThemedText variant="smallBold">{doc.name}</ThemedText>
                <ThemedText variant="caption" color="textSecondary" style={{ marginTop: 2 }}>
                  {metaLine}
                </ThemedText>
              </View>
            );
          })}
        </View>
      </View>
    ) : null;

  const hasRightRail = Boolean(statusPrimarySection || consultationDetailsSection);

  return (
    <SafeAreaView
      edges={[]}
      style={[styles.root, { backgroundColor: colors.background }]}
    >
      <CollapsibleHeader
        scrollY={scrollY}
        title={displayProviderName}
        subtitle={
          isTimeSlotUnassigned
            ? `${shortDateLabel} • Time TBD`
            : timeLabel
              ? `${shortDateLabel} • ${timeLabel}`
              : shortDateLabel
        }
        revealRange={[48, 112]}
        overlay
        maxContentWidth={chromeMaxWidth}
        horizontalPadding={horizontalPadding}
        backAccessibilityLabel="Back to Appointments"
        onBackPress={handleBack}
        right={headerActions}
      />

      <Animated.ScrollView
        style={[
          styles.flex,
          Platform.OS === 'web'
            ? ({ overscrollBehavior: 'none' } as unknown as ViewStyle)
            : null,
        ]}
        overScrollMode="never"
        bounces={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: Platform.OS !== 'web' },
        )}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: horizontalPadding,
            paddingTop: insets.top + DETAIL_HEADER_OFFSET + spacing.xs,
            paddingBottom: isOnline ? spacing['2xl'] : 88,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <DetailAmbientBackdrop height={insets.top + 220} />

        <View style={[styles.scrollInner, { maxWidth: chromeMaxWidth, gap: spacing.lg }]}>
          {heroSection}

          {isDesktop && hasRightRail ? (
            <View style={[styles.desktopGrid, sectionDividerStyle, { gap: spacing['2xl'] }]}>
              <View style={[styles.primaryCol, { gap: spacing.xl }]}>
                {providerAndClinicSection}
                {clinicalSummarySection}
                {attachedDocumentsSection}
              </View>

              <View
                style={[
                  styles.secondaryCol,
                  { gap: spacing.lg },
                  Platform.OS === 'web'
                    ? ({
                        position: 'sticky',
                        top: DETAIL_HEADER_OFFSET + spacing.md,
                      } as unknown as ViewStyle)
                    : null,
                ]}
              >
                {statusPrimarySection}
                {consultationDetailsSection}
              </View>
            </View>
          ) : (
            <View style={{ gap: spacing.xl }}>
              {statusPrimarySection ? (
                <View style={sectionDividerStyle}>{statusPrimarySection}</View>
              ) : null}
              <View style={sectionDividerStyle}>{providerAndClinicSection}</View>
              {consultationDetailsSection}
              {clinicalSummarySection}
              {attachedDocumentsSection}
            </View>
          )}
        </View>
      </Animated.ScrollView>

      {!isFinalStatus ? (
        <View
          testID="appointment-detail-sticky-footer"
          style={[
            styles.stickyFooterOuter,
            {
              backgroundColor: colors.card,
              borderTopColor: colors.borderLight,
              borderTopWidth: sizes.borderWidth,
              paddingHorizontal: horizontalPadding,
              paddingTop: spacing.md,
              paddingBottom: spacing.md + insets.bottom,
            },
          ]}
        >
          <View
            style={[
              styles.stickyFooterInner,
              {
                maxWidth: chromeMaxWidth,
                justifyContent: isCompactFooter ? 'space-between' : 'flex-end',
                gap: spacing.sm,
              },
            ]}
          >
            <Button
              label={
                isCanceling ? 'Canceling...' : isCompactFooter ? 'Cancel' : 'Cancel Appointment'
              }
              variant="dangerGhost"
              size={isCompactFooter ? 'md' : 'lg'}
              shape="pill"
              loading={isCanceling}
              disabled={isCanceling}
              accessibilityLabel="Cancel Appointment"
              onPress={handleCancel}
            />

            <Button
              label={isVeryNarrow ? 'Reschedule' : 'Reschedule Appointment'}
              variant={isConfirmedVisit && isVirtualAppointment ? 'outline' : 'primary'}
              size={isCompactFooter ? 'md' : 'lg'}
              shape="pill"
              icon="calendar"
              disabled={isCanceling}
              accessibilityLabel="Reschedule Appointment"
              style={isCompactFooter ? styles.flex : undefined}
              onPress={handleReschedule}
            />
          </View>
        </View>
      ) : null}

      <ResponsiveModal
        visible={showCalendarModal}
        onClose={() => setShowCalendarModal(false)}
        title="Add to Calendar"
        subtitle="Open your calendar directly or save an event file."
        maxWidth={440}
        testID="appointment-detail-calendar-modal"
      >
        <View>
          {[
            {
              key: 'google',
              icon: 'calendar' as const,
              title: 'Google Calendar',
              subtitle: 'Open directly with pre-filled event details',
              onPress: handleOpenGoogleCalendar,
            },
            {
              key: 'outlook',
              icon: 'externalLink' as const,
              title: 'Outlook Calendar',
              subtitle: 'Open in Outlook Web or Microsoft 365 Calendar',
              onPress: handleOpenOutlookCalendar,
            },
            {
              key: 'system',
              icon: 'download' as const,
              title: Platform.OS === 'web' ? 'Apple Calendar / Download .ics' : 'Apple / Device Calendar',
              subtitle:
                Platform.OS === 'web'
                  ? 'Save an .ics file for Apple Calendar or desktop apps'
                  : 'Open in device Calendar app (.ics)',
              onPress: () => void handleSystemCalendarIcs(),
            },
          ].map((option, idx) => (
            <Pressable
              key={option.key}
              accessibilityRole="button"
              accessibilityLabel={option.title}
              onPress={option.onPress}
              style={(state: any) => [
                styles.interactiveRow,
                {
                  paddingVertical: spacing.md,
                  paddingHorizontal: spacing.sm,
                  borderRadius: radii.lg,
                  borderTopWidth: idx === 0 ? 0 : sizes.borderWidth,
                  borderTopColor: colors.borderLight,
                  backgroundColor: state.hovered ? colors.surfaceSubtle : colors.transparent,
                  opacity: state.pressed ? 0.8 : 1,
                },
                Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
              ]}
            >
              <AppIcon name={option.icon} size={18} color="primaryText" />
              <View style={{ flex: 1, marginLeft: spacing.md }}>
                <ThemedText variant="smallBold">{option.title}</ThemedText>
                <ThemedText variant="caption" color="textSecondary" style={{ marginTop: 2 }}>
                  {option.subtitle}
                </ThemedText>
              </View>
              <AppIcon name="forward" size={16} color="textMuted" />
            </Pressable>
          ))}
        </View>
      </ResponsiveModal>

      <HomeOfflinePillBanner
        isOnline={isOnline}
        bottomOffset={!isFinalStatus ? (!isDesktop ? 88 : 84) : (!isDesktop ? 24 : 16)}
      />
    </SafeAreaView>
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
  flexOne: {
    flex: 1,
    minWidth: 0,
  },
  navActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  scrollContent: {
    position: 'relative',
    width: '100%',
  },
  scrollInner: {
    width: '100%',
    alignSelf: 'center',
  },
  desktopGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  primaryCol: {
    flex: 1,
    minWidth: 0,
  },
  secondaryCol: {
    width: 360,
    flexShrink: 0,
  },
  iconLineWrap: {
    height: 18,
    justifyContent: 'center',
    flexShrink: 0,
  },
  statusLeftCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  heroScheduleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  interactiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  doctorTextColumn: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },
  ratingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 3,
  },
  doctorActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  doctorActionsStacked: {
    flexDirection: 'column',
  },
  equalSlot: {
    flex: 1,
    minWidth: 0,
  },
  fullSlot: {
    width: '100%',
  },
  insuranceTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stickyFooterOuter: {
    width: '100%',
  },
  stickyFooterInner: {
    width: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
  },
});
