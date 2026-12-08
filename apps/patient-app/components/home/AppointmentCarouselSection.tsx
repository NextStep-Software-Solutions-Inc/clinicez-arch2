import React, { memo, useMemo, useState } from 'react';
import {
  FlatList,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { format, isToday, isTomorrow, parseISO } from 'date-fns';
import { AppIcon } from '../ui/Icon';
import { extractInitials } from './HomeHeader';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';
import { resolvePublicMediaUrl } from '../../services/config/appConfig';
import type {
  HomeAppointmentCardDto,
  HomeAppointmentsSectionDto,
} from '../../services/api/homeApi';

export interface AppointmentCarouselSectionProps {
  section: HomeAppointmentsSectionDto;
  checkingInId?: string | null;
  onBookAppointmentPress: () => void;
  onExploreClinicsPress: () => void;
  onViewAllPress: () => void;
  onViewHistoryPress: () => void;
  onAppointmentPress: (item: HomeAppointmentCardDto) => void;
  onCheckInPress?: (item: HomeAppointmentCardDto) => void;
  onDirectionsPress: (item: HomeAppointmentCardDto) => void;
}

function formatDayBadge(iso: string): string {
  try {
    const d = parseISO(iso);
    if (isToday(d)) return 'Today';
    if (isTomorrow(d)) return 'Tomorrow';
    return format(d, 'MMM d');
  } catch {
    return 'Scheduled';
  }
}

function formatScheduleWindow(scheduledIso: string, isTimeSlotUnassigned?: boolean): string {
  try {
    const d = parseISO(scheduledIso);
    const dayPrefix = isToday(d) ? 'Today' : isTomorrow(d) ? 'Tomorrow' : format(d, 'EEE, MMM d');
    if (isTimeSlotUnassigned) {
      return `${dayPrefix} · Time TBD`;
    }
    return `${dayPrefix}, ${format(d, 'h:mm a')}`;
  } catch {
    return 'Upcoming visit';
  }
}

function AppointmentCarouselCard({
  item,
  cardWidth,
  isSingle,
  onPress,
  onDirections,
}: {
  item: HomeAppointmentCardDto;
  cardWidth: number;
  isSingle: boolean;
  onPress: () => void;
  onDirections: () => void;
}) {
  const { colors, typography, radii, spacing } = useClinicalEmpathyTheme();
  const dayBadge = useMemo(() => formatDayBadge(item.scheduledAt), [item.scheduledAt]);
  const scheduleLabel = useMemo(
    () => formatScheduleWindow(item.scheduledAt, item.isTimeSlotUnassigned),
    [item.isTimeSlotUnassigned, item.scheduledAt],
  );
  const providerInitials = useMemo(() => extractInitials(item.providerName), [item.providerName]);
  const clinicMeta = item.clinicAddress
    ? `${item.clinicName} • ${item.clinicAddress}`
    : item.clinicName;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={Platform.OS === 'web' ? undefined : 'button'}
      accessibilityLabel={`Appointment with ${item.providerName} at ${item.clinicName}`}
      style={({ pressed }) => [
        styles.carouselCard,
        {
          width: isSingle ? '100%' : cardWidth,
          backgroundColor: colors.surface,
          borderColor: colors.borderSubtle,
          borderRadius: radii.xl,
          padding: spacing.base,
          gap: spacing.md,
          opacity: pressed ? 0.94 : 1,
        },
      ]}
    >
      <View style={[styles.cardTopRow, { gap: spacing.sm }]}>
        <View style={[styles.facilityRow, { gap: spacing.xs }]}>
          <AppIcon name="building" size={14} color={colors.primary} />
          <Text
            numberOfLines={1}
            style={[typography.bodySmMedium, styles.facilityText, { color: colors.bodyText }]}
          >
            {clinicMeta}
          </Text>
        </View>

        <View
          style={[
            styles.dayPill,
            {
              backgroundColor: colors.mintSoftBg,
              borderRadius: radii.full,
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.xs,
            },
          ]}
        >
          <Text style={[typography.labelSm, { color: colors.primary }]}>{dayBadge}</Text>
        </View>
      </View>

      <View style={[styles.providerRow, { gap: spacing.md }]}>
        <View
          style={[
            styles.providerAvatarWrap,
            {
              borderRadius: radii.full,
              backgroundColor: colors.mintSoftBg,
              borderColor: colors.borderSubtle,
            },
          ]}
        >
          {(() => {
            const avatarUri = resolvePublicMediaUrl(item.providerAvatarUrl);
            return avatarUri ? (
              <Image
                source={{ uri: avatarUri }}
                style={[styles.providerAvatarImg, { borderRadius: radii.full }]}
              />
            ) : (
              <Text style={[typography.labelLg, { color: colors.primary }]}>
                {providerInitials}
              </Text>
            );
          })()}
        </View>

        <View style={[styles.providerInfo, { gap: spacing.xxs }]}>
          <Text numberOfLines={1} style={[typography.cardTitle, { color: colors.navyText }]}>
            {item.providerName}
          </Text>
          <Text numberOfLines={1} style={[typography.bodySm, { color: colors.bodyText }]}>
            {item.providerSpecialty}
          </Text>
          <View style={[styles.timeRow, { gap: spacing.xs, marginTop: spacing.xxs }]}>
            <AppIcon name="clock" size={13} color={colors.primary} />
            <Text
              numberOfLines={1}
              style={[typography.bodySmMedium, styles.facilityText, { color: colors.primary }]}
            >
              {scheduleLabel}
            </Text>
          </View>
        </View>
      </View>

      <View style={[styles.ctaRow, { gap: spacing.sm }]}>
        <Pressable
          onPress={(e) => {
            e.stopPropagation?.();
            onPress();
          }}
          accessibilityRole="button"
          accessibilityLabel={`View details for appointment with ${item.providerName}`}
          style={({ pressed }) => [
            styles.primaryActionBtn,
            {
              backgroundColor: colors.primary,
              borderRadius: radii.full,
              gap: spacing.xs,
              opacity: pressed ? 0.86 : 1,
            },
          ]}
        >
          <AppIcon name="calendarCheck" size={16} color={colors.onPrimary} />
          <Text style={[typography.labelMd, { color: colors.onPrimary }]}>View Details</Text>
        </Pressable>

        <Pressable
          onPress={(e) => {
            e.stopPropagation?.();
            onDirections();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Get directions to ${item.clinicName}`}
          style={({ pressed }) => [
            styles.secondaryActionBtn,
            {
              backgroundColor: colors.surfaceLow,
              borderRadius: radii.full,
              gap: spacing.xs,
              opacity: pressed ? 0.82 : 1,
            },
          ]}
        >
          <AppIcon name="navigation" size={15} color={colors.primary} />
          <Text style={[typography.labelMd, { color: colors.primary }]}>Directions</Text>
        </Pressable>
      </View>
    </Pressable>
  );
}

function AppointmentCarouselSectionComponent({
  section,
  onBookAppointmentPress,
  onExploreClinicsPress,
  onViewAllPress,
  onViewHistoryPress,
  onAppointmentPress,
  onDirectionsPress,
}: AppointmentCarouselSectionProps) {
  const { colors, typography, radii, spacing } = useClinicalEmpathyTheme();
  const { width: viewportWidth } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState<number>(0);

  const hasActive = section.carouselState === 'active' && section.upcomingItems.length > 0;
  const isFirstTime = section.carouselState === 'first_time';

  const peekCardWidth = useMemo(() => {
    const base = containerWidth > 0 ? containerWidth : Math.min(viewportWidth - spacing.lg * 2, 560);
    return Math.max(260, base - 24);
  }, [containerWidth, spacing.lg, viewportWidth]);

  return (
    <View
      onLayout={(e) => setContainerWidth(e.nativeEvent.layout.width)}
      style={{ gap: spacing.sm }}
    >
      <View style={styles.sectionHeader}>
        <View style={[styles.headerLeft, { gap: spacing.sm }]}>
          <Text style={[typography.headlineSm, { color: colors.navyText }]}>Appointments</Text>
          {hasActive ? (
            <View
              style={[
                styles.countBadge,
                {
                  backgroundColor: colors.mintSoftBg,
                  borderRadius: radii.full,
                  paddingHorizontal: spacing.sm,
                  paddingVertical: spacing.xxs,
                },
              ]}
            >
              <Text style={[typography.labelSm, { color: colors.primary }]}>
                {section.scheduledCount} upcoming
              </Text>
            </View>
          ) : null}
        </View>

        <Pressable
          onPress={hasActive ? onViewAllPress : onExploreClinicsPress}
          accessibilityRole="button"
          accessibilityLabel={hasActive ? 'View all appointments' : 'Explore clinics'}
          hitSlop={8}
          style={({ pressed }) => [
            styles.headerLink,
            { gap: spacing.xxs, opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Text style={[typography.labelMd, { color: colors.primary }]}>
            {hasActive ? 'View All' : 'Explore Clinics'}
          </Text>
          <AppIcon name="forward" size={14} color={colors.primary} />
        </Pressable>
      </View>

      {hasActive ? (
        section.upcomingItems.length === 1 ? (
          <AppointmentCarouselCard
            item={section.upcomingItems[0]}
            cardWidth={peekCardWidth}
            isSingle={true}
            onPress={() => onAppointmentPress(section.upcomingItems[0])}
            onDirections={() => onDirectionsPress(section.upcomingItems[0])}
          />
        ) : (
          <FlatList
            data={section.upcomingItems}
            keyExtractor={(item) => item.id}
            horizontal
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            snapToInterval={peekCardWidth + spacing.md}
            snapToAlignment="start"
            contentContainerStyle={{ gap: spacing.md, paddingRight: spacing.lg }}
            renderItem={({ item }) => (
              <AppointmentCarouselCard
                item={item}
                cardWidth={peekCardWidth}
                isSingle={false}
                onPress={() => onAppointmentPress(item)}
                onDirections={() => onDirectionsPress(item)}
              />
            )}
          />
        )
      ) : (
        <View
          style={[
            styles.emptyCard,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderSubtle,
              borderRadius: radii.xl,
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.lg,
              gap: spacing.md,
            },
          ]}
        >
          <View
            style={[
              styles.emptyIconCircle,
              {
                backgroundColor: colors.mintSoftBg,
                borderRadius: radii.full,
              },
            ]}
          >
            <AppIcon
              name={isFirstTime ? 'calendarCheck' : 'calendar'}
              size={22}
              color={colors.primary}
            />
          </View>

          <View style={[styles.emptyTextWrap, { gap: spacing.xs }]}>
            <Text
              style={[typography.cardTitle, styles.centerText, { color: colors.navyText }]}
            >
              {isFirstTime ? 'Book Your First Visit' : 'No Upcoming Visits'}
            </Text>
            <Text style={[typography.bodySm, styles.centerText, { color: colors.bodyText }]}>
              {isFirstTime
                ? 'Find a clinic or online doctor and pick a time that works for you.'
                : "You don't have any upcoming appointments scheduled."}
            </Text>
          </View>

          <Pressable
            onPress={onBookAppointmentPress}
            accessibilityRole="button"
            accessibilityLabel={isFirstTime ? 'Book First Visit' : 'Book an Appointment'}
            style={({ pressed }) => [
              styles.emptyPrimaryBtn,
              {
                backgroundColor: colors.primary,
                borderRadius: radii.full,
                gap: spacing.sm,
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <AppIcon name="plusCircle" size={18} color={colors.onPrimary} />
            <Text style={[typography.labelLg, { color: colors.onPrimary }]}>
              {isFirstTime ? 'Book First Visit' : 'Book an Appointment'}
            </Text>
          </Pressable>

          <Pressable
            onPress={isFirstTime ? onExploreClinicsPress : onViewHistoryPress}
            accessibilityRole="button"
            accessibilityLabel={isFirstTime ? 'Find Clinics Nearby' : 'View Visit History'}
            hitSlop={8}
            style={({ pressed }) => [
              styles.emptySecondaryLink,
              { gap: spacing.xs, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <AppIcon
              name={isFirstTime ? 'navigation' : 'history'}
              size={14}
              color={colors.primary}
            />
            <Text style={[typography.labelMd, { color: colors.primary }]}>
              {isFirstTime ? 'Find Clinics Nearby' : 'View Visit History'}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  statusDot: {
    width: 8,
    height: 8,
  },
  countBadge: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerLink: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  carouselCard: {
    borderWidth: 1,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  facilityRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  facilityText: {
    flex: 1,
  },
  dayPill: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  providerAvatarWrap: {
    width: 54,
    height: 54,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  providerAvatarImg: {
    width: 54,
    height: 54,
  },
  providerInfo: {
    flex: 1,
    minWidth: 0,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  primaryActionBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryActionBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyCard: {
    borderWidth: 1,
    alignItems: 'center',
  },
  emptyIconCircle: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTextWrap: {
    alignItems: 'center',
    maxWidth: 320,
  },
  centerText: {
    textAlign: 'center',
  },
  emptyPrimaryBtn: {
    width: '100%',
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptySecondaryLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
});

export const AppointmentCarouselSection = memo(AppointmentCarouselSectionComponent);
export default AppointmentCarouselSection;
