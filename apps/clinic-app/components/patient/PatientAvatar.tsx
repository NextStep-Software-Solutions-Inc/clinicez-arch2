import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { ThemedText } from '@ui';
import { theme } from '@constants/theme';
import { useAuthenticatedAvatarUri } from '../../utils/avatarUri';

export const usePatientAvatarUri = useAuthenticatedAvatarUri;

export interface PatientAvatarProps {
  avatarUrl?: string | null;
  initials: string;
  size: number;
  containerStyle?: StyleProp<ViewStyle>;
  textVariant?: 'captionBold' | 'smallBold' | 'bodyBold' | 'title';
  textColor?: string;
}

export function PatientAvatar({
  avatarUrl,
  initials,
  size,
  containerStyle,
  textVariant = 'smallBold',
  textColor = theme.colors.primaryDark,
}: PatientAvatarProps) {
  const resolvedUri = usePatientAvatarUri(avatarUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [resolvedUri]);

  const borderRadius = size / 2;

  return (
    <View style={[styles.container, { width: size, height: size, borderRadius }, containerStyle]}>
      {resolvedUri && !failed ? (
        <Image
          source={{ uri: resolvedUri }}
          style={{ width: size, height: size, borderRadius }}
          resizeMode="cover"
          onError={() => setFailed(true)}
        />
      ) : (
        <ThemedText variant={textVariant} color={textColor}>
          {initials}
        </ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
