import React, { useState } from 'react';
import { View, StyleSheet, Platform, Pressable, useWindowDimensions } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Input from '../ui/Input';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { Skeleton, SkeletonList } from '../ui/Skeleton';
import { CollapsibleSection } from '../chart/chartMotion';
import { theme } from '../../constants/theme';
import { PIN_LENGTH, isWeakPin } from '../../services/pinCrypto';
import {
  MIN_PASSWORD_LENGTH,
  validatePasswordPolicy,
} from '../../services/passwordPolicy';
import { notify } from '../../utils/feedback';

export interface ProfileSecurityTabProps {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
  savingPassword: boolean;
  passwordError?: string | null;
  offline: boolean;
  serverLabel?: string | null;
  serverUrl?: string | null;
  facilityName?: string | null;
  planTier?: string | null;
  showSkeletons?: boolean;
  clinicLoading?: boolean;
  hasQuickUnlockPin?: boolean;
  allowStaffPinUnlock?: boolean;
  canQuickLock?: boolean;
  idleLockMinutes?: number | null;
  onLockWorkstation?: () => void;
  onSetQuickUnlockPin?: (currentPassword: string, pin: string) => Promise<string | null>;
  onRemoveQuickUnlockPin?: (currentPassword: string) => Promise<string | null>;
  onChangeCurrentPassword: (value: string) => void;
  onChangeNewPassword: (value: string) => void;
  onChangeConfirmPassword: (value: string) => void;
  onUpdatePassword: () => void | Promise<void>;
  onChangeServer?: () => void;
}

