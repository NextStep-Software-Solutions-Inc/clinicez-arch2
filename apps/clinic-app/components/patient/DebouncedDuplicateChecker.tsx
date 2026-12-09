import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  StyleProp,
  ViewStyle,
} from 'react-native';
import ThemedText from '../ui/ThemedText';
import { IconSlot } from '../ui/Icon';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Skeleton from '../ui/Skeleton';
import { theme } from '../../constants/theme';
import { clinicService, DuplicateMatch } from '../../services/clinicService';

export interface DebouncedDuplicateCheckerProps {
  philHealthNumber?: string;
  contactNumber?: string;
  firstName?: string;
  lastName?: string;
  dateOfBirth?: string;
  excludePatientId?: string;
  debounceMs?: number; // default: 400ms
  onSelectExistingPatient?: (patientId: string, match?: DuplicateMatch) => void;
  onSelectDuplicate?: (patientId: string) => void;
  onDuplicatesFound?: (hasDuplicates: boolean, matches: DuplicateMatch[]) => void;
  containerStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

export function splitMatchReasons(reason?: string | null): string[] {
  if (!reason) return [];
  return reason
    .split(/\s*[•|]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export default function DebouncedDuplicateChecker({
  philHealthNumber,
  contactNumber,
  firstName,
  lastName,
  dateOfBirth,
  excludePatientId,
  debounceMs = 400,
  onSelectExistingPatient,
  onSelectDuplicate,
  onDuplicatesFound,
  containerStyle,
  testID = 'debounced-duplicate-checker',
}: DebouncedDuplicateCheckerProps) {
  const [checking, setChecking] = useState(false);
  const [matches, setMatches] = useState<DuplicateMatch[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const sequenceRef = useRef(0);

  const handleSelect = (patientId: string, item: DuplicateMatch) => {
    onSelectExistingPatient?.(patientId, item);
    onSelectDuplicate?.(patientId);
  };

  useEffect(() => {
    const rawPin = (philHealthNumber || '').replace(/\D/g, '');
    const rawContact = (contactNumber || '').replace(/\D/g, '');
    const fn = (firstName || '').trim();
    const ln = (lastName || '').trim();
    const dob = (dateOfBirth || '').trim();

    const hasSufficientPin = rawPin.length >= 10;
    const hasSufficientContact = rawContact.length >= 7;
    const hasSufficientNameDob = fn.length >= 2 && ln.length >= 2 && dob.length >= 8;

    if (!hasSufficientPin && !hasSufficientContact && !hasSufficientNameDob) {
      sequenceRef.current += 1;
      setChecking(false);
      setMatches([]);
      onDuplicatesFound?.(false, []);
      return undefined;
    }

    setChecking(true);
    const ticket = ++sequenceRef.current;

    const timer = setTimeout(async () => {
      try {
        const [result] = await clinicService.checkPatientDuplicates({
          philHealthNumber: rawPin.length >= 10 ? philHealthNumber?.trim() : undefined,
          contactNumber: rawContact.length >= 7 ? contactNumber?.trim() : undefined,
          firstName: hasSufficientNameDob ? fn : undefined,
          lastName: hasSufficientNameDob ? ln : undefined,
          dateOfBirth: hasSufficientNameDob ? dob : undefined,
          excludePatientId: excludePatientId || undefined,
        });

        if (ticket !== sequenceRef.current) return;

        setChecking(false);
        const filteredMatches = (result?.matches || []).filter(
          (m) => !excludePatientId || m.patientId !== excludePatientId
        );
        if (result && result.hasDuplicates && filteredMatches.length > 0) {
          setMatches(filteredMatches);
          setCollapsed(false);
          onDuplicatesFound?.(true, filteredMatches);
        } else {
          setMatches([]);
          onDuplicatesFound?.(false, []);
        }
      } catch {
        if (ticket !== sequenceRef.current) return;
        setChecking(false);
      }
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [
    philHealthNumber,
    contactNumber,
    firstName,
    lastName,
    dateOfBirth,
    excludePatientId,
    debounceMs,
    onDuplicatesFound,
  ]);

  if (checking && matches.length === 0) {
    return (
      <View style={[styles.loadingRow, containerStyle]} testID={`${testID}-loading`}>
        <Skeleton width={14} height={14} radius={theme.radii.full} />
        <ThemedText variant="caption" color={theme.colors.textMuted}>
          Checking for existing patient records...
        </ThemedText>
      </View>
    );
  }

  if (matches.length === 0) {
    return null;
  }

  return (
    <View style={[styles.bannerContainer, containerStyle]} testID={testID}>
      {/* Header Row */}
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <IconSlot value="alert" size={theme.sizes.iconMd} color={theme.colors.warning} />
          <ThemedText variant="smallBold" color={theme.colors.warningText}>
            Possible Duplicate Record ({matches.length})
          </ThemedText>
          {checking ? (
            <Skeleton width={12} height={12} radius={theme.radii.full} style={styles.inlineSpinner} />
          ) : null}
        </View>

        <Button
          title={collapsed ? 'Show' : 'Hide'}
          variant="ghost"
          size="xs"
          onPress={() => setCollapsed(!collapsed)}
        />
      </View>

      {/* Matched Records */}
      {!collapsed ? (
        <View style={styles.matchesList}>
          {matches.map((item) => {
            const reasons = splitMatchReasons(item.matchReason);
            return (
              <View key={item.patientId} style={styles.matchCard}>
                <View style={styles.matchInfo}>
                  <View style={styles.patientNameRow}>
                    <ThemedText variant="bodyBold" color={theme.colors.text}>
                      {item.fullName}
                    </ThemedText>
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      ({item.patientCode})
                    </ThemedText>
                  </View>

                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    DOB: {item.dateOfBirth}
                    {item.contactNumber ? ` • Phone: ${item.contactNumber}` : ''}
                    {item.philHealthNumber ? ` • PIN: ${item.philHealthNumber}` : ''}
                  </ThemedText>

                  <View style={styles.badgeRow}>
                    {item.activeQueueTicket ? (
                      <Badge
                        label={`In Queue: ${item.activeQueueTicket}`}
                        variant="info"
                        size="sm"
                        icon="ticket"
                        tooltip={
                          item.activeQueueStatus
                            ? `Active queue ticket ${item.activeQueueTicket} (${item.activeQueueStatus})`
                            : `Active queue ticket ${item.activeQueueTicket}`
                        }
                      />
                    ) : null}
                    {reasons.map((reason, idx) => (
                      <Badge
                        key={`${item.patientId}-reason-${idx}`}
                        label={reason}
                        variant="warning"
                        size="sm"
                        icon="alertCircle"
                      />
                    ))}
                  </View>
                </View>

                {onSelectExistingPatient || onSelectDuplicate ? (
                  <Button
                    title="View Chart"
                    variant="outline"
                    size="xs"
                    icon="fileHeart"
                    onPress={() => handleSelect(item.patientId, item)}
                    testID={`view-existing-patient-${item.patientId}`}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.sm,
  },
  inlineSpinner: {
    marginLeft: theme.spacing.xs,
  },
  bannerContainer: {
    backgroundColor: theme.colors.warningBg,
    borderColor: theme.colors.warningBorder,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.md,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flex: 1,
    minWidth: 0,
  },
  matchesList: {
    gap: theme.spacing.sm,
  },
  matchCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderWidth: theme.sizes.borderWidth,
    borderRadius: theme.radii.sm,
    padding: theme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  matchInfo: {
    flex: 1,
    minWidth: 200,
    gap: theme.spacing.xs,
  },
  patientNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
  badgeRow: {
    marginTop: theme.spacing.xs,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.xs,
  },
});
