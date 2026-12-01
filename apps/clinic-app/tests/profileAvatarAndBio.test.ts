// token-guard:ignore-file
import { describe, expect, mock, test } from 'bun:test';
import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

(globalThis as any).__DEV__ = true;

const createMockComponent = (name: string) => {
  const Comp = ({
    children,
    accessibilityLabel,
    accessibilityRole,
    accessibilityState,
    placeholder,
    value,
    onPress,
    title,
    source,
    testID,
    disabled,
    editable,
  }: any) =>
    React.createElement(
      'div',
      {
        'data-component': name,
        ...(testID ? { 'data-testid': testID } : {}),
        ...(accessibilityLabel ? { 'aria-label': accessibilityLabel } : {}),
        ...(accessibilityRole ? { role: accessibilityRole } : {}),
        ...(accessibilityState?.selected !== undefined
          ? { 'aria-selected': String(accessibilityState.selected) }
          : {}),
        ...(disabled !== undefined ? { 'data-disabled': String(Boolean(disabled)) } : {}),
        ...(editable !== undefined ? { 'data-editable': String(Boolean(editable)) } : {}),
        ...(placeholder ? { 'data-placeholder': placeholder } : {}),
        ...(value !== undefined ? { 'data-value': String(value) } : {}),
        ...(title ? { 'data-title': title } : {}),
        ...(source?.uri ? { 'data-src': source.uri } : {}),
        onClick: onPress,
      },
      title,
      children,
    );
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFillObject: {} },
  View: createMockComponent('View'),
  Pressable: createMockComponent('Pressable'),
  ScrollView: createMockComponent('ScrollView'),
  TextInput: createMockComponent('TextInput'),
  Text: createMockComponent('Text'),
  ActivityIndicator: createMockComponent('ActivityIndicator'),
  Modal: createMockComponent('Modal'),
  KeyboardAvoidingView: createMockComponent('KeyboardAvoidingView'),
  FlatList: createMockComponent('FlatList'),
  SectionList: createMockComponent('SectionList'),
  Switch: createMockComponent('Switch'),
  TouchableOpacity: createMockComponent('TouchableOpacity'),
  TouchableHighlight: createMockComponent('TouchableHighlight'),
  Image: createMockComponent('Image'),
  Alert: { alert: () => {} },
  Dimensions: {
    get: () => ({ width: 1280, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) {
        this.val = val;
      }
      interpolate() {
        return this;
      }
    },
    timing: () => ({ start: (cb?: any) => cb && cb() }),
    sequence: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb() }),
    spring: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
  Vibration: { vibrate: () => {}, cancel: () => {} },
}));

mock.module('react-native-svg', () => ({
  Svg: createMockComponent('Svg'),
  Path: createMockComponent('Path'),
  Circle: createMockComponent('Circle'),
  Rect: createMockComponent('Rect'),
  Line: createMockComponent('Line'),
  Polyline: createMockComponent('Polyline'),
  Polygon: createMockComponent('Polygon'),
  Defs: ({ children }: any) => children,
  LinearGradient: ({ children }: any) => children,
  Stop: () => null,
  G: ({ children }: any) => children,
  Text: ({ children }: any) => children,
  default: createMockComponent('Svg'),
}));

mock.module('../constants/fonts', () => ({
  applyFontFamily: (s: any) => s,
  fontAssets: {},
}));

const {
  AVATAR_MAX_RAW_BYTES,
  AVATAR_TARGET_MAX_BYTES,
  AVATAR_OUTPUT_SIZE,
  formatByteSize,
  validateAvatarFile,
} = await import('../utils/imageCompression');
const { initialsOf, PROFILE_TAB_CATALOG } = await import('../components/profile/types');
const { default: AvatarCropModal } = await import('../components/profile/AvatarCropModal');
const { default: ProfileHeroCard } = await import('../components/profile/ProfileHeroCard');
const { default: ProfileContactTab } = await import('../components/profile/ProfileContactTab');
const { default: PhysicianStampSpecimenCard } = await import(
  '../components/profile/PhysicianStampSpecimenCard'
);
const { evaluatePrcExpiry, getPrcFormatHint } = await import(
  '../components/profile/ProfileCredentialsTab'
);
const { SOUND_THEME_PRESETS, clampSoundVolume } = await import('../utils/alertSounds');

