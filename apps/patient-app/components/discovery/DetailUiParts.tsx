import React, { useEffect, useMemo, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ImageStyle,
  type PressableStateCallbackType,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { typography } from '@clinicez/design-tokens';
import Card from '../ui/Card';
import ThemedText from '../ui/ThemedText';
import { AppIcon, type IconName } from '../ui/Icon';
import { buildWebTooltipProps } from '../ui/textUtils';
import { useClinicalEmpathyTheme } from '../../constants/clinicalEmpathy';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';
import { useScreenLayout } from '../../hooks/useScreenLayout';
import { resolvePublicMediaUrl } from '../../services/config/appConfig';
import type { ColorToken } from '../../constants/theme';

export function formatPrcCredential(value: string | null | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) return '';
  return /^prc[\s-]/i.test(trimmed) ? trimmed : `PRC ${trimmed}`;
}

export function formatPhpPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || price <= 0) {
    return 'Free';
  }
  return `₱${price.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatShortDateLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

export function extractNameInitials(name: string | null | undefined, maxLetters = 2): string {
  const words = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'CE';
  const filtered = words.filter((w) => !/^(dr|md|rn|dmd|od|pt|mr|ms|mrs)\.?$/i.test(w));
  const source = filtered.length > 0 ? filtered : words;
  if (source.length === 1) {
    return source[0].slice(0, maxLetters).toUpperCase();
  }
  return source
    .slice(0, maxLetters)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

export { formatDoctorDisplayName } from '../appointments/prepGuideModel';

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const DAY_INDEX_LOOKUP: Record<string, number> = {
  sunday: 0,
  sun: 0,
  '0': 0,
  monday: 1,
  mon: 1,
  '1': 1,
  tuesday: 2,
  tue: 2,
  '2': 2,
  wednesday: 3,
  wed: 3,
  '3': 3,
  thursday: 4,
  thu: 4,
  '4': 4,
  friday: 5,
  fri: 5,
  '5': 5,
  saturday: 6,
  sat: 6,
  '6': 6,
};

export function formatTime12h(value: string): string {
  const trimmed = value.trim();
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return trimmed;
  const hour24 = Number.parseInt(match[1], 10);
  const minutes = match[2];
  if (Number.isNaN(hour24) || hour24 < 0 || hour24 > 23) return trimmed;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minutes} ${period}`;
}

export interface AvailabilityWindowLike {
  dayOfWeek: string | number;
  startTime: string;
  endTime: string;
}

export function formatGroupedSchedule(
  availabilities: ReadonlyArray<AvailabilityWindowLike> | null | undefined,
): string[] {
  if (!availabilities || availabilities.length === 0) return [];

  const spansByDay = new Map<number, string[]>();
  const fallback: string[] = [];

  for (const win of availabilities) {
    const timeLabel = `${formatTime12h(win.startTime)} – ${formatTime12h(win.endTime)}`;
    const idx = DAY_INDEX_LOOKUP[String(win.dayOfWeek).trim().toLowerCase()];
    if (typeof idx !== 'number') {
      fallback.push(`${String(win.dayOfWeek).trim()} · ${timeLabel}`);
      continue;
    }
    const existing = spansByDay.get(idx) ?? [];
    if (!existing.includes(timeLabel)) {
      existing.push(timeLabel);
      spansByDay.set(idx, existing);
    }
  }

  const orderedEntries: Array<{ pos: number; dayLabel: string; schedule: string }> = [];
  WEEKDAY_ORDER.forEach((dayIdx, pos) => {
    const spans = spansByDay.get(dayIdx);
    if (spans && spans.length > 0) {
      orderedEntries.push({
        pos,
        dayLabel: WEEKDAY_SHORT[dayIdx],
        schedule: spans.join(', '),
      });
    }
  });

  if (orderedEntries.length === 0) {
    return fallback;
  }

  const firstSchedule = orderedEntries[0].schedule;
  if (
    orderedEntries.length === 7 &&
    orderedEntries.every((entry) => entry.schedule === firstSchedule)
  ) {
    return [`Daily · ${firstSchedule}`, ...fallback];
  }

  const grouped: string[] = [];
  let runStart = 0;
  for (let i = 1; i <= orderedEntries.length; i++) {
    const prev = orderedEntries[i - 1];
    const curr = orderedEntries[i];
    const contiguous =
      Boolean(curr) && curr.pos === prev.pos + 1 && curr.schedule === prev.schedule;
    if (!contiguous) {
      const startItem = orderedEntries[runStart];
      const count = i - runStart;
      if (count >= 3) {
        grouped.push(`${startItem.dayLabel}–${prev.dayLabel} · ${prev.schedule}`);
      } else if (count === 2) {
        grouped.push(`${startItem.dayLabel}, ${prev.dayLabel} · ${prev.schedule}`);
      } else {
        grouped.push(`${startItem.dayLabel} · ${startItem.schedule}`);
      }
      runStart = i;
    }
  }

  return [...grouped, ...fallback];
}

