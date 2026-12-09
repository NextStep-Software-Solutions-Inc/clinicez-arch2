import React, { useState, useEffect, useCallback } from 'react';
import { View, Image, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { useUser } from '@clerk/expo';
import * as ImagePicker from 'expo-image-picker';
import ThemedText from './ui/ThemedText';
import { AppIcon } from './ui/Icon';
import { dialog } from '@utils/dialog';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useProfileSync } from '../hooks/useProfileSync';
import { useResolvedAvatarUri } from '../hooks/useResolvedAvatarUri';
import { extractInitials } from '../services/home/homeDashboardService';
import {
  resolveProfileAvatar,
  resolveProfileDisplayName,
  resolveProfileEmail,
  syncPatientProfileToClerk,
} from '../services/profile/clerkProfileSync';
import {
  inferAvatarUploadFile,
  readScopedWebAvatarCache,
  uploadAndPersistPatientAvatar,
  writeScopedWebAvatarCache,
} from '../services/profile/patientAvatarService';
import { ApiError } from '../services/api/apiClient';
import { db } from '@db/index';
import { patients } from '@db/schema/patients';
import { eq } from 'drizzle-orm';

export default function ProfileCardWeb() {
  const { colors, radii, shadows } = useAppTheme();
  const { user } = useUser();
  const { internalPatientId, getToken } = useAuth();
  const [patientRecord, setPatientRecord] = useState<{
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    avatarUrl?: string | null;
  } | null>(null);

  const reloadPatient = useCallback(async () => {
    if (!internalPatientId) {
      setPatientRecord(null);
      return;
    }
    try {
      const p = await db.query.patients.findFirst({
        where: eq(patients.id, internalPatientId),
      });
      if (p) {
        setPatientRecord({
          firstName: p.firstName,
          lastName: p.lastName,
          email: p.email,
          avatarUrl: p.avatarUrl,
        });
      }
    } catch {}
  }, [internalPatientId]);

  useProfileSync(reloadPatient);

  useEffect(() => {
    void reloadPatient();
  }, [reloadPatient]);

  useEffect(() => {
    if (patientRecord && user) {
      void syncPatientProfileToClerk(user, patientRecord);
    }
  }, [patientRecord, user]);

  // Locally cached URI scoped per patient — fallback before server image loads
  const [localUri, setLocalUri] = useState<string | null>(null);
  // Temporary optimistic preview while uploading
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    setLocalUri(readScopedWebAvatarCache(internalPatientId));
  }, [internalPatientId]);

  const rawAvatarSource =
    previewUri ??
    resolveProfileAvatar(patientRecord?.avatarUrl, localUri, user?.imageUrl);
  const avatarSource = useResolvedAvatarUri(rawAvatarSource, getToken);

  const email = resolveProfileEmail(
    patientRecord?.email,
    user?.emailAddresses[0]?.emailAddress,
  );
  const displayName = resolveProfileDisplayName(patientRecord, user, email);

  const initials = extractInitials(displayName);

  const [imageError, setImageError] = useState(false);
  const [imageLoading, setImageLoading] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [avatarSource]);

  const handlePickImage = useCallback(async () => {
    if (!user || !internalPatientId) {
      dialog.alert('Sign In Required', 'Please sign in again to update your profile photo.', [{ text: 'OK' }]);
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.75,
    });

    if (result.canceled || !result.assets?.[0]) return;

    const asset = result.assets[0];
    const pickedUri = asset.uri;
    const uploadFile = inferAvatarUploadFile({
      uri: pickedUri,
      fileName: asset.fileName,
      mimeType: asset.mimeType,
    });

    // Immediate optimistic preview
    setPreviewUri(pickedUri);
    setUploading(true);

    try {
      await uploadAndPersistPatientAvatar({
        getToken,
        patientId: internalPatientId,
        uploadFile,
        clerkUser: user,
        onAfterPersist: async (updated) => {
          writeScopedWebAvatarCache(internalPatientId, pickedUri);
          // Set in-memory localUri unconditionally even if localStorage quota is exceeded
          setLocalUri(pickedUri);

          setPatientRecord((prev) => ({
            firstName: prev?.firstName ?? updated.firstName,
            lastName: prev?.lastName ?? updated.lastName,
            email: prev?.email ?? updated.email,
            avatarUrl: updated.avatarUrl,
          }));
          await reloadPatient();
          setPreviewUri(null);
        },
        resolveClerkFile: async () => {
          const assetFile = (asset as { file?: File | Blob }).file;
          if (assetFile) return assetFile;
          const response = await fetch(pickedUri);
          return response.blob();
        },
      });

      dialog.alert('Success', 'Your profile photo has been updated.', [{ text: 'OK' }]);
    } catch (err) {
      console.warn('Avatar upload failed:', err);
      setPreviewUri(null);
      const message =
        err instanceof ApiError
          ? err.firstMessage
          : err instanceof Error && err.message
            ? err.message
            : 'Could not update photo with the server. Please try again.';
      dialog.alert('Upload Failed', message, [{ text: 'OK' }]);
    } finally {
      setUploading(false);
    }
  }, [getToken, internalPatientId, reloadPatient, user]);

  return (
    <View
      style={[
        styles.card,
        shadows.sm,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          borderRadius: radii.lg,
        },
      ]}
    >
      {/* Avatar with camera overlay */}
      <Pressable
        onPress={handlePickImage}
        accessibilityLabel="Change profile photo"
        accessibilityRole="button"
        style={({ pressed, hovered }: any) => [
          styles.avatarWrapper,
          hovered && { opacity: 0.85 },
          pressed && { opacity: 0.7 },
        ]}
      >
        <View style={[styles.avatarContainer, { borderRadius: radii.full }]}>
          {avatarSource ? (
            <Image
              source={require('../assets/fallback_profile.jpg')}
              style={[styles.avatar, { backgroundColor: colors.border, borderRadius: radii.full }]}
              resizeMode="cover"
            />
          ) : (
            <View style={[styles.avatar, { backgroundColor: colors.primary, borderRadius: radii.full }]}>
              <ThemedText variant="h2" style={{ color: colors.onPrimary }}>
                {initials}
              </ThemedText>
            </View>
          )}
          {avatarSource && !imageError && (
            <Image
              source={{ uri: avatarSource }}
              style={[styles.avatar, { position: 'absolute', top: 0, left: 0, borderRadius: radii.full }]}
              onLoadStart={() => setImageLoading(true)}
              onLoadEnd={() => setImageLoading(false)}
              onError={() => setImageError(true)}
            />
          )}
          {imageLoading && (
            <View style={[StyleSheet.absoluteFill, styles.avatarLoader, { backgroundColor: colors.overlay }]}>
              <ActivityIndicator size="small" color={colors.primary} />
            </View>
          )}
        </View>

        {/* Camera overlay badge */}
        <View
          style={[
            styles.cameraBadge,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderRadius: radii.full,
            },
          ]}
        >
          {uploading ? (
            <ActivityIndicator size="small" color={colors.primary} style={styles.badgeSpinner} />
          ) : (
            <AppIcon name="camera" size={12} color="text" />
          )}
        </View>
      </Pressable>

      {/* Info */}
      <View style={styles.info}>
        <ThemedText variant="title" numberOfLines={1}>
          {displayName}
        </ThemedText>
        {email ? (
          <ThemedText
            variant="body"
            color="textSecondary"
            numberOfLines={1}
            style={styles.email}
          >
            {email}
          </ThemedText>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 28,
    gap: 14,
  },
  avatarWrapper: {
    position: 'relative',
    cursor: 'pointer',
  } as any,
  avatarContainer: {
    width: 58,
    height: 58,
    overflow: 'hidden',
    position: 'relative',
  },
  avatarLoader: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatar: {
    width: 58,
    height: 58,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cameraBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 22,
    height: 22,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badgeSpinner: {
    transform: [{ scale: 0.6 }],
  },
  info: {
    flex: 1,
  },
  email: {
    marginTop: 2,
  },
});
