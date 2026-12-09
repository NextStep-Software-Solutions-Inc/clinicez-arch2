import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useAppTheme } from '../../contexts/ThemeContext';
import type { DirectoryClinicDto } from '../../services/api/homeApi';
import { locationService, type GeocodeLocationDto } from '../../services/api/locationService';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import { AppIcon } from '../ui/Icon';
import ResponsiveModal from '../ui/ResponsiveModal';
import SearchBar from '../ui/SearchBar';
import ThemedText from '../ui/ThemedText';
import {
  clinicMatchesLocationFilter,
  DEFAULT_SEARCH_RADIUS_KM,
  formatCoordinatesLabel,
  MAX_SEARCH_RADIUS_KM,
  MIN_SEARCH_RADIUS_KM,
  parseCoordinatesInput,
  radiusKmToSliderValue,
  requestCurrentGpsPosition,
  SEARCH_RADIUS_ANY_SLIDER_VALUE,
  SEARCH_RADIUS_STEP_KM,
  sliderValueToRadiusKm,
  type CoordinatesPair,
  type LocationFilterState,
} from './bookingLocationUtils';

const SLIDER_TICKS: ReadonlyArray<{ value: number | null; label: string; testIdSuffix: string }> = [
  { value: 5, label: '5 km', testIdSuffix: '5' },
  { value: 25, label: '25 km', testIdSuffix: '25' },
  { value: 50, label: '50 km', testIdSuffix: '50' },
  { value: 100, label: '100 km', testIdSuffix: '100' },
  { value: null, label: 'Any', testIdSuffix: 'any' },
];

export interface BookingLocationPickerModalProps {
  visible: boolean;
  clinics: ReadonlyArray<DirectoryClinicDto>;
  currentFilter: LocationFilterState;
  currentCoords?: CoordinatesPair | null;
  onDetectedCoords?: (coords: CoordinatesPair) => void;
  onApplyFilter: (filter: LocationFilterState) => void;
  onClose: () => void;
}

function resolvePlaceTitle(item: GeocodeLocationDto): string {
  const explicit = item.name?.trim();
  if (explicit) return explicit;
  const firstSegment = item.displayName.split(',')[0]?.trim();
  return firstSegment || item.displayName;
}

function countClinicsWithinRadius(
  clinics: ReadonlyArray<DirectoryClinicDto>,
  coords: CoordinatesPair,
  radiusKm: number | null,
): number {
  return clinics.filter((clinic) =>
    clinicMatchesLocationFilter(clinic, {
      mode: 'coords',
      label: '',
      shortLabel: '',
      coords,
      radiusKm,
    }),
  ).length;
}

function formatClinicCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'clinic' : 'clinics'}`;
}

/**
 * Dynamic search origin selector modal (GPS coordinates, direct `lat, lng` entry,
 * live geocoded place lookup, and selectable radar coverage radius).
 */
function BookingLocationPickerModalComponent({
  visible,
  clinics,
  currentFilter,
  currentCoords,
  onDetectedCoords,
  onApplyFilter,
  onClose,
}: BookingLocationPickerModalProps) {
  const { colors, radii, sizes, spacing } = useAppTheme();
  const [searchQuery, setSearchQuery] = useState('');
  const [isRequestingGps, setIsRequestingGps] = useState(false);
  const [gpsStatusMessage, setGpsStatusMessage] = useState<string | null>(null);
  const [gpsIsError, setGpsIsError] = useState(false);
  const [geocodeResults, setGeocodeResults] = useState<GeocodeLocationDto[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [selectedRadiusKm, setSelectedRadiusKm] = useState<number | null>(
    currentFilter.mode !== 'all' ? currentFilter.radiusKm : DEFAULT_SEARCH_RADIUS_KM,
  );
  const [sliderTrackWidth, setSliderTrackWidth] = useState(0);

  const effectiveRadiusKm =
    currentFilter.mode !== 'all' ? selectedRadiusKm : DEFAULT_SEARCH_RADIUS_KM;

  useEffect(() => {
    if (!visible) return;
    setSelectedRadiusKm(
      currentFilter.mode !== 'all' ? currentFilter.radiusKm : DEFAULT_SEARCH_RADIUS_KM,
    );
    setGpsStatusMessage(null);
    setGpsIsError(false);
  }, [visible, currentFilter]);

  const trimmedQuery = searchQuery.trim();
  const parsedCoords = useMemo(() => parseCoordinatesInput(searchQuery), [searchQuery]);

  useEffect(() => {
    if (!visible || trimmedQuery.length < 2 || parsedCoords) {
      setGeocodeResults([]);
      setIsSearchingPlaces(false);
      return;
    }

    let cancelled = false;
    setIsSearchingPlaces(true);
    const timer = setTimeout(() => {
      locationService
        .geocodePlace(trimmedQuery, 8)
        .then((results) => {
          if (cancelled) return;
          setGeocodeResults(results);
        })
        .catch(() => {
          if (cancelled) return;
          setGeocodeResults([]);
        })
        .finally(() => {
          if (!cancelled) {
            setIsSearchingPlaces(false);
          }
        });
    }, 260);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [parsedCoords, trimmedQuery, visible]);

  const coordMatchCount = useMemo(
    () => (parsedCoords ? countClinicsWithinRadius(clinics, parsedCoords, effectiveRadiusKm) : 0),
    [clinics, parsedCoords, effectiveRadiusKm],
  );

  const activeOriginMatchCount = useMemo(
    () =>
      currentFilter.mode !== 'all'
        ? countClinicsWithinRadius(clinics, currentFilter.coords, selectedRadiusKm)
        : 0,
    [clinics, currentFilter, selectedRadiusKm],
  );

  const applyGpsOrigin = (coords: CoordinatesPair) => {
    onDetectedCoords?.(coords);
    onApplyFilter({
      mode: 'gps',
      label: `Current GPS (${formatCoordinatesLabel(coords.lat, coords.lng)})`,
      shortLabel: 'Near You',
      coords,
      radiusKm: effectiveRadiusKm,
    });
    onClose();
  };

  const handleUseGps = async () => {
    setGpsStatusMessage(null);
    setGpsIsError(false);

    if (currentCoords && !isRequestingGps) {
      applyGpsOrigin(currentCoords);
      return;
    }

    setIsRequestingGps(true);
    try {
      const result = await requestCurrentGpsPosition();
      if (!result.ok) {
        setGpsIsError(true);
        setGpsStatusMessage(result.message);
        return;
      }
      applyGpsOrigin({ lat: result.lat, lng: result.lng });
    } finally {
      setIsRequestingGps(false);
    }
  };

  const handleSelectParsedCoords = () => {
    if (!parsedCoords) return;
    setGpsStatusMessage(null);
    setGpsIsError(false);
    const formatted = formatCoordinatesLabel(parsedCoords.lat, parsedCoords.lng);
    onApplyFilter({
      mode: 'coords',
      label: formatted,
      shortLabel: formatCoordinatesLabel(parsedCoords.lat, parsedCoords.lng, 2),
      coords: parsedCoords,
      radiusKm: effectiveRadiusKm,
    });
    onClose();
  };

  const handleSelectGeocodePlace = (item: GeocodeLocationDto) => {
    setGpsStatusMessage(null);
    setGpsIsError(false);
    const placeTitle = resolvePlaceTitle(item);
    onApplyFilter({
      mode: 'place',
      label: item.displayName,
      shortLabel: placeTitle,
      coords: { lat: item.latitude, lng: item.longitude },
      radiusKm: effectiveRadiusKm,
    });
    onClose();
  };

  const handleApplyUpdatedRadius = () => {
    if (currentFilter.mode === 'all') {
      onClose();
      return;
    }
    onApplyFilter({
      ...currentFilter,
      radiusKm: selectedRadiusKm,
    });
    onClose();
  };

  const sliderValue = radiusKmToSliderValue(selectedRadiusKm);
  const sliderSpan = SEARCH_RADIUS_ANY_SLIDER_VALUE - MIN_SEARCH_RADIUS_KM;
  const sliderPercent =
    sliderSpan > 0
      ? Math.max(0, Math.min(100, ((sliderValue - MIN_SEARCH_RADIUS_KM) / sliderSpan) * 100))
      : 0;

  const handleTrackTouch = (locationX: number) => {
    if (sliderTrackWidth <= 0) return;
    const ratio = Math.max(0, Math.min(1, locationX / sliderTrackWidth));
    const rawValue = MIN_SEARCH_RADIUS_KM + ratio * sliderSpan;
    setSelectedRadiusKm(sliderValueToRadiusKm(rawValue));
  };

  const radiusChanged =
    currentFilter.mode !== 'all' && selectedRadiusKm !== currentFilter.radiusKm;
  const radiusLabelText =
    effectiveRadiusKm === null ? 'Any distance' : `Within ${effectiveRadiusKm} km`;

  return (
    <ResponsiveModal
      visible={visible}
      onClose={onClose}
      title="Set Search Origin"
      subtitle={
        currentFilter.mode !== 'all'
          ? 'Adjust your search origin or radar radius to find nearby clinics.'
          : 'Pick GPS, coordinates, or any place to find nearby clinics.'
      }
      testID="booking-location-picker-modal"
      footer={
        <View style={[styles.footerRow, { gap: spacing.sm }]}>
          {currentFilter.mode !== 'all' ? (
            <Button
              testID="booking-location-clear-all-btn"
              variant="ghost"
              size="sm"
              label={`All Locations (${clinics.length})`}
              onPress={() => {
                onApplyFilter({ mode: 'all' });
                onClose();
              }}
            />
          ) : (
            <View />
          )}

          <View style={[styles.footerActions, { gap: spacing.xs }]}>
            {radiusChanged ? (
              <Button
                testID="booking-location-apply-radius-btn"
                variant="primary"
                size="sm"
                label={
                  selectedRadiusKm === null
                    ? 'Apply Any Distance'
                    : `Apply ${selectedRadiusKm} km`
                }
                onPress={handleApplyUpdatedRadius}
              />
            ) : null}
            <Button variant="outline" size="sm" label="Close" onPress={onClose} />
          </View>
        </View>
      }
    >
      <View style={{ gap: spacing.md }}>
        <SearchBar
          variant="filled"
          size="md"
          value={searchQuery}
          onChangeText={setSearchQuery}
          onClear={() => setSearchQuery('')}
          placeholder="Search city, barangay, landmark or lat, lng"
          accessibilityLabel="Search city, barangay, landmark or coordinates"
          loading={isSearchingPlaces}
          inputTestID="booking-location-search-input"
          clearButtonTestID="booking-location-search-clear"
        />

        {/* Radar Coverage Radius — visible only once an origin is set */}
        {currentFilter.mode !== 'all' ? (
          <View
            testID="booking-location-radius-section"
            style={[
              styles.card,
              {
                backgroundColor: colors.surfaceSubtle,
                borderColor: colors.border,
                borderRadius: radii.md,
                padding: spacing.md,
                gap: spacing.sm,
              },
            ]}
          >
            <View style={styles.sectionHeaderRow}>
              <View style={[styles.inlineRow, { gap: spacing.xs }]}>
                <AppIcon name="sliders" size={sizes.iconSm - 2} color={colors.textSecondary} />
                <ThemedText variant="captionMedium" color={colors.textSecondary}>
                  SEARCH RADIUS
                </ThemedText>
              </View>
              <ThemedText variant="captionMedium" color={colors.primaryText}>
                {selectedRadiusKm === null ? 'Any distance' : `Within ${selectedRadiusKm} km`}
              </ThemedText>
            </View>

            <View style={styles.sliderSection}>
              <View
                style={styles.sliderHitArea}
                onLayout={(e) => setSliderTrackWidth(e.nativeEvent.layout.width)}
                onStartShouldSetResponder={Platform.OS !== 'web' ? () => true : undefined}
                onResponderGrant={
                  Platform.OS !== 'web'
                    ? (e) => handleTrackTouch(e.nativeEvent.locationX)
                    : undefined
                }
                onResponderMove={
                  Platform.OS !== 'web'
                    ? (e) => handleTrackTouch(e.nativeEvent.locationX)
                    : undefined
                }
              >
                <View style={styles.sliderInnerTrackWrap}>
                  <View
                    style={[
                      styles.sliderTrackBg,
                      { backgroundColor: colors.border, borderRadius: radii.full },
                    ]}
                  >
                    <View
                      style={[
                        styles.sliderTrackFill,
                        {
                          width: `${sliderPercent}%`,
                          backgroundColor: colors.primary,
                          borderRadius: radii.full,
                        },
                      ]}
                    />
                  </View>
                  <View
                    pointerEvents="none"
                    style={[
                      styles.sliderThumb,
                      {
                        left: `${sliderPercent}%`,
                        backgroundColor: colors.surface,
                        borderColor: colors.primary,
                        borderRadius: radii.full,
                      },
                    ]}
                  />
                </View>

                {Platform.OS === 'web'
                  ? React.createElement('input', {
                      type: 'range',
                      min: MIN_SEARCH_RADIUS_KM,
                      max: SEARCH_RADIUS_ANY_SLIDER_VALUE,
                      step: SEARCH_RADIUS_STEP_KM,
                      value: sliderValue,
                      'aria-label': 'Search radius',
                      'aria-valuetext':
                        selectedRadiusKm === null ? 'Any distance' : `Within ${selectedRadiusKm} km`,
                      'data-testid': 'booking-radius-slider',
                      onChange: (e: { target: { value: string } }) => {
                        setSelectedRadiusKm(sliderValueToRadiusKm(Number(e.target.value)));
                      },
                      onInput: (e: { target: { value: string } }) => {
                        setSelectedRadiusKm(sliderValueToRadiusKm(Number(e.target.value)));
                      },
                      style: {
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: '100%',
                        opacity: 0,
                        cursor: 'pointer',
                        margin: 0,
                      },
                    })
                  : null}
              </View>

              <View style={styles.sliderTicksRow}>
                {SLIDER_TICKS.map((tick) => {
                  const isActive =
                    tick.value === null
                      ? selectedRadiusKm === null
                      : selectedRadiusKm !== null &&
                        Math.min(MAX_SEARCH_RADIUS_KM, selectedRadiusKm) === tick.value;
                  return (
                    <Pressable
                      key={tick.testIdSuffix}
                      testID={`booking-radius-tick-${tick.testIdSuffix}`}
                      accessibilityRole="button"
                      accessibilityLabel={`Set radius to ${tick.label}`}
                      onPress={() => setSelectedRadiusKm(tick.value)}
                      style={({ pressed }) => [
                        styles.sliderTickBtn,
                        { opacity: pressed ? 0.7 : 1 },
                      ]}
                    >
                      <ThemedText
                        variant={isActive ? 'captionBold' : 'caption'}
                        color={isActive ? colors.primaryText : colors.textSecondary}
                      >
                        {tick.label}
                      </ThemedText>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View
              style={[
                styles.inlineRow,
                styles.originSummaryBar,
                {
                  borderTopColor: colors.border,
                  paddingTop: spacing.xs,
                  gap: spacing.xs,
                },
              ]}
            >
              <AppIcon name="location" size={sizes.iconSm - 2} color={colors.primary} />
              <ThemedText variant="caption" color={colors.textSecondary} style={styles.flexOne}>
                Active origin:{' '}
                <ThemedText variant="captionBold" color={colors.text}>
                  {currentFilter.shortLabel}
                </ThemedText>{' '}
                · {formatClinicCountLabel(activeOriginMatchCount)}{' '}
                {selectedRadiusKm === null ? 'matched' : `within ${selectedRadiusKm} km`}
              </ThemedText>
            </View>
          </View>
        ) : null}

        {/* Device GPS Origin */}
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surfaceSubtle,
              borderColor: colors.border,
              borderRadius: radii.md,
              padding: spacing.md,
              gap: spacing.xs,
            },
          ]}
        >
          <View style={[styles.gpsTopRow, { gap: spacing.sm }]}>
            <View style={styles.flexOne}>
              <ThemedText variant="bodyMedium" color={colors.text}>
                Use Current Coordinates (GPS)
              </ThemedText>
              <ThemedText variant="caption" color={colors.textSecondary}>
                {currentCoords
                  ? `Detected ${formatCoordinatesLabel(currentCoords.lat, currentCoords.lng, 2)} · ${formatClinicCountLabel(
                      countClinicsWithinRadius(clinics, currentCoords, effectiveRadiusKm),
                    )} ${radiusLabelText.toLowerCase()}`
                  : 'Match nearest facilities using your browser or device coordinates.'}
              </ThemedText>
            </View>
            <Button
              testID="booking-location-gps-btn"
              variant="secondary"
              size="sm"
              loading={isRequestingGps}
              icon="navigation"
              label={isRequestingGps ? 'Locating...' : 'Use GPS'}
              onPress={handleUseGps}
            />
          </View>

          {gpsStatusMessage ? (
            <View
              testID="booking-location-gps-status"
              style={[
                styles.statusBanner,
                {
                  backgroundColor: gpsIsError ? colors.emergencyBg : colors.infoBg,
                  borderRadius: radii.sm,
                  paddingHorizontal: spacing.sm,
                  paddingVertical: spacing.xs,
                  gap: spacing.xs,
                },
              ]}
            >
              <AppIcon
                name={gpsIsError ? 'alert' : 'info'}
                size={sizes.iconSm - 2}
                color={gpsIsError ? colors.emergencyText : colors.infoText}
              />
              <ThemedText
                variant="caption"
                color={gpsIsError ? colors.emergencyText : colors.infoText}
                style={styles.flexOne}
              >
                {gpsStatusMessage}
              </ThemedText>
            </View>
          ) : null}
        </View>

        {/* Direct Decimal Coordinates Entry */}
        {parsedCoords ? (
          <Pressable
            testID="booking-coords-apply-card"
            onPress={handleSelectParsedCoords}
            style={({ pressed }) => [
              styles.placeRow,
              {
                backgroundColor: pressed ? colors.primaryLight : colors.primarySubtle,
                borderColor: colors.primaryBorder,
                borderRadius: radii.md,
                padding: spacing.md,
                gap: spacing.sm,
              },
            ]}
          >
            <View
              style={[
                styles.pinCircle,
                {
                  backgroundColor: colors.primary,
                  borderRadius: radii.full,
                  width: sizes.iconLg,
                  height: sizes.iconLg,
                },
              ]}
            >
              <AppIcon name="location" size={sizes.iconSm} color={colors.onPrimary} />
            </View>
            <View style={styles.flexOne}>
              <ThemedText variant="bodyMedium" color={colors.primaryText}>
                Set Origin
              </ThemedText>
              <ThemedText variant="caption" color={colors.textSecondary}>
                {formatCoordinatesLabel(parsedCoords.lat, parsedCoords.lng)} · {radiusLabelText}
              </ThemedText>
            </View>
            <Badge
              tone={coordMatchCount > 0 ? 'primary' : 'neutral'}
              size="sm"
              label={formatClinicCountLabel(coordMatchCount)}
            />
          </Pressable>
        ) : null}

        {/* Dynamic Geocoded Places */}
        {trimmedQuery.length >= 2 && !parsedCoords ? (
          <View style={{ gap: spacing.xs }}>
            <View style={styles.sectionHeaderRow}>
              <ThemedText variant="captionMedium" color={colors.textSecondary}>
                PLACES ({geocodeResults.length})
              </ThemedText>
              {isSearchingPlaces ? (
                <View style={[styles.inlineRow, { gap: spacing.xs }]}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <ThemedText variant="caption" color={colors.textSecondary}>
                    Searching...
                  </ThemedText>
                </View>
              ) : null}
            </View>

            {geocodeResults.map((item, idx) => {
              const title = resolvePlaceTitle(item);
              const matchedCount = countClinicsWithinRadius(
                clinics,
                { lat: item.latitude, lng: item.longitude },
                effectiveRadiusKm,
              );
              const isSelected =
                currentFilter.mode === 'place' &&
                Math.abs(currentFilter.coords.lat - item.latitude) < 0.001 &&
                Math.abs(currentFilter.coords.lng - item.longitude) < 0.001;

              return (
                <Pressable
                  key={`${item.displayName}-${idx}`}
                  testID={`booking-geocode-option-${idx}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${title}`}
                  onPress={() => handleSelectGeocodePlace(item)}
                  style={({ pressed }) => [
                    styles.placeRow,
                    {
                      backgroundColor: isSelected
                        ? colors.primarySubtle
                        : pressed
                          ? colors.surfaceSubtle
                          : colors.surface,
                      borderColor: isSelected ? colors.primaryBorder : colors.border,
                      borderRadius: radii.md,
                      padding: spacing.md,
                      gap: spacing.sm,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.pinCircle,
                      {
                        backgroundColor: isSelected ? colors.primary : colors.surfaceSubtle,
                        borderRadius: radii.full,
                        width: sizes.iconLg,
                        height: sizes.iconLg,
                      },
                    ]}
                  >
                    <AppIcon
                      name="location"
                      size={sizes.iconSm}
                      color={isSelected ? colors.onPrimary : colors.textSecondary}
                    />
                  </View>

                  <View style={styles.flexOne}>
                    <ThemedText variant="bodyMedium" color={colors.text} numberOfLines={1}>
                      {title}
                    </ThemedText>
                    <ThemedText variant="caption" color={colors.textSecondary} numberOfLines={2}>
                      {item.displayName} · {formatCoordinatesLabel(item.latitude, item.longitude, 2)}
                    </ThemedText>
                  </View>

                  <Badge
                    tone={matchedCount > 0 ? 'primary' : 'neutral'}
                    size="sm"
                    label={formatClinicCountLabel(matchedCount)}
                  />
                </Pressable>
              );
            })}

            {!isSearchingPlaces && geocodeResults.length === 0 ? (
              <View
                style={[
                  styles.emptyHintCard,
                  {
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.border,
                    borderRadius: radii.md,
                    padding: spacing.md,
                    gap: spacing.xs,
                  },
                ]}
              >
                <AppIcon name="info" size={sizes.iconSm} color={colors.textMuted} />
                <ThemedText variant="caption" color={colors.textSecondary} style={styles.flexOne}>
                  No places found for "{trimmedQuery}". Try another city, barangay, or paste decimal coordinates (e.g. 8.3678, 124.8663).
                </ThemedText>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </ResponsiveModal>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sliderSection: {
    gap: 2,
  },
  sliderHitArea: {
    position: 'relative',
    height: 32,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  sliderInnerTrackWrap: {
    position: 'relative',
    height: 20,
    justifyContent: 'center',
  },
  sliderTrackBg: {
    height: 6,
    width: '100%',
    overflow: 'hidden',
  },
  sliderTrackFill: {
    height: '100%',
  },
  sliderThumb: {
    position: 'absolute',
    width: 20,
    height: 20,
    marginLeft: -10,
    borderWidth: 2,
  },
  sliderTicksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sliderTickBtn: {
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  originSummaryBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  gpsTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  pinCircle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyHintCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderWidth: 1,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  footerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexOne: {
    flex: 1,
  },
});

export const BookingLocationPickerModal = React.memo(BookingLocationPickerModalComponent);
export default BookingLocationPickerModal;