describe('My Profile & Preferences Redesign — Avatar Crop/Compression, Public Bio & P0 Guarantees', () => {
  test('validateAvatarFile accepts JPEG/PNG/WebP within 5 MB and rejects SVG, PDF, and oversized files', () => {
    expect(AVATAR_OUTPUT_SIZE).toBe(512);
    expect(AVATAR_TARGET_MAX_BYTES).toBe(150 * 1024);
    expect(validateAvatarFile({ name: 'doctor.jpg', type: 'image/jpeg', size: 1024 * 600 }).valid).toBe(true);
    expect(validateAvatarFile({ name: 'portrait.png', type: 'image/png', size: 1024 * 900 }).valid).toBe(true);
    expect(validateAvatarFile({ name: 'headshot.webp', type: 'image/webp', size: 1024 * 200 }).valid).toBe(true);
    expect(validateAvatarFile({ name: 'xss.svg', type: 'image/svg+xml', size: 2048 }).valid).toBe(false);
    expect(validateAvatarFile({ name: 'doc.pdf', type: 'application/pdf', size: 2048 }).valid).toBe(false);
    expect(
      validateAvatarFile({ name: 'huge.png', type: 'image/png', size: AVATAR_MAX_RAW_BYTES + 1 }).valid,
    ).toBe(false);
    expect(formatByteSize(68 * 1024)).toContain('68');
    expect(formatByteSize(2.5 * 1024 * 1024)).toContain('MB');
  });

  test('initialsOf strips honorifics (Dr., Dra., RN, MD, Prof.) so doctor avatars show actual initials', () => {
    expect(initialsOf('Dr. Carlo Bernardo')).toBe('CB');
    expect(initialsOf('Dra. Maria Elena Santos')).toBe('MS');
    expect(initialsOf('RN Ana Lopez')).toBe('AL');
    expect(initialsOf('Prof. Juan Dela Cruz')).toBe('JC');
    expect(initialsOf('Carlo')).toBe('C');
    expect(initialsOf('')).toBe('?');
    expect(PROFILE_TAB_CATALOG.find((t) => t.key === 'profile')?.keywords).toContain('bio');
    expect(PROFILE_TAB_CATALOG.find((t) => t.key === 'profile')?.keywords).toContain('avatar');
  });

  test('AvatarCropModal renders circular cropper, pinch-to-zoom guidance, zoom controls, live previews, and compression info', () => {
    const markup = renderToStaticMarkup(
      React.createElement(AvatarCropModal, {
        visible: true,
        imageUri: 'data:image/png;base64,iVBORw0KGgo=',
        originalBytes: 2_400_000,
        onClose: () => {},
        onConfirm: () => {},
      }),
    );

    expect(markup).toContain('Crop Profile Photo');
    expect(markup).toContain('pinch');
    expect(markup).toContain('Fill Frame');
    expect(markup).toContain('Fit Whole Photo');
    expect(markup).toContain('Reset');
    expect(markup).toContain('Navigation');
    expect(markup).toContain('Profile Header');
    expect(markup).toContain('512');
    expect(markup).toContain('150 KB');
    expect(markup).toContain('Apply &amp; Save Photo');
  });

  test('ProfileHeroCard deduplicates Admin/Clinic Administrator badges, strips Account: prefix, hides redundant online pill, and exposes photo actions', () => {
    const markup = renderToStaticMarkup(
      React.createElement(ProfileHeroCard, {
        displayName: 'Dr. Carlo Bernardo',
        roleArchetype: 'Admin',
        permissionProfileLabel: 'Clinic Administrator',
        facilityName: 'NextStep OPD',
        planTier: 'Pro',
        accountEmail: 'carlo@nextstep.ph',
        assignedRoomNames: ['Consult Room 1'],
        verificationBadge: { label: 'Verified', variant: 'success' },
        offline: false,
        isPhysician: true,
        onUploadAvatar: () => {},
      }),
    );

    expect(markup).toContain('CB');
    expect(markup).toContain('Clinic Administrator');
    expect(markup).toContain('carlo@nextstep.ph');
    expect(markup).not.toContain('Account:');
    expect(markup).not.toContain('Connected');
    expect(markup).toContain('Consult Room 1');
    expect(markup).toContain('Verified');
    expect(markup).toContain('Add profile photo');
    expect(markup).not.toContain('profile-hero-upload-photo-button');
  });

  test('ProfileContactTab renders self-service Public Bio with live character counter and marks Sign-in email disabled', () => {
    const bio = 'Board-certified internist specializing in preventive adult care.';
    const markup = renderToStaticMarkup(
      React.createElement(ProfileContactTab, {
        title: 'Dr.',
        firstName: 'Carlo',
        middleName: '',
        lastName: 'Bernardo',
        accountEmail: 'carlo@nextstep.ph',
        phone: '0917-800-1122',
        specialty: 'Internal Medicine',
        publicBio: bio,
        onChangePublicBio: () => {},
        isClinician: true,
        isDirectoryOptIn: true,
        isPhysician: true,
        isDirty: false,
        saving: false,
        offline: false,
        onChangeTitle: () => {},
        onChangeFirstName: () => {},
        onChangeMiddleName: () => {},
        onChangeLastName: () => {},
        onChangePhone: () => {},
        onChangeSpecialty: () => {},
        onSave: () => {},
        onReset: () => {},
      }),
    );

    expect(markup).toContain('Public Bio');
    expect(markup).toContain(`${bio.length} / 2,000`);
    expect(markup).toContain('Saving updates your Clinic Directory profile.');
    expect(markup).toContain('data-editable="false"');
  });

  test('PhysicianStampSpecimenCard shows Not Set Up when empty and E-Signature Ready only when signature exists', () => {
    const emptyMarkup = renderToStaticMarkup(
      React.createElement(PhysicianStampSpecimenCard, {
        title: 'Dr.',
        firstName: 'Carlo',
        lastName: 'Bernardo',
        specialty: 'Internal Medicine',
        prc: '0129481',
        ptr: 'PTR-123',
        s2: '',
        signatureSpecimen: null,
        defaultSignatureMode: 'ESignatureSpecimen',
        isDirty: false,
        saving: false,
        offline: false,
        onChangeSignature: () => {},
        onChangeSignatureMode: () => {},
        onSave: () => {},
        onReset: () => {},
      }),
    );
    expect(emptyMarkup).toContain('Not Set Up');
    expect(emptyMarkup).not.toContain('E-Signature Ready');

    const readyMarkup = renderToStaticMarkup(
      React.createElement(PhysicianStampSpecimenCard, {
        title: 'Dr.',
        firstName: 'Carlo',
        lastName: 'Bernardo',
        specialty: 'Internal Medicine',
        prc: '0129481',
        ptr: 'PTR-123',
        s2: '',
        signatureSpecimen: 'data:image/png;base64,iVBORw0KGgo=',
        defaultSignatureMode: 'ESignatureSpecimen',
        isDirty: false,
        saving: false,
        offline: false,
        onChangeSignature: () => {},
        onChangeSignatureMode: () => {},
        onSave: () => {},
        onReset: () => {},
      }),
    );
    expect(readyMarkup).toContain('E-Signature Ready');
  });

  test('PRC helpers, sound volume clamping, plain-English sound presets, and Profile.screen autosave anti-loop invariants hold', () => {
    expect(getPrcFormatHint('0129481')).toBeNull();
    expect(getPrcFormatHint('12')).not.toBeNull();
    expect(evaluatePrcExpiry('2020-01-01', new Date('2026-12-01'))?.isExpired).toBe(true);
    expect(evaluatePrcExpiry('2028-06-30', new Date('2026-12-01'))?.formattedDate).toBe('Jun 30, 2028');

    expect(clampSoundVolume(-0.5)).toBe(0);
    expect(clampSoundVolume(1.5)).toBe(1);
    for (const preset of SOUND_THEME_PRESETS) {
      expect(preset.description).not.toMatch(/[A-G][4-6]\s*→/);
    }

    const screenSrc = fs.readFileSync(
      path.resolve(__dirname, '../navigation/screens/Profile.screen.tsx'),
      'utf8',
    );
    // Autosave effect must NOT depend on syncState (prevents infinite error retry storm)
    expect(screenSrc).toContain('lastFailedPrefsJsonRef');
    expect(screenSrc).toContain('[currentPreferencesPayload, offline, syncPreferencesToServer]');
    expect(screenSrc).not.toContain('[currentPreferencesPayload, offline, syncPreferencesToServer, syncState]');
    // Public Bio and AvatarCropModal wired
    expect(screenSrc).toContain('publicBio');
    expect(screenSrc).toContain('<AvatarCropModal');
  });
});
