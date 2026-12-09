import React, { memo } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import Button, { type ButtonVariant } from '../ui/Button';
import Card from '../ui/Card';
import EmptyState from '../ui/EmptyState';
import { MotionCardEnter } from '../ui/Motion';
import ThemedText from '../ui/ThemedText';
import { SquircleThumb } from '../discovery/DetailUiParts';
import { useAppTheme } from '../../contexts/ThemeContext';
import { useBreakpoint } from '../../hooks/useBreakpoint';

export interface SuggestedCareServiceItem {
  id: string;
  title: string;
  subtitle: string;
  detail: string;
  badgeType: 'doctor' | 'video' | 'shield';
  imageUrl?: string | null;
  buttonLabel: string;
  buttonVariant: 'primary' | 'mint' | 'outline';
  onPress?: () => void;
}

export interface EmptyAppointmentsViewProps {
  title?: string;
  subtitle?: string;
  onFindDoctorPress: () => void;
  onQuickConnectPress?: () => void;
  suggestedServices?: SuggestedCareServiceItem[];
}

function resolveButtonVariant(variant: SuggestedCareServiceItem['buttonVariant']): ButtonVariant {
  if (variant === 'primary') return 'primary';
  if (variant === 'mint') return 'secondary';
  return 'outline';
}

function EmptyAppointmentsViewComponent({
  title = 'No Appointments Scheduled',
  subtitle = "You don't have any upcoming visits or consultations across your care network.",
  onFindDoctorPress,
  onQuickConnectPress,
  suggestedServices = [],
}: EmptyAppointmentsViewProps) {
  const { radii, spacing } = useAppTheme();
  const { width } = useBreakpoint();
  const stackServiceCards = width < 420;

  return (
    <View style={[styles.container, { gap: spacing.xl }]}>
      <EmptyState
        centered
        icon="calendarX"
        title={title}
        message={subtitle}
        actionLabel="Find a Doctor & Book"
        onActionPress={onFindDoctorPress}
      />

      {suggestedServices.length > 0 ? (
        <View style={[styles.suggestedSection, { gap: spacing.md }]}>
          <View style={styles.sectionHeaderRow}>
            <ThemedText variant="h3" accessibilityRole="header">
              Suggested Care Services
            </ThemedText>

            {onQuickConnectPress ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Quick Connect"
                onPress={onQuickConnectPress}
                hitSlop={8}
                style={({ pressed }) => [
                  { opacity: pressed ? 0.72 : 1 },
                  Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as ViewStyle) : null,
                ]}
              >
                <ThemedText variant="smallBold" color="primaryText">
                  Quick Connect
                </ThemedText>
              </Pressable>
            ) : null}
          </View>

          <View style={[styles.servicesList, { gap: spacing.md }]}>
            {suggestedServices.map((service, index) => (
              <MotionCardEnter key={service.id} index={index}>
                <Card
                  padding="md"
                  elevation="sm"
                  style={[
                    stackServiceCards ? styles.serviceCardStacked : styles.serviceCard,
                    { borderRadius: radii.xl, gap: spacing.md },
                  ]}
                >
                  <View style={[styles.serviceTopRow, { gap: spacing.md }]}>
                    <View style={styles.serviceLeftBlock}>
                      {service.badgeType === 'doctor' ? (
                        <SquircleThumb
                          name={service.subtitle}
                          logoUrl={service.imageUrl}
                          size={48}
                        />
                      ) : (
                        <SquircleThumb
                          name={service.title}
                          fallbackIcon={service.badgeType === 'video' ? 'video' : 'hospital'}
                          tone="subtle"
                          size={48}
                        />
                      )}
                    </View>

                    <View style={styles.serviceContentBlock}>
                      <ThemedText variant="bodyBold" numberOfLines={2}>
                        {service.title}
                      </ThemedText>
                      <ThemedText variant="small" color="textSecondary" numberOfLines={1}>
                        {service.subtitle}
                      </ThemedText>
                      <ThemedText variant="smallBold" color="primaryText" numberOfLines={1}>
                        {service.detail}
                      </ThemedText>
                    </View>
                  </View>

                  <View
                    style={
                      stackServiceCards
                        ? styles.serviceActionFullWrap
                        : styles.serviceActionInlineWrap
                    }
                  >
                    <Button
                      label={service.buttonLabel}
                      variant={resolveButtonVariant(service.buttonVariant)}
                      size="sm"
                      shape="pill"
                      fullWidth={stackServiceCards}
                      disabled={!service.onPress}
                      accessibilityLabel={service.buttonLabel}
                      onPress={service.onPress}
                    />
                  </View>
                </Card>
              </MotionCardEnter>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export const EmptyAppointmentsView = memo(EmptyAppointmentsViewComponent);
export default EmptyAppointmentsView;

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  suggestedSection: {
    width: '100%',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  servicesList: {
    width: '100%',
  },
  serviceCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  serviceCardStacked: {
    width: '100%',
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  serviceTopRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
  },
  serviceLeftBlock: {
    flexShrink: 0,
  },
  serviceContentBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  serviceActionInlineWrap: {
    flexShrink: 0,
  },
  serviceActionFullWrap: {
    width: '100%',
  },
});
