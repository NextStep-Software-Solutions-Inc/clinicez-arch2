// token-guard:ignore-file
import { describe, expect, test, mock } from 'bun:test';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';

(globalThis as any).__DEV__ = true;

const createMockComponent = (name: string) => {
  const Comp = ({ children }: any) => React.createElement('div', { 'data-component': name }, children);
  Comp.displayName = name;
  return Comp;
};

mock.module('react-native', () => ({
  Linking: { openURL: () => Promise.resolve(), canOpenURL: () => Promise.resolve(true) },
  StyleSheet: { create: (s: any) => s, flatten: (s: any) => s, absoluteFill: {} },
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
  RefreshControl: createMockComponent('RefreshControl'),
  Dimensions: {
    get: () => ({ width: 1280, height: 800 }),
    addEventListener: () => ({ remove: () => {} }),
  },
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
  Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web', select: (obj: any) => obj.web ?? obj.default },
  Touchable: { Mixin: {} },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => null },
  NativeModules: {},
  Animated: {
    Value: class {
      constructor(public val: any) {}
      setValue(val: any) { this.val = val; }
      interpolate() { return this; }
    },
    timing: () => ({ start: (cb?: any) => cb && cb() }),
    sequence: () => ({ start: (cb?: any) => cb && cb() }),
    loop: () => ({ start: (cb?: any) => cb && cb() }),
    spring: () => ({ start: (cb?: any) => cb && cb() }),
    View: createMockComponent('Animated.View'),
    Text: createMockComponent('Animated.Text'),
  },
  Alert: { alert: () => {} },
}));

mock.module('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));

const { clinicApiClient } = await import('../services/apiClient');
const { openDocument } = await import('../services/documentOpener');

describe('Issue #339: Doc Vault AES-256-GCM Transcript View / Download', () => {
  test('ExternalDocumentVaultTab forwards attachment contentType and fileName to onDownloadAttachment', () => {
    const vaultSource = fs.readFileSync(
      path.resolve(__dirname, '../components/chart/ExternalDocumentVaultTab.tsx'),
      'utf8'
    );
    expect(vaultSource).toContain('onDownloadAttachment(att.id, att.contentType, att.fileName)');

    const patientsSource = fs.readFileSync(
      path.resolve(__dirname, '../navigation/screens/Patients.screen.tsx'),
      'utf8'
    );
    expect(patientsSource).toContain('openDocument(url, contentType, fileName)');

    const consultationsSource = fs.readFileSync(
      path.resolve(__dirname, '../navigation/screens/Consultations.screen.tsx'),
      'utf8'
    );
    expect(consultationsSource).toContain('openDocument(url, contentType, fileName)');
  });

  test('openDocument preserves application/json MIME type for decrypted transcript blobs', async () => {
    const origWindow = (globalThis as any).window;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origGetBlob = clinicApiClient.getBlob;

    let capturedBlob: Blob | null = null;
    const reservedTab = { closed: false, location: { href: '' }, close: () => {} };

    try {
      (globalThis as any).window = {
        open: () => reservedTab,
      };
      (URL as any).createObjectURL = (blob: Blob) => {
        capturedBlob = blob;
        return 'blob:mock-transcript-json';
      };
      (URL as any).revokeObjectURL = () => {};

      const transcriptJson = JSON.stringify({
        conversationId: '9a6c570a-4e82-4352-8b26-8a9f19d6d66e',
        messages: [{ sender: 'Patient', content: 'Hello doctor' }],
      });
      clinicApiClient.getBlob = (async () => [
        new Blob([transcriptJson], { type: 'application/json' }),
        null,
      ]) as any;

      const opened = await openDocument(
        '/api/v1/records/attachments/att-339/download',
        'application/json',
        'transcript-9a6c570a-4e82-4352-8b26-8a9f19d6d66e.json'
      );

      expect(opened).toBe(true);
      expect(reservedTab.location.href).toBe('blob:mock-transcript-json');
      expect(capturedBlob).not.toBeNull();
      expect(capturedBlob!.type).toContain('application/json');
      expect(await capturedBlob!.text()).toBe(transcriptJson);
    } finally {
      clinicApiClient.getBlob = origGetBlob;
      (URL as any).createObjectURL = origCreateObjectURL;
      (URL as any).revokeObjectURL = origRevokeObjectURL;
      (globalThis as any).window = origWindow;
    }
  });

  test('openDocument popup-blocked fallback uses original transcript .json filename instead of .pdf', async () => {
    const origWindow = (globalThis as any).window;
    const origDocument = (globalThis as any).document;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origGetBlob = clinicApiClient.getBlob;

    let createdAnchor: { href: string; target: string; download: string; clicked: boolean } | null = null;

    try {
      (globalThis as any).window = {
        open: () => null,
      };
      (globalThis as any).document = {
        createElement: () => {
          createdAnchor = { href: '', target: '', download: '', clicked: false };
          return {
            set href(v: string) { createdAnchor!.href = v; },
            set target(v: string) { createdAnchor!.target = v; },
            set download(v: string) { createdAnchor!.download = v; },
            click: () => { createdAnchor!.clicked = true; },
          };
        },
        body: {
          appendChild: () => {},
          removeChild: () => {},
        },
      };
      (URL as any).createObjectURL = () => 'blob:mock-fallback-json';
      (URL as any).revokeObjectURL = () => {};

      clinicApiClient.getBlob = (async () => [
        new Blob(['{"ok":true}'], { type: 'application/json' }),
        null,
      ]) as any;

      const opened = await openDocument(
        '/api/v1/records/attachments/att-339/download',
        'application/json',
        'transcript-9a6c570a-4e82-4352-8b26-8a9f19d6d66e.json'
      );

      expect(opened).toBe(true);
      expect(createdAnchor).not.toBeNull();
      expect(createdAnchor!.clicked).toBe(true);
      expect(createdAnchor!.download).toBe('transcript-9a6c570a-4e82-4352-8b26-8a9f19d6d66e.json');
    } finally {
      clinicApiClient.getBlob = origGetBlob;
      (URL as any).createObjectURL = origCreateObjectURL;
      (URL as any).revokeObjectURL = origRevokeObjectURL;
      (globalThis as any).document = origDocument;
      (globalThis as any).window = origWindow;
    }
  });
});
