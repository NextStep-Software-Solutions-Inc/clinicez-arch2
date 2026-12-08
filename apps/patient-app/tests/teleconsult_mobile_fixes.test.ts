import { beforeAll, describe, expect, it, mock } from 'bun:test';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';

const flattenRnStyle = (style: any) => {
  if (!style) return undefined;
  const arr = Array.isArray(style) ? style.flat(Infinity).filter(Boolean) : [style];
  return arr.length ? Object.assign({}, ...arr) : undefined;
};

mock.module('react-native', () => ({
  Platform: { OS: 'ios', select: (o: any) => o?.ios ?? o?.default },
  StyleSheet: { create: (s: any) => s, flatten: flattenRnStyle, hairlineWidth: 1 },
  useColorScheme: () => 'light',
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  Animated: {
    Value: class {
      constructor(public _v = 0) {}
      setValue(v: number) { this._v = v; }
      stopAnimation() {}
      interpolate() { return this._v; }
    },
    View: (props: any) => React.createElement('div', { ...props, style: flattenRnStyle(props.style) }),
    loop: () => ({ start: () => {}, stop: () => {} }),
    sequence: () => ({ start: () => {}, stop: () => {} }),
    timing: () => ({ start: () => {}, stop: () => {} }),
  },
  KeyboardAvoidingView: (props: any) =>
    React.createElement('div', { 'data-testid': props.testID, style: flattenRnStyle(props.style) }, props.children),
  View: (props: any) =>
    React.createElement('div', { 'data-testid': props.testID, 'aria-label': props.accessibilityLabel, style: flattenRnStyle(props.style) }, props.children),
  ScrollView: (props: any) =>
    React.createElement('div', { 'data-testid': props.testID, style: flattenRnStyle(props.style) }, props.children),
  TextInput: (props: any) =>
    React.createElement('input', { value: props.value, placeholder: props.placeholder, 'aria-label': props.accessibilityLabel, style: flattenRnStyle(props.style) }),
  ActivityIndicator: 'div',
  Pressable: (props: any) => {
    const rawStyle = typeof props.style === 'function' ? props.style({ pressed: false, hovered: false }) : props.style;
    return React.createElement(
      'button',
      { type: 'button', 'data-testid': props.testID, 'aria-label': props.accessibilityLabel, style: flattenRnStyle(rawStyle) },
      props.children,
    );
  },
}));

mock.module('lucide-react-native', () => {
  const mkIcon = (name: string) => (props: any) =>
    React.createElement(name, props);
  return {
    Check: mkIcon('Check'),
    CheckCheck: mkIcon('CheckCheck'),
    Eye: mkIcon('Eye'),
    EyeOff: mkIcon('EyeOff'),
    Lock: mkIcon('Lock'),
    Mic: mkIcon('Mic'),
    MicOff: mkIcon('MicOff'),
    MonitorUp: mkIcon('MonitorUp'),
    Send: mkIcon('Send'),
    ShieldCheck: mkIcon('ShieldCheck'),
    Video: mkIcon('Video'),
    VideoOff: mkIcon('VideoOff'),
    X: mkIcon('X'),
  };
});

mock.module('react-native-svg', () => ({
  Svg: 'Svg',
  Rect: 'Rect',
  Path: 'Path',
}));

mock.module('../components/ui/ThemedText', () => ({
  default: (props: any) => React.createElement('span', props, props.children),
}));

mock.module('../components/ui/Badge', () => ({
  default: (props: any) => React.createElement('span', props, props.label),
}));

mock.module('../contexts/ThemeContext', () => {
  const { colorSchemes, radiusScale, spaceScale, fontSizeScale, sizes } = require('@clinicez/design-tokens');
  const mockTheme = {
    scheme: 'light',
    dark: false,
    colors: colorSchemes.light,
    radii: radiusScale,
    spacing: spaceScale,
    fontSizes: fontSizeScale,
    sizes,
    shadows: { none: {}, sm: {}, md: {}, lg: {} },
  };
  return {
    useAppTheme: () => mockTheme,
    AppThemeProvider: ({ children }: any) => children,
  };
});

let PatientInCallChatDrawer: any;
let PatientParticipantsSidebar: any;

beforeAll(async () => {
  const drawersMod = await import('../navigation/screens/teleconsult/TeleconsultInCallDrawers');
  PatientInCallChatDrawer = drawersMod.PatientInCallChatDrawer;
  PatientParticipantsSidebar = drawersMod.PatientParticipantsSidebar;
});