export const DETAIL_HEADER_OFFSET = 64;

/**
 * Fluid hero display heading that scales smoothly between compact mobile (`h2`)
 * and tablet/desktop (`h1`) so facility and provider names always lead the page hierarchy.
 */
export function DetailHeroTitle({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<TextStyle>;
}) {
  const { width } = useBreakpoint();
  const { textScaleMultiplier = 1 } = useAppTheme();

  const fluidStyle: StyleProp<TextStyle> =
    Platform.OS === 'web'
      ? ({
          fontSize:
            textScaleMultiplier === 1
              ? 'clamp(22px, 1.1rem + 1.5vw, 28px)'
              : `calc(clamp(22px, 1.1rem + 1.5vw, 28px) * ${textScaleMultiplier})`,
          lineHeight:
            textScaleMultiplier === 1
              ? 'clamp(28px, 1.45rem + 1.8vw, 36px)'
              : `calc(clamp(28px, 1.45rem + 1.8vw, 36px) * ${textScaleMultiplier})`,
        } as unknown as TextStyle)
      : (() => {
          const progress = Math.min(1, Math.max(0, (width - 320) / (768 - 320)));
          const baseSize =
            typography.h2.fontSize +
            (typography.h1.fontSize - typography.h2.fontSize) * progress;
          const baseLine =
            typography.h2.lineHeight +
            (typography.h1.lineHeight - typography.h2.lineHeight) * progress;
          return {
            fontSize: Math.round(baseSize * textScaleMultiplier * 10) / 10,
            lineHeight: Math.round(baseLine * textScaleMultiplier * 10) / 10,
          };
        })();

  return (
    <ThemedText variant="h1" style={[fluidStyle, style]}>
      {children}
    </ThemedText>
  );
}

