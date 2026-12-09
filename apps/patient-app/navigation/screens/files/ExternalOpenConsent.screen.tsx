import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useAuth as useAppAuth } from 'contexts/AuthContext';
import { useAuth as useClerkAuth } from '@clerk/expo';
import * as Sharing from 'expo-sharing';
import ThemedText from '@ui/ThemedText';
import Button from '@ui/Button';
import { AppIcon } from '@ui/Icon';
import DetailScreenScaffold from '../../../components/layout/DetailScreenScaffold';
import { DetailHeroTitle } from '../../../components/discovery/DetailUiParts';
import { editorialType } from '../../../constants/editorialTypography';
import { usePatientId } from 'hooks/usePatientId';
import { useBreakpoint } from '../../../hooks/useBreakpoint';
import { cleanupPreviewCache, getFileById, preparePreviewFile } from '../../../services/files';
import type { FilesScreenProps } from './navigationTypes';
import { dialog } from '@utils/dialog';
import { useAppTheme } from '../../../contexts/ThemeContext';

export default function ExternalOpenConsentScreen({ route }: FilesScreenProps<'ExternalOpenConsentScreen'>) {
  const { colors, spacing, radii, sizes } = useAppTheme();
  const { isCompact } = useBreakpoint();
  const navigation = useNavigation('ExternalOpenConsentScreen');
  const patientId = usePatientId();
  const { getToken } = useClerkAuth();
  const { runWithAutoLockPaused } = useAppAuth();
  const fileId = route.params?.fileId ?? '';
  const [fileName, setFileName] = useState('File');
  const [isOpening, setIsOpening] = useState(false);

  // Hide parent bottom tab bar while confirming external open so sticky action buttons stay visible
  useEffect(() => {
    const parent = navigation.getParent();
    parent?.setOptions?.({ tabBarStyle: { display: 'none' } });
    return () => {
      parent?.setOptions?.({ tabBarStyle: undefined });
    };
  }, [navigation]);

  useEffect(() => {
    if (!fileId) return;
    getFileById(patientId, fileId).then((file) => {
      if (file?.name) setFileName(file.name);
    });
    return () => {
      cleanupPreviewCache(patientId, fileId).catch(() => {});
    };
  }, [fileId, patientId]);

  const handleAction = async () => {
    setIsOpening(true);
    try {
      if (Platform.OS === 'web') {
        const preview = await preparePreviewFile(patientId, fileId, getToken);
        if (typeof document !== 'undefined') {
          const link = document.createElement('a');
          link.href = preview.uri;
          link.download = preview.name;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } else {
          window.open(preview.uri, '_blank');
        }
        navigation.goBack();
      } else {
        const available = await Sharing.isAvailableAsync();
        if (!available) {
          dialog.alert('No app available', 'This device cannot open this file with another app.');
          return;
        }
        const preview = await preparePreviewFile(patientId, fileId, getToken);
        await runWithAutoLockPaused(() =>
          Sharing.shareAsync(preview.uri, { mimeType: preview.mimeType, dialogTitle: preview.name }),
        );
        navigation.goBack();
      }
    } catch (error) {
      dialog.alert('Could not open file', error instanceof Error ? error.message : 'Unable to open this file.');
    } finally {
      setIsOpening(false);
    }
  };

  const isWeb = Platform.OS === 'web';
  const heading = isWeb ? 'Download file?' : 'Open with another app?';

  const footerNode = (
    <View style={[styles.footerRow, { gap: spacing.sm }]}>
      <Button
        label="Cancel"
        variant="outline"
        shape="pill"
        onPress={() => navigation.goBack()}
        style={isCompact ? styles.flex : styles.footerSecondaryBtn}
      />
      <Button
        label={isWeb ? 'Download' : 'Choose app'}
        variant="primary"
        shape="pill"
        loading={isOpening}
        onPress={handleAction}
        style={isCompact ? styles.flex : styles.footerPrimaryBtn}
      />
    </View>
  );

  return (
    <DetailScreenScaffold
      headerTitle={heading}
      alwaysShowHeaderTitle
      showOfflineBanner={false}
      maxWidth={560}
      footer={footerNode}
    >
      <View
        style={[
          styles.contentWrap,
          {
            gap: spacing.xl,
            paddingTop: spacing.xl,
          },
        ]}
      >
        <View
          style={[
            styles.iconWrap,
            {
              width: sizes.avatarLg,
              height: sizes.avatarLg,
              borderRadius: radii.full,
              backgroundColor: colors.warningBg,
            },
          ]}
        >
          <AppIcon name={isWeb ? 'download' : 'share'} size={sizes.iconXl} color="warningText" />
        </View>

        <DetailHeroTitle style={[styles.textCenter, editorialType.hero]}>{heading}</DetailHeroTitle>

        <ThemedText variant="body" color="textSecondary" style={[styles.textCenter, editorialType.body]}>
          <ThemedText variant="bodyMedium" color="text">
            {fileName}
          </ThemedText>{' '}
          {isWeb
            ? 'will be downloaded directly to your device.'
            : 'will be shared with the app you choose. Only continue if you trust the app.'}
        </ThemedText>

        <View
          style={[
            styles.noteBanner,
            {
              backgroundColor: colors.warningBg,
              borderRadius: radii.lg,
              padding: spacing.md,
              gap: spacing.sm,
            },
          ]}
        >
          <AppIcon name="warning" size={sizes.iconSm} color="warningText" />
          <ThemedText variant="small" color="warningText" style={[styles.noteText, editorialType.subtitle]}>
            Shared files may be stored outside Clinic EZ. Share only with trusted apps.
          </ThemedText>
        </View>
      </View>
    </DetailScreenScaffold>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  contentWrap: {
    alignItems: 'center',
    width: '100%',
  },
  iconWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCenter: {
    textAlign: 'center',
  },
  noteBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
  },
  noteText: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    width: '100%',
  },
  footerPrimaryBtn: {
    minWidth: 160,
  },
  footerSecondaryBtn: {
    minWidth: 120,
  },
});