const APP_ROOT = path.resolve(import.meta.dir, '..');
const CLINIC_APP_ROOT = path.resolve(APP_ROOT, '../clinic-app');

function readPatientFile(relPath: string): string {
  return fs.readFileSync(path.join(APP_ROOT, relPath), 'utf8');
}

function readClinicFile(relPath: string): string {
  return fs.readFileSync(path.join(CLINIC_APP_ROOT, relPath), 'utf8');
}

describe('Patient Teleconsult Native Media, Safe Areas & Drawer Polish', () => {
  it('configures Android RECORD_AUDIO / MODIFY_AUDIO_SETTINGS and iOS NSMicrophoneUsageDescription + LiveKit/WebRTC plugins', () => {
    const patientConfig = readPatientFile('app.config.ts');
    expect(patientConfig).toContain('NSMicrophoneUsageDescription');
    expect(patientConfig).toContain('NSCameraUsageDescription');
    expect(patientConfig).toContain("'android.permission.CAMERA'");
    expect(patientConfig).toContain("'android.permission.RECORD_AUDIO'");
    expect(patientConfig).toContain("'android.permission.MODIFY_AUDIO_SETTINGS'");
    expect(patientConfig).toContain('recordAudioAndroid: true');
    expect(patientConfig).toContain("'@livekit/react-native-expo-plugin'");
    expect(patientConfig).toContain("'@config-plugins/react-native-webrtc'");

    const clinicConfig = readClinicFile('app.config.ts');
    expect(clinicConfig).toContain('NSMicrophoneUsageDescription');
    expect(clinicConfig).toContain("'android.permission.RECORD_AUDIO'");
    expect(clinicConfig).toContain("'android.permission.MODIFY_AUDIO_SETTINGS'");
    expect(clinicConfig).toContain('recordAudioAndroid: true');
  });

  it('registers native WebRTC globals at patient-app entry and exposes nativeLiveKit helpers', () => {
    const entrySrc = readPatientFile('index.ts');
    expect(entrySrc).toContain('registerNativeWebRtcGlobals');

    const nativeHelper = readPatientFile('utils/teleconsult/nativeLiveKit.native.tsx');
    expect(nativeHelper).toContain('registerGlobals');
    expect(nativeHelper).toContain('AudioSession');
    expect(nativeHelper).toContain('VideoView');
    expect(nativeHelper).toContain('StyleSheet.absoluteFill');
    expect(nativeHelper).toContain('RTCView');
    expect(nativeHelper).toContain('LKRNWebRTCModule');
    expect(nativeHelper).toContain('checkNativeTeleconsultPermissions');
    expect(nativeHelper).toContain('startNativeMicMeter');
    expect(nativeHelper).toContain('createVolumeProcessor');
    expect(nativeHelper).toContain('createMultibandVolumeProcessor');
    expect(nativeHelper).toContain('_setVolume?.(0)');
    expect(nativeHelper).toContain('enabled = false');
    expect(nativeHelper).toContain('PermissionsAndroid.requestMultiple');
    expect(nativeHelper).toContain('Camera.requestCameraPermissionsAsync');
    expect(nativeHelper).toContain('Camera.requestMicrophonePermissionsAsync');
    expect(nativeHelper).toContain('NativeWaitingRoomCameraView');
    expect(nativeHelper).toContain('stopNativeWaitingRoomCameraPreview');
    expect(nativeHelper).toContain('mirror={mirror}');
    expect(nativeHelper).toContain('objectFit={fitMode}');

    expect(fs.existsSync(path.join(APP_ROOT, 'utils/teleconsult/nativeLiveKit.ts'))).toBe(false);
    const webHelper = readPatientFile('utils/teleconsult/nativeLiveKit.tsx');
    expect(webHelper).not.toContain('@livekit/react-native');
    expect(webHelper).toContain('checkNativeTeleconsultPermissions');
    expect(webHelper).toContain('startNativeMicMeter');
  });

  it('wires native permissions, LiveKit mediaAdapter, safeAreaInsets, and compact drawer status hiding in TeleconsultCallScreen', () => {
    const callSrc = readPatientFile('navigation/screens/teleconsult/TeleconsultCall.screen.tsx');
    expect(callSrc).toContain('useSafeAreaInsets');
    expect(callSrc).toContain('registerNativeWebRtcGlobals');
    expect(callSrc).toContain('requestNativeTeleconsultPermissions');
    expect(callSrc).toContain('startNativeAudioSession');
    expect(callSrc).toContain('stopNativeAudioSession');
    expect(callSrc).toContain('NativeVideoTrackView');
    expect(callSrc).toContain('RectangleVertical');
    expect(callSrc).toContain('RectangleHorizontal');
    expect(callSrc).not.toContain('RotateCw');
    expect(callSrc).toContain('renderOrientationIcon');
    expect(callSrc).toContain('const isCompactDrawerOpen = isCompactStage && (isChatOpen || isParticipantsOpen);');
    expect(callSrc).toContain('{!isCompactDrawerOpen ? (');
    expect(callSrc).toContain('safeAreaInsets={insets}');
    expect(callSrc).toContain('topInset={isCompactStage ? insets.top : 0}');
    expect(callSrc).toContain('bottomInset={isCompactStage ? insets.bottom : 0}');
    expect(callSrc).toContain('top: insets.top + spacing.md');
  });

  it('requests native permissions, wires native mic metering, and renders NativeWaitingRoomCameraView in TeleconsultWaitingRoomScreen', () => {
    const waitingSrc = readPatientFile('navigation/screens/teleconsult/TeleconsultWaitingRoom.screen.tsx');
    expect(waitingSrc).toContain('requestNativeTeleconsultPermissions');
    expect(waitingSrc).toContain('startNativeMicMeter');
    expect(waitingSrc).toContain('stopNativeMicMeterRef.current?.()');
    expect(waitingSrc).toContain('stopNativeWaitingRoomCameraPreview()');
    expect(waitingSrc).toContain('NativeWaitingRoomCameraView');
    expect(waitingSrc).toContain('fitMode={fitMode}');
    expect(waitingSrc).toContain('RectangleVertical');
    expect(waitingSrc).toContain('RectangleHorizontal');
    expect(waitingSrc).not.toContain('RotateCw');
    expect(waitingSrc).toContain('btn-waiting-room-request-permissions');
  });

  it('soft-gates Enter Room in TeleconsultWaitingRoomScreen when camera or microphone permissions are missing', () => {
    const waitingSrc = readPatientFile('navigation/screens/teleconsult/TeleconsultWaitingRoom.screen.tsx');
    expect(waitingSrc).toContain('Camera & Microphone Needed');
    expect(waitingSrc).toContain('Microphone Access Needed');
    expect(waitingSrc).toContain('Camera Access Needed');
    expect(waitingSrc).toContain('Enable Permissions');
    expect(waitingSrc).toContain('Open Settings');
    expect(waitingSrc).toContain('Join Listen & Chat Only');
    expect(waitingSrc).toContain('Join Audio Only');
    expect(waitingSrc).toContain('proceedToCall()');
    expect(waitingSrc).not.toContain('if (isBlocked) return;');
  });

  it('PatientInCallChatDrawer and PatientParticipantsSidebar support topInset/bottomInset and render cleanly with theme tokens', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');

    const chatHtml = renderToStaticMarkup(
      React.createElement(PatientInCallChatDrawer, {
        clinicianName: 'Dr. Justine Mae Tabasan',
        messages: [
          {
            id: 'm1',
            seq: 1,
            conversationId: 'c1',
            senderType: 'Patient',
            senderId: 'patient:c1',
            senderDisplayName: 'Clinic Z',
            contentText: 'Hello doctor',
            visibility: 'Public',
            state: 'Received',
            clientSentAtUtc: new Date().toISOString(),
          },
        ],
        currentUserId: 'patient:c1',
        privacyBlurEnabled: false,
        onTogglePrivacyBlur: () => {},
        onSendMessage: async () => {},
        onClose: () => {},
        topInset: 48,
        bottomInset: 34,
      })
    );

    expect(chatHtml).toContain('Messages');
    expect(chatHtml).toContain('In-Call');
    expect(chatHtml).toContain('Hello doctor');
    expect(chatHtml).toContain('padding-top:60px');
    expect(chatHtml).toContain('padding-bottom:34px');
    expect(chatHtml).toContain('btn-toggle-privacy-blur');
    expect(chatHtml).toContain('btn-close-chat-drawer');
    expect(chatHtml).toContain('btn-send-chat-message');

    const rosterHtml = renderToStaticMarkup(
      React.createElement(PatientParticipantsSidebar, {
        selfName: 'Clinic Z',
        clinicianName: 'Dr. Justine Mae Tabasan',
        participants: [
          {
            identity: 'patient:c1',
            name: 'Clinic Z',
            role: 'Patient',
            isLocal: true,
            isMicActive: true,
            isCameraActive: true,
            status: 'In call',
          },
          {
            identity: 'staff:doc1',
            name: 'Dr. Justine Mae Tabasan',
            role: 'Clinician',
            isLocal: false,
            isMicActive: true,
            isCameraActive: false,
            status: 'In call',
          },
        ],
        hasRemoteParticipant: true,
        isMicEnabled: true,
        isCameraEnabled: true,
        isScreenSharing: false,
        onClose: () => {},
        topInset: 48,
        bottomInset: 34,
      })
    );

    expect(rosterHtml).toContain('Participants');
    expect(rosterHtml).toContain('Clinic Z (You)');
    expect(rosterHtml).toContain('Dr. Justine Mae Tabasan');
    expect(rosterHtml).toContain('2 people');
    expect(rosterHtml).toContain('padding-top:60px');
    expect(rosterHtml).toContain('btn-close-participants');
  });

  it('resolves ./utils/teleconsult/nativeLiveKit via Metro to nativeLiveKit.native.tsx on Android/iOS and nativeLiveKit.tsx on Web', () => {
    const { resolve } = require('metro-resolver');
    const metroConfig = require(path.join(APP_ROOT, 'metro.config.js'));
    const originModulePath = path.join(APP_ROOT, 'index.ts');
    const resolveFor = (platform: 'android' | 'ios' | 'web') =>
      resolve(
        {
          originModulePath,
          allowHaste: false,
          disableHierarchicalLookup: false,
          doesFileExist: (p: string) => fs.existsSync(p),
          extraNodeModules: null,
          getPackageForModule: () => null,
          isAssetFile: () => false,
          mainFields: ['react-native', 'browser', 'main'],
          nodeModulesPaths: metroConfig.resolver.nodeModulesPaths,
          // Expo's withMetroResolvers sets preferNativePlatform to false for web
          preferNativePlatform: platform !== 'web',
          redirectModulePath: (p: string) => p,
          resolveHasteModule: () => null,
          resolveHastePackage: () => null,
          sourceExts: metroConfig.resolver.sourceExts,
          unstable_enablePackageExports: true,
          unstable_conditionNames: ['require', 'import', 'react-native'],
          unstable_conditionsByPlatform: {
            android: ['react-native'],
            ios: ['react-native'],
            web: ['browser'],
          },
          fileSystemLookup: (p: string) => {
            try {
              const stat = fs.statSync(p);
              return { exists: true, type: stat.isDirectory() ? 'd' : 'f', realPath: p };
            } catch {
              return { exists: false };
            }
          },
        },
        './utils/teleconsult/nativeLiveKit',
        platform,
      );

    const expectedNative = path.join(APP_ROOT, 'utils/teleconsult/nativeLiveKit.native.tsx');
    const expectedWeb = path.join(APP_ROOT, 'utils/teleconsult/nativeLiveKit.tsx');

    expect(resolveFor('android')).toEqual({
      type: 'sourceFile',
      filePath: expectedNative,
    });
    expect(resolveFor('ios')).toEqual({
      type: 'sourceFile',
      filePath: expectedNative,
    });
    expect(resolveFor('web')).toEqual({
      type: 'sourceFile',
      filePath: expectedWeb,
    });
  });

  it('prevents *.native.tsx and *.web.tsx files in patient-app from being shadowed by a sibling .ts file', () => {
    const shadowed: string[] = [];
    const scanDir = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.expo' || entry.name === 'dist') continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          scanDir(fullPath);
          continue;
        }
        const match = entry.name.match(/^(.*)\.(native|web)\.tsx$/);
        if (match) {
          const baseTs = path.join(dir, `${match[1]}.ts`);
          if (fs.existsSync(baseTs)) {
            shadowed.push(`${path.relative(APP_ROOT, fullPath)} shadowed by ${path.relative(APP_ROOT, baseTs)}`);
          }
        }
      }
    };
    scanDir(APP_ROOT);
    expect(shadowed).toEqual([]);
  });
});