export default function ProfileSecurityTab({
  currentPassword,
  newPassword,
  confirmPassword,
  savingPassword,
  passwordError,
  offline,
  serverLabel,
  serverUrl,
  facilityName,
  planTier,
  showSkeletons = false,
  clinicLoading = false,
  hasQuickUnlockPin = false,
  allowStaffPinUnlock = true,
  canQuickLock = false,
  idleLockMinutes,
  onLockWorkstation,
  onSetQuickUnlockPin,
  onRemoveQuickUnlockPin,
  onChangeCurrentPassword,
  onChangeNewPassword,
  onChangeConfirmPassword,
  onUpdatePassword,
  onChangeServer,
}: ProfileSecurityTabProps) {
  const { width } = useWindowDimensions();
  const isNative = Platform.OS !== 'web';
  const isDesktopSplit = width >= theme.breakpoints.desktop;
  const isCompact = width < 640;

  const cleanServerLabel = (serverLabel ?? '').trim();
  const cleanServerUrl = (serverUrl ?? '').trim();
  const cleanFacility = (facilityName ?? '').trim();

  // Password field visibility toggles
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showPinPassword, setShowPinPassword] = useState(false);

  // Quick-Unlock PIN inline collapsible form state
  const [pinMode, setPinMode] = useState<'idle' | 'set' | 'remove'>('idle');
  const [activePinFormMode, setActivePinFormMode] = useState<'set' | 'remove'>('set');
  const [pinPassword, setPinPassword] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  const showPinForm = pinMode !== 'idle';

  const openPinForm = (mode: 'set' | 'remove') => {
    setPinError(null);
    setShowPinPassword(false);
    setActivePinFormMode(mode);
    setPinMode(mode);
  };

  const resetPinForm = () => {
    setPinMode('idle');
    setPinPassword('');
    setNewPin('');
    setConfirmPin('');
    setPinError(null);
    setShowPinPassword(false);
  };

  const handleSavePin = async () => {
    if (!onSetQuickUnlockPin) return;
    if (!pinPassword) {
      setPinError('Enter your current password to verify your identity.');
      return;
    }
    if (isWeakPin(newPin)) {
      setPinError(`Choose a ${PIN_LENGTH}-digit PIN that is not a simple sequence or repeated digit.`);
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('The two PINs do not match.');
      return;
    }
    setPinBusy(true);
    setPinError(null);
    const err = await onSetQuickUnlockPin(pinPassword, newPin);
    setPinBusy(false);
    if (err) {
      setPinError(err);
      return;
    }
    notify.success('Workstation Quick-Unlock PIN saved.');
    resetPinForm();
  };

  const handleRemovePin = async () => {
    if (!onRemoveQuickUnlockPin) return;
    if (!pinPassword) {
      setPinError('Enter your current password to remove your PIN.');
      return;
    }
    setPinBusy(true);
    setPinError(null);
    const err = await onRemoveQuickUnlockPin(pinPassword);
    setPinBusy(false);
    if (err) {
      setPinError(err);
      return;
    }
    notify.success('Workstation Quick-Unlock PIN removed.');
    resetPinForm();
  };

  // Live password policy evaluation mirrored from services/passwordPolicy.ts
  const hasTypedNewPassword = newPassword.length > 0;
  const passwordProblems = validatePasswordPolicy(newPassword);
  const meetsMinLength =
    hasTypedNewPassword && !passwordProblems.some((problem) => problem.includes('characters'));
  const meetsLetter =
    hasTypedNewPassword && !passwordProblems.some((problem) => problem.includes('letter'));
  const meetsNumber =
    hasTypedNewPassword && !passwordProblems.some((problem) => problem.includes('number'));
  const hasTypedConfirm = confirmPassword.length > 0;
  const passwordsMatch = hasTypedNewPassword && newPassword === confirmPassword;

  const passwordChecklist = [
    {
      key: 'length',
      label: `At least ${MIN_PASSWORD_LENGTH} characters`,
      met: meetsMinLength,
    },
    {
      key: 'letter',
      label: 'Includes a letter (A–Z)',
      met: meetsLetter,
    },
    {
      key: 'number',
      label: 'Includes a number (0–9)',
      met: meetsNumber,
    },
  ];

  const validIdleMinutes =
    typeof idleLockMinutes === 'number' && Number.isFinite(idleLockMinutes) && idleLockMinutes > 0
      ? Math.round(idleLockMinutes)
      : null;
  const showWorkstationLockBar = Boolean(
    (canQuickLock && onLockWorkstation) || validIdleMinutes !== null,
  );

  const renderPasswordToggle = (
    visible: boolean,
    onToggle: () => void,
    fieldLabel: string,
    testID: string,
  ) => (
    <Pressable
      onPress={onToggle}
      accessibilityRole="button"
      accessibilityLabel={visible ? `Hide ${fieldLabel}` : `Show ${fieldLabel}`}
      hitSlop={theme.spacing.sm}
      style={styles.visibilityToggleBtn}
      testID={testID}
    >
      <Icon
        name={visible ? 'eyeOff' : 'eye'}
        size={theme.sizes.iconSm}
        color={theme.colors.textMuted}
      />
    </Pressable>
  );

  const splitRowStyle = isDesktopSplit ? styles.splitRowDesktop : styles.splitRowStacked;
  const contextColumnStyle = isDesktopSplit
    ? styles.contextColumnDesktop
    : styles.contextColumnFull;
  const formColumnStyle = isDesktopSplit ? styles.formColumnDesktop : styles.formColumnFull;
  const gridRowStyle = isCompact ? styles.gridRowStacked : styles.gridRow;
  const colHalfStyle = isCompact ? styles.colFull : styles.colHalf;

  return (
    <View style={styles.tabContainer}>
      {/* Card 1: Password Change */}
      <Card>
        <CardContent style={styles.cardBody}>
          <View style={splitRowStyle}>
            <View style={contextColumnStyle}>
              <View style={styles.iconTile}>
                <Icon name="key" size={theme.sizes.iconMd} color={theme.colors.primary} />
              </View>
              <ThemedText variant="h3" color={theme.colors.text}>
                Change Password
              </ThemedText>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Update the password you use to sign in. Use at least {MIN_PASSWORD_LENGTH} characters with both letters and numbers.
              </ThemedText>
            </View>

            <View style={formColumnStyle}>
              {showSkeletons ? (
                <SkeletonList rows={3} />
              ) : (
                <>
                  {passwordError ? (
                    <View style={styles.errorBox}>
                      <Icon name="alertCircle" size={theme.sizes.iconSm} color={theme.colors.emergency} />
                      <ThemedText variant="small" color={theme.colors.emergencyText} style={styles.flex1}>
                        {passwordError}
                      </ThemedText>
                    </View>
                  ) : null}

                  <Input
                    label="Current password"
                    value={currentPassword}
                    onChangeText={onChangeCurrentPassword}
                    secureTextEntry={!showCurrentPassword}
                    autoCapitalize="none"
                    placeholder="Enter current password"
                    rightElement={renderPasswordToggle(
                      showCurrentPassword,
                      () => setShowCurrentPassword((v) => !v),
                      'current password',
                      'toggle-current-password-visibility',
                    )}
                  />

                  <View style={gridRowStyle}>
                    <Input
                      containerStyle={colHalfStyle}
                      label="New password"
                      value={newPassword}
                      onChangeText={onChangeNewPassword}
                      secureTextEntry={!showNewPassword}
                      autoCapitalize="none"
                      placeholder={`Minimum ${MIN_PASSWORD_LENGTH} characters`}
                      rightElement={renderPasswordToggle(
                        showNewPassword,
                        () => setShowNewPassword((v) => !v),
                        'new password',
                        'toggle-new-password-visibility',
                      )}
                    />
                    <Input
                      containerStyle={colHalfStyle}
                      label="Confirm new password"
                      value={confirmPassword}
                      onChangeText={onChangeConfirmPassword}
                      secureTextEntry={!showConfirmPassword}
                      autoCapitalize="none"
                      placeholder="Re-type new password"
                      rightElement={renderPasswordToggle(
                        showConfirmPassword,
                        () => setShowConfirmPassword((v) => !v),
                        'confirm new password',
                        'toggle-confirm-password-visibility',
                      )}
                    />
                  </View>

                  {/* Compact live password-policy checklist & match indicator */}
                  <View style={styles.policyChecklistBox} testID="password-policy-checklist">
                    <View style={styles.policyChecklistRow}>
                      {passwordChecklist.map((item) => {
                        const iconName = item.met
                          ? 'checkCircle'
                          : hasTypedNewPassword
                            ? 'alertCircle'
                            : 'dot';
                        const iconColor = item.met
                          ? theme.colors.success
                          : hasTypedNewPassword
                            ? theme.colors.warning
                            : theme.colors.textLight;
                        const textColor = item.met
                          ? theme.colors.successText
                          : hasTypedNewPassword
                            ? theme.colors.text
                            : theme.colors.textMuted;

                        return (
                          <View key={item.key} style={styles.policyItem}>
                            <Icon name={iconName} size={theme.sizes.iconSm - 2} color={iconColor} />
                            <ThemedText variant="caption" color={textColor}>
                              {item.label}
                            </ThemedText>
                          </View>
                        );
                      })}

                      {hasTypedConfirm ? (
                        <View style={styles.policyItem} testID="password-match-indicator">
                          <Icon
                            name={passwordsMatch ? 'checkCircle' : 'alertCircle'}
                            size={theme.sizes.iconSm - 2}
                            color={
                              passwordsMatch ? theme.colors.success : theme.colors.emergency
                            }
                          />
                          <ThemedText
                            variant="caption"
                            color={
                              passwordsMatch
                                ? theme.colors.successText
                                : theme.colors.emergencyText
                            }
                          >
                            {passwordsMatch ? 'Passwords match' : 'Passwords do not match'}
                          </ThemedText>
                        </View>
                      ) : null}
                    </View>
                  </View>

                  {currentPassword.length > 0 ||
                  newPassword.length > 0 ||
                  confirmPassword.length > 0 ||
                  savingPassword ? (
                    <View style={styles.actionsRow}>
                      <Button
                        title="Update Password"
                        variant="primary"
                        size="sm"
                        icon="key"
                        onPress={onUpdatePassword}
                        loading={savingPassword}
                        disabled={offline}
                      />
                    </View>
                  ) : null}
                </>
              )}
            </View>
          </View>
        </CardContent>
      </Card>

      {/* Card 2: Workstation Quick-Unlock PIN */}
      <Card>
        <CardContent style={styles.cardBody}>
          <View style={splitRowStyle}>
            <View style={contextColumnStyle}>
              <View style={styles.iconTile}>
                <Icon name="lock" size={theme.sizes.iconMd} color={theme.colors.primary} />
              </View>
              <View style={styles.titleBadgeRow}>
                <ThemedText variant="h3" color={theme.colors.text}>
                  Quick-Unlock PIN
                </ThemedText>
                <Badge
                  label={
                    !allowStaffPinUnlock
                      ? 'Disabled by admin'
                      : hasQuickUnlockPin
                        ? 'Active'
                        : 'Not set'
                  }
                  variant={
                    !allowStaffPinUnlock
                      ? 'neutral'
                      : hasQuickUnlockPin
                        ? 'success'
                        : 'neutral'
                  }
                  size="sm"
                />
              </View>
              <ThemedText variant="caption" color={theme.colors.textSecondary}>
                Resume a locked clinic workstation quickly with a 6-digit PIN instead of re-typing your full password. Five wrong attempts automatically sign out the session.
              </ThemedText>
            </View>

            <View style={formColumnStyle}>
              {showSkeletons ? (
                <SkeletonList rows={2} />
              ) : !allowStaffPinUnlock ? (
                <ThemedText variant="small" color={theme.colors.textSecondary}>
                  Quick-Unlock PINs are currently disabled in your clinic security settings. Unlocking a locked workstation requires your account password.
                </ThemedText>
              ) : (
                <>
                  {!showPinForm ? (
                    <View style={styles.pinActionsRow}>
                      <Button
                        title={hasQuickUnlockPin ? 'Change 6-digit PIN' : 'Set 6-digit PIN'}
                        variant="primary"
                        size="sm"
                        icon="lock"
                        disabled={offline || !onSetQuickUnlockPin}
                        onPress={() => openPinForm('set')}
                        testID="quick-pin-open-setup"
                      />
                      {hasQuickUnlockPin ? (
                        <Button
                          title="Remove PIN"
                          variant="secondary"
                          size="sm"
                          disabled={offline || !onRemoveQuickUnlockPin}
                          onPress={() => openPinForm('remove')}
                          testID="quick-pin-open-remove"
                        />
                      ) : null}
                    </View>
                  ) : null}

                  <CollapsibleSection
                    expanded={showPinForm}
                    innerStyle={styles.pinFormInner}
                    testID="quick-pin-collapsible"
                  >
                    {activePinFormMode === 'set' ? (
                      <View style={styles.pinFormStack}>
                        {pinError ? (
                          <View style={styles.errorBox}>
                            <Icon
                              name="alertCircle"
                              size={theme.sizes.iconSm}
                              color={theme.colors.emergency}
                            />
                            <ThemedText
                              variant="small"
                              color={theme.colors.emergencyText}
                              style={styles.flex1}
                            >
                              {pinError}
                            </ThemedText>
                          </View>
                        ) : null}
                        <Input
                          label="Current password"
                          value={pinPassword}
                          onChangeText={(val) => {
                            setPinPassword(val);
                            if (pinError) setPinError(null);
                          }}
                          secureTextEntry={!showPinPassword}
                          autoCapitalize="none"
                          placeholder="Confirm your current password"
                          rightElement={renderPasswordToggle(
                            showPinPassword,
                            () => setShowPinPassword((v) => !v),
                            'current password',
                            'toggle-pin-password-visibility',
                          )}
                          testID="quick-pin-current-password"
                        />
                        <View style={gridRowStyle}>
                          <Input
                            containerStyle={colHalfStyle}
                            label={`New ${PIN_LENGTH}-digit PIN`}
                            value={newPin}
                            onChangeText={(val) => {
                              setNewPin(val.replace(/\D/g, '').slice(0, PIN_LENGTH));
                              if (pinError) setPinError(null);
                            }}
                            keyboardType="number-pad"
                            secureTextEntry
                            maxLength={PIN_LENGTH}
                            placeholder="6 digits"
                            helperText="Avoid repeating or sequential digits."
                            testID="quick-pin-new"
                          />
                          <Input
                            containerStyle={colHalfStyle}
                            label="Confirm PIN"
                            value={confirmPin}
                            onChangeText={(val) => {
                              setConfirmPin(val.replace(/\D/g, '').slice(0, PIN_LENGTH));
                              if (pinError) setPinError(null);
                            }}
                            keyboardType="number-pad"
                            secureTextEntry
                            maxLength={PIN_LENGTH}
                            placeholder="Re-type 6-digit PIN"
                            testID="quick-pin-confirm"
                          />
                        </View>
                        <View style={styles.pinActionsRow}>
                          <Button
                            title="Cancel"
                            variant="secondary"
                            size="sm"
                            onPress={resetPinForm}
                            disabled={pinBusy}
                          />
                          <Button
                            title={hasQuickUnlockPin ? 'Update PIN' : 'Save PIN'}
                            variant="primary"
                            size="sm"
                            icon="lock"
                            loading={pinBusy}
                            disabled={offline || !onSetQuickUnlockPin}
                            onPress={() => void handleSavePin()}
                            testID="quick-pin-save"
                          />
                        </View>
                      </View>
                    ) : (
                      <View style={styles.pinFormStack}>
                        {pinError ? (
                          <View style={styles.errorBox}>
                            <Icon
                              name="alertCircle"
                              size={theme.sizes.iconSm}
                              color={theme.colors.emergency}
                            />
                            <ThemedText
                              variant="small"
                              color={theme.colors.emergencyText}
                              style={styles.flex1}
                            >
                              {pinError}
                            </ThemedText>
                          </View>
                        ) : null}
                        <Input
                          label="Current password"
                          value={pinPassword}
                          onChangeText={(val) => {
                            setPinPassword(val);
                            if (pinError) setPinError(null);
                          }}
                          secureTextEntry={!showPinPassword}
                          autoCapitalize="none"
                          placeholder="Confirm password to remove PIN"
                          rightElement={renderPasswordToggle(
                            showPinPassword,
                            () => setShowPinPassword((v) => !v),
                            'current password',
                            'toggle-pin-remove-password-visibility',
                          )}
                          testID="quick-pin-remove-password"
                        />
                        <View style={styles.pinActionsRow}>
                          <Button
                            title="Cancel"
                            variant="secondary"
                            size="sm"
                            onPress={resetPinForm}
                            disabled={pinBusy}
                          />
                          <Button
                            title="Remove PIN"
                            variant="danger"
                            size="sm"
                            loading={pinBusy}
                            disabled={offline || !onRemoveQuickUnlockPin}
                            onPress={() => void handleRemovePin()}
                            testID="quick-pin-confirm-remove"
                          />
                        </View>
                      </View>
                    )}
                  </CollapsibleSection>
                </>
              )}

              {!showSkeletons && showWorkstationLockBar ? (
                <View
                  style={[
                    styles.workstationLockRow,
                    isCompact && styles.workstationLockRowStacked,
                  ]}
                  testID="workstation-idle-lock-summary"
                >
                  <View style={styles.workstationLockMeta}>
                    <Icon
                      name="timer"
                      size={theme.sizes.iconSm}
                      color={theme.colors.textMuted}
                    />
                    <ThemedText
                      variant="caption"
                      color={theme.colors.textSecondary}
                      style={styles.flex1}
                    >
                      {validIdleMinutes !== null
                        ? `Auto-locks after ${validIdleMinutes} ${validIdleMinutes === 1 ? 'minute' : 'minutes'} of inactivity`
                        : 'Lock this workstation immediately when stepping away.'}
                    </ThemedText>
                  </View>

                  {canQuickLock && onLockWorkstation ? (
                    <Button
                      title="Lock Screen Now"
                      variant="secondary"
                      size="sm"
                      icon="lock"
                      disabled={offline}
                      onPress={onLockWorkstation}
                      testID="profile-security-lock-now"
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
        </CardContent>
      </Card>

      {/* Card 3: Server Connection Summary */}
      <Card>
        <CardHeader
          icon="wifi"
          title="Server Connection"
          subtitle="See which clinic server your account is connected to"
          rightAction={
            showSkeletons || clinicLoading ? (
              <Skeleton width={84} height={22} radius={theme.radii.full} />
            ) : (
              <Badge
                label={offline ? 'Offline' : 'Connected'}
                variant={offline ? 'warning' : 'success'}
                size="sm"
                icon={offline ? 'alert' : 'check'}
              />
            )
          }
        />
        <CardContent style={styles.connectionBody}>
          <View style={isCompact ? styles.nodeGridStacked : styles.nodeGrid}>
            <View style={isCompact ? styles.nodeTileFull : styles.nodeTile}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Clinic Server
              </ThemedText>
              {showSkeletons ? (
                <Skeleton width={120} height={14} />
              ) : (
                <>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {cleanServerLabel || cleanServerUrl || 'Not configured'}
                  </ThemedText>
                  {cleanServerUrl && cleanServerLabel && cleanServerUrl !== cleanServerLabel ? (
                    <ThemedText variant="caption" color={theme.colors.textSecondary} numberOfLines={1}>
                      {cleanServerUrl}
                    </ThemedText>
                  ) : null}
                </>
              )}
            </View>

            <View style={isCompact ? styles.nodeTileFull : styles.nodeTile}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Clinic
              </ThemedText>
              {showSkeletons || clinicLoading ? (
                <Skeleton width={120} height={14} />
              ) : (
                <>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {cleanFacility || 'Not configured'}
                  </ThemedText>
                  {planTier ? (
                    <ThemedText variant="caption" color={theme.colors.textSecondary}>
                      {`${planTier.charAt(0).toUpperCase()}${planTier.slice(1).toLowerCase()} Plan`}
                    </ThemedText>
                  ) : null}
                </>
              )}
            </View>

            <View style={isCompact ? styles.nodeTileFull : styles.nodeTile}>
              <ThemedText variant="caption" color={theme.colors.textMuted}>
                Connection Status
              </ThemedText>
              {showSkeletons ? (
                <Skeleton width={120} height={14} />
              ) : (
                <>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    {offline ? 'Working Offline' : 'Connected Online'}
                  </ThemedText>
                  <ThemedText variant="caption" color={theme.colors.textSecondary}>
                    {offline ? 'Changes will save online when reconnected' : 'Saving changes automatically'}
                  </ThemedText>
                </>
              )}
            </View>
          </View>

          {isNative && onChangeServer ? (
            <View style={styles.nativeActionRow}>
              <Button
                title="Change Clinic Server"
                variant="outline"
                size="sm"
                icon="settings"
                onPress={onChangeServer}
              />
            </View>
          ) : null}
        </CardContent>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  tabContainer: {
    width: '100%',
    alignSelf: 'stretch',
    gap: theme.spacing.lg,
  },
  cardBody: {
    gap: theme.spacing.lg,
  },
  splitRowDesktop: {
    flexDirection: 'row',
    gap: theme.spacing.xl,
    alignItems: 'flex-start',
  },
  splitRowStacked: {
    flexDirection: 'column',
    gap: theme.spacing.lg,
    alignItems: 'stretch',
  },
  contextColumnDesktop: {
    width: 260,
    maxWidth: 280,
    flexShrink: 0,
    gap: theme.spacing.sm,
  },
  contextColumnFull: {
    width: '100%',
    gap: theme.spacing.sm,
  },
  iconTile: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.primarySubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formColumnDesktop: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.md,
  },
  formColumnFull: {
    width: '100%',
    minWidth: 0,
    gap: theme.spacing.md,
  },
  gridRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.spacing.md,
  },
  gridRowStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: theme.spacing.md,
  },
  colHalf: {
    flex: 1,
    minWidth: 0,
  },
  colFull: {
    width: '100%',
    minWidth: 0,
  },
  visibilityToggleBtn: {
    padding: theme.spacing.xs,
    borderRadius: theme.radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  policyChecklistBox: {
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
  },
  policyChecklistRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  policyItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingTop: theme.spacing.xs,
  },
  titleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  pinFormInner: {
    paddingTop: theme.spacing.xs,
  },
  pinFormStack: {
    gap: theme.spacing.md,
  },
  pinActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
    gap: theme.spacing.sm,
    paddingTop: theme.spacing.xs,
  },
  workstationLockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
    paddingTop: theme.spacing.md,
    borderTopWidth: theme.sizes.borderWidth,
    borderTopColor: theme.colors.borderLight,
  },
  workstationLockRowStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  workstationLockMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
    flex: 1,
    minWidth: 0,
  },
  connectionBody: {
    gap: theme.spacing.md,
  },
  nodeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  nodeGridStacked: {
    flexDirection: 'column',
    gap: theme.spacing.md,
  },
  nodeTile: {
    flex: 1,
    minWidth: 160,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  nodeTileFull: {
    width: '100%',
    minWidth: 0,
    padding: theme.spacing.md,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.borderLight,
    gap: theme.spacing.xs,
  },
  nativeActionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    paddingTop: theme.spacing.xs,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    backgroundColor: theme.colors.emergencySubtle,
    borderRadius: theme.radii.md,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.emergencyBorder,
  },
  flex1: {
    flex: 1,
  },
});
