import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Badge, Button, Icon, Input, ThemedText } from '@ui';
import { theme } from '../../../constants/theme';
import {
  clinicService,
  type ClinicGeocodeResult,
  type ClinicGeocodeSearchResult,
} from '../../../services/clinicService';

export interface ClinicLocationPinPickerProps {
  latitude: number | null;
  longitude: number | null;
  currentAddress?: string;
  onChangeCoordinates: (lat: number | null, lng: number | null) => void;
  onLocationResolved?: (result: ClinicGeocodeResult) => void;
  disabled?: boolean;
}

const DEFAULT_CENTER = { lat: 14.5995, lng: 120.9842 };
const MAP_HEIGHT = 360;
const TILE_SIZE = 256;
const MIN_ZOOM = 5;
const MAX_ZOOM = 18;
const DEFAULT_ZOOM = 15;

function roundCoord(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function clampLat(lat: number): number {
  return Math.max(-85.0511, Math.min(85.0511, lat));
}

function normalizeLng(lng: number): number {
  let normalized = lng;
  while (normalized > 180) normalized -= 360;
  while (normalized < -180) normalized += 360;
  return normalized;
}

function latLngToTileFloat(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const n = 2 ** zoom;
  const clampedLat = clampLat(lat);
  const latRad = (clampedLat * Math.PI) / 180;
  const x = ((normalizeLng(lng) + 180) / 360) * n;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return { x, y };
}

function tileFloatToLatLng(tileX: number, tileY: number, zoom: number): { lat: number; lng: number } {
  const n = 2 ** zoom;
  const lng = roundCoord(normalizeLng((tileX / n) * 360 - 180));
  const clampedTileY = Math.max(0.0001, Math.min(n - 0.0001, tileY));
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * clampedTileY) / n)));
  const lat = roundCoord(clampLat((latRad * 180) / Math.PI));
  return { lat, lng };
}

function extractGeocodePayload<T>(raw: unknown): T | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if ('data' in record && record.data !== undefined) {
    return record.data as T;
  }
  return raw as T;
}

function resolveResultHeadline(item: ClinicGeocodeSearchResult): string {
  const suggested = item.suggestedName?.trim();
  if (suggested) return suggested;
  const fallbackSource = item.formattedAddress || item.displayName || '';
  const firstSegment = fallbackSource.split(',')[0]?.trim();
  return firstSegment || fallbackSource;
}