export interface DetailMetaRowProps {
  icon: IconName;
  iconSize?: number;
  iconColor?: ColorToken;
  text: string;
  variant?: 'body' | 'caption' | 'captionBold';
  textColor?: ColorToken;
  gap?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Multi-line-safe metadata row. Locks the leading icon to the optical vertical center
 * of line 1 so wrapped 2–3 line text never floats the icon into the middle of the block.
 */
export function DetailMetaRow({
  icon,
  iconSize,
  iconColor = 'textMuted',
  text,
  variant = 'caption',
  textColor = 'textSecondary',
  gap,
  style,
}: DetailMetaRowProps) {
  const { spacing, sizes } = useAppTheme();
  const resolvedIconSize = iconSize ?? sizes.iconSm;
  const lineHeight = typography[variant].lineHeight;

  return (
    <View style={[styles.metaRowWrap, { gap: gap ?? spacing.xs }, style]}>
      <View style={[styles.firstLineIconSlot, { height: lineHeight }]}>
        <AppIcon name={icon} size={resolvedIconSize} color={iconColor} />
      </View>
      <ThemedText variant={variant} color={textColor} style={styles.metaRowText}>
        {text}
      </ThemedText>
    </View>
  );
}

/**
 * Full-bleed top ambient gradient wash shared across Doctor Profile and Clinic Details.
 * Dissolves seamlessly into the page canvas with zero border, frame, or bottom edge.
 */
export function DetailAmbientBackdrop({ height = 280 }: { height?: number }) {
  const { colors } = useAppTheme();
  const ce = useClinicalEmpathyTheme();

  return (
    <View pointerEvents="none" style={[styles.ambientBackdrop, { height }]}>
      <LinearGradient
        colors={[
          ce.colors.mintBadgeBg,
          ce.colors.mintSoftBg,
          ce.colors.welcomeSurface,
          colors.background,
          colors.background,
        ]}
        locations={[0, 0.2, 0.52, 0.88, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}

export interface DetailHeroAvatarProps {
  name: string;
  avatarUrl?: string | null;
  kind: 'clinic' | 'doctor';
  size?: number;
}

/**
 * Generates an Apple-style continuous superellipse squircle SVG path alongside an exact
 * inward-normal concentric inner path so outer and inner walls stay equidistant at every corner.
 */
export function buildConcentricSquirclePaths(
  size: number,
  inset: number,
  exponent = 4.4,
): { outer: string; inner: string } {
  const half = size / 2;
  const diag = Math.pow(0.5, 1 / exponent);
  const steps = 12;
  const unitPoints: Array<{ x: number; y: number }> = [];

  const pushArc = (fn: (t: number) => { x: number; y: number }, reverse = false) => {
    for (let k = 0; k < steps; k++) {
      const frac = reverse ? 1 - k / steps : k / steps;
      unitPoints.push(fn(frac * diag));
    }
  };

  const curve = (t: number) => Math.pow(Math.max(0, 1 - Math.pow(t, exponent)), 1 / exponent);

  pushArc((t) => ({ x: t, y: -curve(t) }), false);
  pushArc((t) => ({ x: curve(t), y: -t }), true);
  pushArc((t) => ({ x: curve(t), y: t }), false);
  pushArc((t) => ({ x: t, y: curve(t) }), true);
  pushArc((t) => ({ x: -t, y: curve(t) }), false);
  pushArc((t) => ({ x: -curve(t), y: t }), true);
  pushArc((t) => ({ x: -curve(t), y: -t }), false);
  pushArc((t) => ({ x: -t, y: -curve(t) }), true);

  const outerPts = unitPoints.map((p) => ({
    x: half + half * p.x,
    y: half + half * p.y,
  }));

  const count = outerPts.length;
  const innerPts = outerPts.map((pt, i) => {
    const prev = outerPts[(i - 1 + count) % count];
    const next = outerPts[(i + 1) % count];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len;
    const ny = tx / len;
    return {
      x: pt.x + nx * inset,
      y: pt.y + ny * inset,
    };
  });

  const toPath = (pts: ReadonlyArray<{ x: number; y: number }>) =>
    `${pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ')} Z`;

  return {
    outer: toPath(outerPts),
    inner: toPath(innerPts),
  };
}

export interface ClinicSquircleThumbProps {
  name: string;
  logoUrl?: string | null;
  size?: number;
  fallbackIcon?: IconName;
  iconStrokeWidth?: number;
  tone?: 'subtle' | 'solid' | 'secondary';
  textVariant?: 'bodyBold' | 'smallBold' | 'bodyMedium' | 'smallMedium';
}

/**
 * Compact Apple-style continuous squircle thumbnail for clinics, doctors, organizations, and services.
 */
export function ClinicSquircleThumb({
  name,
  logoUrl,
  size = 40,
  fallbackIcon,
  iconStrokeWidth = 1.6,
  tone = 'subtle',
  textVariant,
}: ClinicSquircleThumbProps) {
  const { colors, radii, sizes } = useAppTheme();
  const [imageError, setImageError] = useState(false);
  const resolvedLogoUrl = resolvePublicMediaUrl(logoUrl);

  useEffect(() => {
    setImageError(false);
  }, [resolvedLogoUrl]);

  const initials = extractNameInitials(name);
  const showImage = Boolean(resolvedLogoUrl && !imageError);
  const isSolid = tone === 'solid';
  const isSecondary = tone === 'secondary';
  const squircleFill = isSolid
    ? colors.primary
    : isSecondary
      ? colors.surfaceSubtle
      : colors.primaryLight;
  const squircleStroke = isSolid
    ? undefined
    : isSecondary
      ? colors.border
      : colors.primaryBorder;
  const squircleFg = isSolid
    ? 'onPrimary'
    : isSecondary
      ? 'textSecondary'
      : 'primaryText';
  const resolvedVariant = textVariant ?? (size >= 48 ? 'bodyMedium' : 'smallMedium');
  const resolvedIconSize =
    size >= 48 ? sizes.iconLg - 2 : size >= 40 ? sizes.iconMd - 1 : sizes.iconSm + 2;
  const paths = useMemo(
    () => buildConcentricSquirclePaths(size, sizes.borderWidth / 2),
    [size, sizes.borderWidth],
  );

  return (
    <View
      style={[
        styles.squircleThumbWrap,
        {
          width: size,
          height: size,
        },
        Platform.OS !== 'web'
          ? ({
              borderRadius: radii.md,
              overflow: 'hidden',
              borderCurve: 'continuous',
            } as unknown as ViewStyle)
          : null,
      ]}
    >
      {showImage ? (
        Platform.OS === 'web' ? (
          <>
            <View
              style={[
                StyleSheet.absoluteFill,
                { clipPath: `path('${paths.outer}')` } as unknown as ViewStyle,
              ]}
            >
              <Image
                source={{ uri: resolvedLogoUrl! }}
                style={[styles.heroAvatarImg, { backgroundColor: colors.surfaceSubtle }]}
                resizeMode="cover"
                onError={() => setImageError(true)}
              />
            </View>
            <Svg
              width={size}
              height={size}
              viewBox={`0 0 ${size} ${size}`}
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            >
              <Path
                d={paths.inner}
                fill="none"
                stroke={colors.primaryBorder}
                strokeWidth={sizes.borderWidth}
              />
            </Svg>
          </>
        ) : (
          <Image
            source={{ uri: resolvedLogoUrl! }}
            style={[
              styles.heroAvatarImg,
              { borderRadius: radii.md, backgroundColor: colors.surfaceSubtle },
              { borderCurve: 'continuous' } as unknown as ImageStyle,
            ]}
            resizeMode="cover"
            onError={() => setImageError(true)}
          />
        )
      ) : (
        <>
          <Svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          >
            <Path
              d={isSolid ? paths.outer : paths.inner}
              fill={squircleFill}
              stroke={squircleStroke}
              strokeWidth={isSolid ? 0 : sizes.borderWidth}
            />
          </Svg>
          <View pointerEvents="none" style={styles.heroInitialsOverlay}>
            {fallbackIcon ? (
              <AppIcon
                name={fallbackIcon}
                size={resolvedIconSize}
                strokeWidth={iconStrokeWidth}
                color={squircleFg}
              />
            ) : (
              <ThemedText
                variant={resolvedVariant}
                color={squircleFg}
              >
                {initials}
              </ThemedText>
            )}
          </View>
        </>
      )}
    </View>
  );
}

export const SquircleThumb = ClinicSquircleThumb;

/**
 * Elevated profile avatar (circular) or Apple-squircle concentric clinic mark anchored on the ambient backdrop.
 */
export function DetailHeroAvatar({
  name,
  avatarUrl,
  kind,
  size = 76,
}: DetailHeroAvatarProps) {
  const { colors, radii, shadows, sizes, spacing } = useAppTheme();
  const [imageError, setImageError] = useState(false);
  const resolvedAvatarUrl = resolvePublicMediaUrl(avatarUrl);

  useEffect(() => {
    setImageError(false);
  }, [resolvedAvatarUrl]);

  const initials = extractNameInitials(name);
  const showImage = Boolean(resolvedAvatarUrl && !imageError);
  const frameInset = spacing.xs;
  const clinicSquircle = useMemo(
    () => buildConcentricSquirclePaths(size, frameInset),
    [size, frameInset],
  );

  if (kind === 'clinic') {
    const innerNativeRadius = Math.max(radii.xs, radii.xl - frameInset);

    return (
      <View
        style={[
          styles.heroSquircleWrap,
          {
            width: size,
            height: size,
            borderRadius: radii.xl,
            backgroundColor: colors.transparent,
          },
          Platform.OS !== 'web' ? ({ borderCurve: 'continuous' } as unknown as ViewStyle) : null,
          shadows.md as unknown as ViewStyle,
        ]}
      >
        <Svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        >
          <Path d={clinicSquircle.outer} fill={colors.card} />
          {!showImage ? (
            <Path
              d={clinicSquircle.inner}
              fill={colors.primaryLight}
              stroke={colors.primaryBorder}
              strokeWidth={sizes.borderWidth}
            />
          ) : null}
        </Svg>

        {showImage ? (
          Platform.OS === 'web' ? (
            <>
              <View
                style={[
                  StyleSheet.absoluteFill,
                  { clipPath: `path('${clinicSquircle.inner}')` } as unknown as ViewStyle,
                ]}
              >
                <Image
                  source={{ uri: resolvedAvatarUrl! }}
                  style={[styles.heroAvatarImg, { backgroundColor: colors.surfaceSubtle }]}
                  resizeMode="cover"
                  accessibilityRole="image"
                  accessibilityLabel={name}
                  onError={() => setImageError(true)}
                />
              </View>
              <Svg
                width={size}
                height={size}
                viewBox={`0 0 ${size} ${size}`}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
              >
                <Path
                  d={clinicSquircle.inner}
                  fill="none"
                  stroke={colors.primaryBorder}
                  strokeWidth={sizes.borderWidth}
                />
              </Svg>
            </>
          ) : (
            <View
              style={{
                flex: 1,
                width: '100%',
                padding: frameInset,
              }}
            >
              <Image
                source={{ uri: resolvedAvatarUrl! }}
                style={[
                  styles.heroAvatarImg,
                  {
                    borderRadius: innerNativeRadius,
                    backgroundColor: colors.surfaceSubtle,
                    borderColor: colors.primaryBorder,
                    borderWidth: sizes.borderWidth,
                  },
                  { borderCurve: 'continuous' } as unknown as ImageStyle,
                ]}
                resizeMode="cover"
                accessibilityRole="image"
                accessibilityLabel={name}
                onError={() => setImageError(true)}
              />
            </View>
          )
        ) : (
          <View pointerEvents="none" style={styles.heroInitialsOverlay}>
            <ThemedText variant="h2" color="primaryText">
              {initials}
            </ThemedText>
          </View>
        )}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.heroAvatarRing,
        {
          width: size,
          height: size,
          borderRadius: radii.full,
          borderColor: colors.card,
          backgroundColor: colors.card,
        },
        shadows.md as unknown as ViewStyle,
      ]}
    >
      {showImage ? (
        <Image
          source={{ uri: resolvedAvatarUrl! }}
          style={[
            styles.heroAvatarImg,
            {
              borderRadius: radii.full,
              backgroundColor: colors.surfaceSubtle,
            },
          ]}
          resizeMode="cover"
          accessibilityRole="image"
          accessibilityLabel={name}
          onError={() => setImageError(true)}
        />
      ) : (
        <View
          style={[
            styles.heroAvatarImg,
            {
              borderRadius: radii.full,
              backgroundColor: colors.primaryLight,
              borderColor: colors.primaryBorder,
              borderWidth: StyleSheet.hairlineWidth,
            },
          ]}
        >
          <ThemedText variant="h2" color="primaryText">
            {initials}
          </ThemedText>
        </View>
      )}
    </View>
  );
}

export type DetailSectionTone = 'primary' | 'success' | 'warning' | 'info' | 'neutral';

const SECTION_ICON_COLORS: Record<DetailSectionTone, ColorToken> = {
  primary: 'primaryText',
  success: 'successText',
  warning: 'warningText',
  info: 'infoText',
  neutral: 'textSecondary',
};

export interface DetailSectionCardProps {
  title: string;
  subtitle?: string;
  icon?: IconName;
  iconTone?: DetailSectionTone;
  count?: number;
  headerPlacement?: 'inside' | 'outside';
  right?: React.ReactNode;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Subtle Level-1 elevated content section. Supports `headerPlacement="inside"`
 * for single-block cards (default) and `headerPlacement="outside"` for list cards.
 */
export function DetailSectionCard({
  title,
  subtitle,
  icon,
  iconTone = 'primary',
  count,
  headerPlacement = 'inside',
  right,
  children,
  style,
}: DetailSectionCardProps) {
  const { spacing, radii, sizes } = useAppTheme();
  const iconColor = SECTION_ICON_COLORS[iconTone];
  const isOutside = headerPlacement === 'outside';

  const headerNode = (
    <View
      style={[
        styles.sectionHeaderRow,
        isOutside ? { gap: spacing.sm, paddingHorizontal: spacing.xxs } : { gap: spacing.sm },
      ]}
    >
      <View style={[styles.sectionHeaderLeft, { gap: spacing.sm }]}>
        {icon ? <AppIcon name={icon} size={sizes.iconMd - 2} color={iconColor} /> : null}
        <View style={styles.sectionTitleCol}>
          <View style={[styles.sectionTitleRow, { gap: spacing.xs }]}>
            <ThemedText variant="h3" truncate style={styles.sectionTitleText}>
              {title}
            </ThemedText>
            {count !== undefined ? (
              <ThemedText variant="small" color="textMuted" tooltip={false}>
                ({count})
              </ThemedText>
            ) : null}
          </View>
          {subtitle ? (
            <ThemedText variant="caption" color="textMuted" numberOfLines={2}>
              {subtitle}
            </ThemedText>
          ) : null}
        </View>
      </View>
      {right ? <View style={styles.sectionRight}>{right}</View> : null}
    </View>
  );

  if (isOutside) {
    return (
      <View style={[styles.sectionBlock, { gap: spacing.sm }]}>
        {headerNode}
        <Card padding="lg" elevation="sm" style={[{ borderRadius: radii.xl }, style]}>
          {children}
        </Card>
      </View>
    );
  }

  return (
    <Card
      padding="lg"
      elevation="sm"
      style={[{ borderRadius: radii.xl, gap: spacing.md }, style]}
    >
      {headerNode}
      {children}
    </Card>
  );
}

export interface DetailMetricItem {
  label: string;
  value: string;
  icon?: IconName;
  tone?: 'default' | 'primary' | 'success' | 'warning';
}

const METRIC_VALUE_COLORS: Record<NonNullable<DetailMetricItem['tone']>, ColorToken> = {
  default: 'text',
  primary: 'primaryText',
  success: 'successText',
  warning: 'warningText',
};

/**
 * Borderless summary metric strip with hairline vertical separators.
 */
export function DetailMetricStrip({ items }: { items: DetailMetricItem[] }) {
  const { colors, spacing } = useAppTheme();

  if (items.length === 0) return null;

  return (
    <View style={styles.metricStrip}>
      {items.map((item, idx) => {
        const valueColor = METRIC_VALUE_COLORS[item.tone ?? 'default'];
        return (
          <React.Fragment key={`${item.label}-${idx}`}>
            {idx > 0 ? (
              <View
                accessibilityRole="none"
                style={[styles.metricDivider, { backgroundColor: colors.borderLight }]}
              />
            ) : null}
            <View
              style={[
                styles.metricCell,
                {
                  paddingVertical: spacing.xs,
                  paddingLeft: idx === 0 ? 0 : spacing.md,
                  paddingRight: idx === items.length - 1 ? 0 : spacing.md,
                  gap: spacing.xxs,
                },
              ]}
            >
              <ThemedText variant="caption" color="textMuted" truncate>
                {item.label}
              </ThemedText>
              <ThemedText variant="bodyBold" color={valueColor} numberOfLines={2}>
                {item.value}
              </ThemedText>
            </View>
          </React.Fragment>
        );
      })}
    </View>
  );
}

type WebInteraction = PressableStateCallbackType & { hovered?: boolean; focused?: boolean };

export interface InteractiveLinkRowProps {
  icon?: IconName;
  leading?: React.ReactNode;
  label: string;
  sublabel?: string;
  trailingIcon?: IconName;
  onPress: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Borderless list row for use inside a `DetailSectionCard`, eliminating double borders.
 */
export function InteractiveLinkRow({
  icon,
  leading,
  label,
  sublabel,
  trailingIcon = 'forward',
  onPress,
  accessibilityLabel,
  style,
}: InteractiveLinkRowProps) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const resolvedLabel = accessibilityLabel ?? (sublabel ? `${label}, ${sublabel}` : label);
  const webTooltipProps = buildWebTooltipProps({
    slot: 'row',
    tooltipText: resolvedLabel,
    triggerMode: 'auto',
    truncate: true,
  });

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={resolvedLabel}
      {...webTooltipProps}
      style={(s) => {
        const state = s as WebInteraction;
        return [
          styles.linkRow,
          {
            backgroundColor:
              state.hovered || state.pressed ? colors.surfaceSubtle : colors.transparent,
            borderRadius: radii.md,
            paddingHorizontal: spacing.sm,
            paddingVertical: spacing.sm + spacing.xxs,
            gap: spacing.md,
            opacity: state.pressed ? 0.85 : 1,
          },
          Platform.OS === 'web'
            ? ({
                cursor: 'pointer',
                transition: 'background-color 120ms ease',
              } as unknown as ViewStyle)
            : null,
          Platform.OS === 'web' && state.focused
            ? ({
                outlineColor: colors.focusRing,
                outlineWidth: 2,
                outlineOffset: 2,
                outlineStyle: 'solid',
              } as unknown as ViewStyle)
            : null,
          style,
        ];
      }}
    >
      {leading ?? (icon ? <AppIcon name={icon} size={sizes.iconMd - 2} color="primaryText" /> : null)}
      <View style={styles.linkTextCol}>
        <ThemedText variant="bodyBold" color="text" truncate tooltip={false}>
          {label}
        </ThemedText>
        {sublabel ? (
          <ThemedText variant="caption" color="textMuted" truncate tooltip={false}>
            {sublabel}
          </ThemedText>
        ) : null}
      </View>
      <AppIcon name={trailingIcon} size={sizes.iconSm} color="textMuted" />
    </Pressable>
  );
}

export interface StickyBottomActionBarProps {
  summaryLabel?: string;
  summaryValue?: string;
  primaryAction?: React.ReactNode;
  secondaryAction?: React.ReactNode;
}

/**
 * Clean flat mobile sticky bottom bar with a subtle hairline divider (zero shadow).
 */
export function StickyBottomActionBar({
  summaryLabel,
  summaryValue,
  primaryAction,
  secondaryAction,
}: StickyBottomActionBarProps) {
  const { colors, spacing } = useAppTheme();
  const layout = useScreenLayout();
  const hasSummary = Boolean(summaryLabel || summaryValue);

  if (!primaryAction && !secondaryAction) return null;

  return (
    <View
      style={[
        styles.stickyBar,
        {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          ...layout.stickyFooterBarPadding,
          gap: spacing.md,
        },
      ]}
    >
      {hasSummary ? (
        <View style={styles.stickySummaryCol}>
          {summaryLabel ? (
            <ThemedText variant="caption" color="textMuted" truncate>
              {summaryLabel}
            </ThemedText>
          ) : null}
          {summaryValue ? (
            <ThemedText variant="bodyBold" color="text" truncate>
              {summaryValue}
            </ThemedText>
          ) : null}
        </View>
      ) : null}
      <View style={[styles.stickyActionsRow, !hasSummary ? styles.stickyActionsExpanded : null, { gap: spacing.sm }]}>
        {secondaryAction}
        {primaryAction}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ambientBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  heroSquircleWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  squircleThumbWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  heroInitialsOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroAvatarRing: {
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroAvatarImg: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBlock: {
    width: '100%',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  sectionTitleCol: {
    flex: 1,
    minWidth: 0,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  sectionTitleText: {
    flexShrink: 1,
  },
  sectionRight: {
    flexShrink: 0,
  },
  metricStrip: {
    flexDirection: 'row',
    alignItems: 'stretch',
    width: '100%',
    overflow: 'hidden',
  },
  metricDivider: {
    width: StyleSheet.hairlineWidth,
  },
  metricCell: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'flex-start',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  linkTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  stickyBar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stickySummaryCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  stickyActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  stickyActionsExpanded: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  metaRowWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  firstLineIconSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  metaRowText: {
    flex: 1,
    minWidth: 0,
  },
});
