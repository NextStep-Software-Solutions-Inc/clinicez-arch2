import React, { useState } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import ThemedText from '../ui/ThemedText';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Modal from '../ui/Modal';
import { Card, CardContent } from '../ui/Card';
import { theme } from '../../constants/theme';

export interface ProfileSessionFooterProps {
  displayName: string;
  roleLabel: string;
  accountEmail?: string | null;
  facilityName?: string | null;
  serverLabel?: string | null;
  offline: boolean;
  showSkeletons?: boolean;
  clinicLoading?: boolean;
  hasUnsavedChanges?: boolean;
  onChangeServer?: () => void;
  onSignOut: () => void | Promise<void>;
}

export default function ProfileSessionFooter({
  serverLabel,
  offline,
  showSkeletons = false,
  hasUnsavedChanges = false,
  onChangeServer,
  onSignOut,
}: ProfileSessionFooterProps) {
  const { width } = useWindowDimensions();
  const [confirmSignOutVisible, setConfirmSignOutVisible] = useState(false);

  const isCompact = width < theme.breakpoints.tablet;
  const isNative = Platform.OS !== 'web';
  const showNativeServerControl = isNative && Boolean(onChangeServer);

  const cleanServer = (serverLabel ?? '').trim();

  const handlePressSignOut = () => {
    if (hasUnsavedChanges) {
      setConfirmSignOutVisible(true);
      return;
    }
    void onSignOut();
  };

  const handleConfirmSignOut = () => {
    setConfirmSignOutVisible(false);
    void onSignOut();
  };

  return (
    <>
      <Card
        variant="subtle"
        style={isCompact ? styles.footerCardCompact : undefined}
        testID="profile-session-footer"
      >
        <CardContent style={styles.footerContent}>
          <View style={isCompact ? styles.footerRowStacked : styles.footerRow}>
            <View style={styles.sessionSummary}>
              <View style={styles.sessionDetails}>
                <View style={styles.titleRow}>
                  <ThemedText variant="smallBold" color={theme.colors.text}>
                    End Session
                  </ThemedText>
                  {!showSkeletons && offline ? (
                    <Badge
                      label="Offline"
                      variant="warning"
                      size="xs"
                      icon="alert"
                    />
                  ) : null}
                </View>

                <ThemedText variant="caption" color={theme.colors.textMuted}>
                  Sign out of this workstation when you finish your shift.
                </ThemedText>

                {showNativeServerControl && cleanServer ? (
                  <ThemedText variant="caption" color={theme.colors.textMuted}>
                    {`Clinic server: ${cleanServer}`}
                  </ThemedText>
                ) : null}
              </View>
            </View>

            <View style={isCompact ? styles.actionWrapCompact : styles.actionWrap}>
              {showNativeServerControl ? (
                <Button
                  title="Change Server"
                  variant="outline"
                  size="sm"
                  icon="settings"
                  onPress={onChangeServer}
                  testID="profile-footer-change-server"
                />
              ) : null}
              <Button
                title="Sign Out"
                variant="danger"
                icon="logout"
                onPress={handlePressSignOut}
                testID="profile-footer-sign-out"
              />
            </View>
          </View>
        </CardContent>
      </Card>

      {confirmSignOutVisible ? (
        <Modal
          visible={confirmSignOutVisible}
          onClose={() => setConfirmSignOutVisible(false)}
          title="Unsaved Profile Changes"
          maxWidth={440}
          testID="profile-signout-unsaved-modal"
          footer={
            <View style={styles.modalFooter}>
              <Button
                title="Stay"
                variant="secondary"
                size="sm"
                onPress={() => setConfirmSignOutVisible(false)}
                testID="profile-signout-stay-button"
              />
              <Button
                title="Sign Out"
                variant="danger"
                size="sm"
                icon="logout"
                onPress={handleConfirmSignOut}
                testID="profile-signout-confirm-button"
              />
            </View>
          }
        >
          <View style={styles.modalBodyRow}>
            <View style={styles.modalWarnIcon}>
              <Icon name="alertCircle" size={theme.sizes.iconMd} color={theme.colors.warning} />
            </View>
            <ThemedText variant="body" color={theme.colors.text} style={styles.flex1}>
              You have unsaved profile changes. Sign out anyway?
            </ThemedText>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  footerCardCompact: {
    marginBottom: theme.spacing['3xl'],
  },
  footerContent: {
    paddingVertical: theme.spacing.xs,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.spacing.md,
  },
  footerRowStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: theme.spacing.md,
  },
  sessionSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    flex: 1,
    minWidth: 0,
  },
  iconTile: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.md,
    backgroundColor: theme.colors.surface,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sessionDetails: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing.xs,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    flexWrap: 'wrap',
  },
  facilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.xs,
  },
  actionWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
    flexShrink: 0,
  },
  actionWrapCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: theme.spacing.sm,
  },
  modalBodyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  modalWarnIcon: {
    width: theme.sizes.controlMd,
    height: theme.sizes.controlMd,
    borderRadius: theme.radii.full,
    backgroundColor: theme.colors.warningBg,
    borderWidth: theme.sizes.borderWidth,
    borderColor: theme.colors.warningBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: theme.spacing.sm,
  },
  flex1: {
    flex: 1,
  },
});