export function ClinicLocationPinPicker({
  latitude,
  longitude,
  currentAddress,
  onChangeCoordinates,
  onLocationResolved,
  disabled = false,
}: ClinicLocationPinPickerProps) {
  const hasPin =
    typeof latitude === 'number' &&
    Number.isFinite(latitude) &&
    typeof longitude === 'number' &&
    Number.isFinite(longitude);

  const [zoom, setZoom] = useState<number>(hasPin ? DEFAULT_ZOOM : 13);
  const [viewportCenter, setViewportCenter] = useState<{ lat: number; lng: number }>(() =>
    hasPin ? { lat: latitude as number, lng: longitude as number } : DEFAULT_CENTER,
  );
  const [canvasWidth, setCanvasWidth] = useState<number>(660);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<ClinicGeocodeSearchResult[]>([]);
  const [searchMessage, setSearchMessage] = useState<string | null>(null);
  const [resolvingAddress, setResolvingAddress] = useState(false);
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [tileLoadErrorCount, setTileLoadErrorCount] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const requestSeqRef = useRef(0);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startCenter: { lat: number; lng: number };
    moved: boolean;
    suppressNextClick: boolean;
  } | null>(null);

  useEffect(() => {
    if (
      typeof latitude === 'number' &&
      Number.isFinite(latitude) &&
      typeof longitude === 'number' &&
      Number.isFinite(longitude)
    ) {
      setViewportCenter({ lat: latitude, lng: longitude });
    } else {
      requestSeqRef.current += 1;
      setResolvedAddress(null);
      setResolvingAddress(false);
    }
  }, [latitude, longitude]);

  const reverseLookup = useCallback(
    async (lat: number, lng: number) => {
      const seq = ++requestSeqRef.current;
      setResolvingAddress(true);
      setGpsError(null);
      try {
        const [rawResult] = await clinicService.reverseGeocode(lat, lng);
        if (seq !== requestSeqRef.current) return;
        const result = extractGeocodePayload<ClinicGeocodeResult>(rawResult);
        if (result && result.formattedAddress) {
          setResolvedAddress(result.formattedAddress);
          onLocationResolved?.(result);
          return;
        }
        const fallback: ClinicGeocodeResult = {
          latitude: lat,
          longitude: lng,
          formattedAddress: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
          suggestedName: null,
          source: 'offline_fallback',
        };
        setResolvedAddress(fallback.formattedAddress);
        onLocationResolved?.(fallback);
      } catch {
        if (seq !== requestSeqRef.current) return;
        const fallback: ClinicGeocodeResult = {
          latitude: lat,
          longitude: lng,
          formattedAddress: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
          suggestedName: null,
          source: 'offline_fallback',
        };
        setResolvedAddress(fallback.formattedAddress);
        onLocationResolved?.(fallback);
      } finally {
        if (seq === requestSeqRef.current) {
          setResolvingAddress(false);
        }
      }
    },
    [onLocationResolved],
  );

  const commitPin = useCallback(
    (lat: number, lng: number, targetZoom?: number) => {
      if (disabled) return;
      const nextLat = roundCoord(clampLat(lat));
      const nextLng = roundCoord(normalizeLng(lng));
      setViewportCenter({ lat: nextLat, lng: nextLng });
      setGpsError(null);
      if (typeof targetZoom === 'number') {
        setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom)));
      }
      onChangeCoordinates(nextLat, nextLng);
      void reverseLookup(nextLat, nextLng);
    },
    [disabled, onChangeCoordinates, reverseLookup],
  );

  const cancelPendingSearch = useCallback(() => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelPendingSearch(), [cancelPendingSearch]);

  const executePlaceSearch = useCallback(
    async (rawQuery: string, showEmptyHint: boolean) => {
      cancelPendingSearch();
      const seq = ++searchSeqRef.current;

      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setSearching(false);
        setSearchResults([]);
        setSearchMessage(showEmptyHint ? 'Enter a street, landmark, or city to search.' : null);
        return;
      }

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      searchAbortRef.current = controller;
      setSearching(true);
      setSearchMessage(null);

      try {
        const [rawList, apiError] = await clinicService.searchGeocode(trimmed, 6, controller?.signal);
        if (controller?.signal.aborted || seq !== searchSeqRef.current) {
          return;
        }
        if (apiError) {
          setSearchResults([]);
          setSearchMessage('Location search is temporarily unavailable. Click directly on the map.');
          return;
        }
        const list = extractGeocodePayload<ClinicGeocodeSearchResult[]>(rawList) ?? [];
        setSearchResults(list);
        if (list.length === 0) {
          setSearchMessage('No matching places found. Pan and click directly on the map to drop a pin.');
        }
      } catch {
        if (controller?.signal.aborted || seq !== searchSeqRef.current) {
          return;
        }
        setSearchResults([]);
        setSearchMessage('Location search is temporarily unavailable. Click directly on the map.');
      } finally {
        if (seq === searchSeqRef.current) {
          setSearching(false);
          if (searchAbortRef.current === controller) {
            searchAbortRef.current = null;
          }
        }
      }
    },
    [cancelPendingSearch],
  );

  useEffect(() => {
    cancelPendingSearch();
    if (disabled || searchQuery.trim().length < 2) {
      searchSeqRef.current += 1;
      setSearching(false);
      setSearchResults([]);
      setSearchMessage(null);
      return;
    }

    searchDebounceRef.current = setTimeout(() => {
      void executePlaceSearch(searchQuery, false);
    }, 320);

    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
    };
  }, [cancelPendingSearch, disabled, executePlaceSearch, searchQuery]);

  const handleSearchPlaces = useCallback(() => {
    if (disabled) return;
    void executePlaceSearch(searchQuery, true);
  }, [disabled, executePlaceSearch, searchQuery]);

  const handleSelectSearchResult = useCallback(
    (item: ClinicGeocodeSearchResult) => {
      searchSeqRef.current += 1;
      cancelPendingSearch();
      setSearching(false);
      setSearchResults([]);
      setSearchMessage(null);
      const previewAddress = item.formattedAddress || item.displayName;
      if (previewAddress) {
        setResolvedAddress(previewAddress);
      }
      commitPin(item.latitude, item.longitude, 16);
    },
    [cancelPendingSearch, commitPin],
  );

  const handleUseGps = useCallback(() => {
    if (disabled) return;
    if (
      Platform.OS !== 'web' ||
      typeof navigator === 'undefined' ||
      !navigator.geolocation
    ) {
      setGpsError('Browser GPS is unavailable here. Search a place or click on the map.');
      return;
    }
    setLocatingGps(true);
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        commitPin(pos.coords.latitude, pos.coords.longitude, 16);
      },
      (err) => {
        setLocatingGps(false);
        setGpsError(err?.message || 'Unable to read GPS location.');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
    );
  }, [commitPin, disabled]);

  const handleRecenter = useCallback(() => {
    if (hasPin) {
      setViewportCenter({ lat: latitude as number, lng: longitude as number });
      return;
    }
    setViewportCenter(DEFAULT_CENTER);
  }, [hasPin, latitude, longitude]);

  const centerTile = useMemo(
    () => latLngToTileFloat(viewportCenter.lat, viewportCenter.lng, zoom),
    [viewportCenter.lat, viewportCenter.lng, zoom],
  );

  // 5x3 Web Mercator tile matrix covers wide modal widths edge-to-edge without blank margins
  const tiles = useMemo(() => {
    const n = 2 ** zoom;
    const baseX = Math.floor(centerTile.x);
    const baseY = Math.floor(centerTile.y);
    const offsetInTileX = (centerTile.x - baseX) * TILE_SIZE;
    const offsetInTileY = (centerTile.y - baseY) * TILE_SIZE;

    const list: Array<{
      key: string;
      url: string;
      left: number;
      top: number;
    }> = [];

    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        const rawY = baseY + dy;
        if (rawY < 0 || rawY >= n) continue;
        const wrappedX = (((baseX + dx) % n) + n) % n;
        let tileUrl = '';
        try {
          tileUrl = clinicService.getMapTileUrl(zoom, wrappedX, rawY);
        } catch {
          tileUrl = '';
        }
        if (!tileUrl) continue;
        list.push({
          key: `${zoom}-${wrappedX}-${rawY}`,
          url: tileUrl,
          left: canvasWidth / 2 - offsetInTileX + dx * TILE_SIZE,
          top: MAP_HEIGHT / 2 - offsetInTileY + dy * TILE_SIZE,
        });
      }
    }
    return list;
  }, [canvasWidth, centerTile.x, centerTile.y, zoom]);

  const pinPosition = useMemo(() => {
    if (!hasPin) return null;
    const pinTile = latLngToTileFloat(latitude as number, longitude as number, zoom);
    return {
      left: canvasWidth / 2 + (pinTile.x - centerTile.x) * TILE_SIZE,
      top: MAP_HEIGHT / 2 + (pinTile.y - centerTile.y) * TILE_SIZE,
    };
  }, [canvasWidth, centerTile.x, centerTile.y, hasPin, latitude, longitude, zoom]);

  const handleMapPress = useCallback(
    (event: any) => {
      if (disabled) return;
      if (dragStateRef.current?.suppressNextClick) {
        dragStateRef.current.suppressNextClick = false;
        return;
      }
      let clickX: number | undefined = event?.nativeEvent?.locationX;
      let clickY: number | undefined = event?.nativeEvent?.locationY;

      if (Platform.OS === 'web') {
        const rect = event?.currentTarget?.getBoundingClientRect?.();
        const clientX = event?.nativeEvent?.clientX ?? event?.clientX;
        const clientY = event?.nativeEvent?.clientY ?? event?.clientY;
        if (
          rect &&
          typeof clientX === 'number' &&
          typeof clientY === 'number'
        ) {
          clickX = clientX - rect.left;
          clickY = clientY - rect.top;
        }
      }

      if (typeof clickX !== 'number' || typeof clickY !== 'number') return;

      const targetTileX = centerTile.x + (clickX - canvasWidth / 2) / TILE_SIZE;
      const targetTileY = centerTile.y + (clickY - MAP_HEIGHT / 2) / TILE_SIZE;
      const { lat, lng } = tileFloatToLatLng(targetTileX, targetTileY, zoom);
      commitPin(lat, lng);
    },
    [canvasWidth, centerTile.x, centerTile.y, commitPin, disabled, zoom],
  );

  const webPointerHandlers =
    Platform.OS === 'web'
      ? ({
          onPointerDown: (e: any) => {
            if (disabled || (typeof e?.button === 'number' && e.button !== 0)) return;
            e.stopPropagation?.();
            dragStateRef.current = {
              active: true,
              startX: e.clientX ?? 0,
              startY: e.clientY ?? 0,
              startCenter: { ...viewportCenter },
              moved: false,
              suppressNextClick: false,
            };
          },
          onPointerMove: (e: any) => {
            const drag = dragStateRef.current;
            if (!drag || !drag.active) return;
            const dx = (e.clientX ?? 0) - drag.startX;
            const dy = (e.clientY ?? 0) - drag.startY;
            if (!drag.moved && Math.hypot(dx, dy) > 5) {
              drag.moved = true;
              setIsDragging(true);
            }
            if (!drag.moved) return;
            const startTile = latLngToTileFloat(drag.startCenter.lat, drag.startCenter.lng, zoom);
            const nextCenter = tileFloatToLatLng(
              startTile.x - dx / TILE_SIZE,
              startTile.y - dy / TILE_SIZE,
              zoom,
            );
            setViewportCenter(nextCenter);
          },
          onPointerUp: () => {
            const drag = dragStateRef.current;
            if (!drag) return;
            drag.active = false;
            setIsDragging(false);
            if (drag.moved) {
              drag.suppressNextClick = true;
            }
          },
          onPointerLeave: () => {
            if (dragStateRef.current?.active) {
              dragStateRef.current.active = false;
              setIsDragging(false);
            }
          },
          onWheel: (e: any) => {
            if (disabled) return;
            e.preventDefault?.();
            e.stopPropagation?.();
            const deltaY = e.deltaY ?? 0;
            if (deltaY < 0) {
              setZoom((z) => Math.min(MAX_ZOOM, z + 1));
            } else if (deltaY > 0) {
              setZoom((z) => Math.max(MIN_ZOOM, z - 1));
            }
          },
        } as Record<string, unknown>)
      : {};

  const displayedAddress = resolvingAddress
    ? 'Resolving address from pinned location...'
    : resolvedAddress || currentAddress?.trim() || '';

  return (
    <View style={styles.container} testID="clinic-location-pin-picker">
      <View style={styles.searchRow}>
        <Input
          containerStyle={styles.searchInput}
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search street, barangay, city, or landmark"
          accessibilityLabel="Search place for clinic pin"
          onSubmitEditing={
            Platform.OS !== 'web'
              ? () => {
                  handleSearchPlaces();
                }
              : undefined
          }
          onKeyPress={(e: any) => {
            if (Platform.OS === 'web' && e?.nativeEvent?.key === 'Enter') {
              e.preventDefault?.();
              handleSearchPlaces();
            }
          }}
          returnKeyType="search"
          leftElement={
            <Button
              title="Search place"
              iconOnly
              variant="ghost"
              size="xs"
              icon="search"
              loading={searching}
              accessibilityLabel="Search place"
              tooltip="Search place"
              onPress={handleSearchPlaces}
              disabled={disabled}
              testID="clinic-pin-search-btn"
            />
          }
          rightElement={
            <Button
              title="Use current GPS location"
              iconOnly
              variant="ghost"
              size="xs"
              icon="navigation"
              loading={locatingGps}
              accessibilityLabel="Use current GPS location"
              tooltip="Use current GPS location"
              onPress={handleUseGps}
              disabled={disabled || locatingGps}
              testID="clinic-pin-gps-btn"
            />
          }
        />
      </View>

      {searchMessage ? (
        <ThemedText variant="caption" color="textMuted" style={styles.helperCopy}>
          {searchMessage}
        </ThemedText>
      ) : null}

      {searchResults.length > 0 ? (
        <View style={styles.resultsCard} testID="clinic-geocode-results">
          <View style={styles.resultsHeader}>
            <ThemedText variant="captionBold" color="textMuted">
              SUGGESTED PLACES ({searchResults.length})
            </ThemedText>
            <Button
              title="Dismiss search results"
              iconOnly
              variant="ghost"
              size="xs"
              icon="close"
              accessibilityLabel="Dismiss search results"
              onPress={() => setSearchResults([])}
            />
          </View>
          <ScrollView style={styles.resultsScroll} nestedScrollEnabled>
            {searchResults.map((item, idx) => {
              const headline = resolveResultHeadline(item);
              const fullAddress = item.formattedAddress || item.displayName;
              return (
                <Pressable
                  key={`${item.latitude}-${item.longitude}-${idx}`}
                  onPress={() => handleSelectSearchResult(item)}
                  style={(state: any) => [
                    styles.resultRow,
                    idx > 0 && styles.resultRowDivider,
                    state.hovered && styles.resultRowHovered,
                    state.pressed && styles.resultRowPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Pin ${fullAddress}`}
                >
                  <View style={styles.resultIconChip}>
                    <Icon name="mapPin" size={theme.sizes.iconSm} color={theme.colors.primary} />
                  </View>
                  <View style={styles.resultCopy}>
                    <ThemedText variant="smallBold" color="text" numberOfLines={1}>
                      {headline}
                    </ThemedText>
                    <ThemedText variant="caption" color="textSecondary" numberOfLines={2}>
                      {fullAddress}
                    </ThemedText>
                  </View>
                  <Icon name="chevronRight" size={theme.sizes.iconSm} color={theme.colors.textMuted} />
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <View
        style={[
          styles.mapFrame,
          Platform.OS === 'web'
            ? ({ cursor: isDragging ? 'grabbing' : 'crosshair', userSelect: 'none' } as any)
            : null,
        ]}
        onLayout={(e) => {
          const nextWidth = e.nativeEvent.layout.width;
          if (nextWidth > 0) setCanvasWidth(nextWidth);
        }}
        {...webPointerHandlers}
      >
        <Pressable
          onPress={handleMapPress}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel="Interactive clinic map pin canvas. Click anywhere to place pin and auto-fill address."
          style={styles.mapCanvas}
          testID="clinic-map-canvas"
        >
          {tiles.map((tile) => (
            <Image
              key={tile.key}
              source={{ uri: tile.url }}
              style={[
                styles.mapTile,
                {
                  left: tile.left,
                  top: tile.top,
                },
              ]}
              resizeMode="cover"
              onError={() => setTileLoadErrorCount((prev) => prev + 1)}
            />
          ))}

          {pinPosition ? (
            <View
              pointerEvents="none"
              style={[
                styles.pinAnchor,
                {
                  left: pinPosition.left,
                  top: pinPosition.top,
                },
              ]}
              testID="clinic-map-pin-marker"
            >
              <View style={styles.pinHalo} />
              <View style={styles.pinBadge}>
                <Icon name="mapPin" size={theme.sizes.iconMd} color={theme.colors.onPrimary} />
              </View>
              <View style={styles.pinStem} />
            </View>
          ) : null}

          <View pointerEvents="none" style={styles.mapHintOverlay}>
            <Badge
              variant="neutral"
              size="sm"
              label={
                tileLoadErrorCount > 0 && tiles.length === tileLoadErrorCount
                  ? 'Map preview offline — click to pin'
                  : hasPin
                    ? `${(latitude as number).toFixed(5)}, ${(longitude as number).toFixed(5)}`
                    : 'Click map to drop pin'
              }
            />
          </View>
        </Pressable>

        <View style={styles.zoomControls}>
          <Button
            title=""
            variant="secondary"
            size="xs"
            icon="zoomIn"
            accessibilityLabel="Zoom in map"
            onPress={() => setZoom((z) => Math.min(MAX_ZOOM, z + 1))}
            disabled={zoom >= MAX_ZOOM}
          />
          <Button
            title=""
            variant="secondary"
            size="xs"
            icon="zoomOut"
            accessibilityLabel="Zoom out map"
            onPress={() => setZoom((z) => Math.max(MIN_ZOOM, z - 1))}
            disabled={zoom <= MIN_ZOOM}
          />
          <Button
            title=""
            variant="secondary"
            size="xs"
            icon="mapPin"
            accessibilityLabel="Recenter map view"
            onPress={handleRecenter}
          />
        </View>
      </View>

      {gpsError ? (
        <ThemedText variant="caption" color="emergency" style={styles.helperCopy}>
          {gpsError}
        </ThemedText>
      ) : null}

      <View style={styles.addressSummaryRow} testID="clinic-pin-address-summary">
        <Icon name="mapPin" size={theme.sizes.iconSm} color={theme.colors.primary} />
        <ThemedText
          variant="caption"
          color={displayedAddress ? 'text' : 'textMuted'}
          style={styles.addressSummaryText}
        >
          {displayedAddress || 'Click anywhere on the map to pin your clinic and fill the address.'}
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: theme.spacing.md,
  },
  searchRow: {
    width: '100%',
  },
  searchInput: {
    width: '100%',
    marginBottom: 0,
  },
  helperCopy: {
    marginTop: theme.spacing.xs,
  },
  resultsCard: {
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
    backgroundColor: theme.colors.surface,
    overflow: 'hidden',
    ...theme.shadows.sm,
  },
  resultsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: theme.spacing.md,
    paddingRight: theme.spacing.xs,
    paddingVertical: theme.spacing.xs,
    backgroundColor: theme.colors.surfaceSubtle,
    borderBottomWidth: theme.sizes.borderWidth,
    borderBottomColor: theme.colors.borderLight,
  },
  resultsScroll: {
    maxHeight: 220,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : null),
  },
  resultRowDivider: {
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  resultRowHovered: {
    backgroundColor: theme.colors.surfaceSubtle,
  },
  resultRowPressed: {
    backgroundColor: theme.colors.primaryLight,
  },
  resultIconChip: {
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  resultCopy: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  mapFrame: {
    position: 'relative',
    height: MAP_HEIGHT,
    borderRadius: theme.radii.lg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderDark,
    backgroundColor: theme.colors.surfaceMuted,
    overflow: 'hidden',
  },
  mapCanvas: {
    width: '100%',
    height: MAP_HEIGHT,
    position: 'relative',
  },
  mapTile: {
    position: 'absolute',
    width: TILE_SIZE,
    height: TILE_SIZE,
  },
  pinAnchor: {
    position: 'absolute',
    marginLeft: -20,
    marginTop: -44,
    width: 40,
    height: 44,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  pinHalo: {
    position: 'absolute',
    top: 0,
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryLight,
    opacity: 0.65,
  },
  pinBadge: {
    marginTop: theme.spacing.xs,
    width: theme.sizes.controlSm,
    height: theme.sizes.controlSm,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primary,
    borderWidth: 2,
    borderColor: theme.colors.onPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.md,
  },
  pinStem: {
    width: 3,
    height: 6,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.primaryDark,
  },
  mapHintOverlay: {
    position: 'absolute',
    left: theme.spacing.sm,
    bottom: theme.spacing.sm,
  },
  zoomControls: {
    position: 'absolute',
    right: theme.spacing.sm,
    top: theme.spacing.sm,
    gap: theme.spacing.xs,
  },
  addressSummaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceSubtle,
  },
  addressSummaryText: {
    flex: 1,
  },
});

export default ClinicLocationPinPicker;
