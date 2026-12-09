import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { resolveProfileAvatar } from '../services/profile/clerkProfileSync';

const TEST_PATIENT_A = '11111111-1111-4111-8111-111111111111';
const TEST_PATIENT_B = '22222222-2222-4222-8222-222222222222';

// Track localStorage state per test
function installMockWindowStorage(options?: { throwOnSet?: boolean }) {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, val: string) {
      if (options?.throwOnSet) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(key, String(val));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };

  (globalThis as Record<string, unknown>).window = {
    localStorage: mockLocalStorage,
  };

  return { store, mockLocalStorage };
}

describe('Issue #416: Patient profile avatar authoritative upload, persistence, and scoped cache', () => {
  const emittedEvents: Array<{ event: string; payload: unknown }> = [];
  let sqlitePatientRows: Record<string, { id: string; avatarUrl: string | null; updatedAt?: Date }> = {};
  let flushCount = 0;
  let postFormCalls: Array<{ path: string; form: FormData }> = [];
  let deleteCalls: Array<{ path: string }> = [];
  let nextPostFormResult: Record<string, unknown> | Error = {};

  beforeEach(() => {
    emittedEvents.length = 0;
    flushCount = 0;
    postFormCalls = [];
    deleteCalls = [];
    sqlitePatientRows = {
      [TEST_PATIENT_A]: {
        id: TEST_PATIENT_A,
        avatarUrl: 'https://clinicezstorage.blob.core.windows.net/v1/old-avatar.jpg',
      },
      [TEST_PATIENT_B]: {
        id: TEST_PATIENT_B,
        avatarUrl: null,
      },
    };
    nextPostFormResult = {
      id: TEST_PATIENT_A,
      firstName: 'Maria',
      middleName: null,
      lastName: 'Clara',
      suffix: null,
      sex: null,
      dateOfBirth: null,
      placeOfBirth: null,
      bloodType: null,
      civilStatus: null,
      nationality: null,
      ethnicity: null,
      religion: null,
      primaryLanguage: null,
      educationLevel: null,
      mobile: null,
      altPhone: null,
      email: 'maria@example.com',
      messengerHandle: null,
      avatarUrl: `/api/v1/patients/${TEST_PATIENT_A}/avatar?v=new123456789`,
      consentToShareInfo: false,
      clinicEzId: 'CE-TEST-0001',
    };

    installMockWindowStorage();

    mock.module('react-native', () => ({
      Platform: { OS: 'web', select: (obj: Record<string, unknown>) => obj?.web ?? obj?.default },
      DeviceEventEmitter: {
        emit: (event: string, payload?: unknown) => {
          emittedEvents.push({ event, payload });
        },
        addListener: () => ({ remove: () => {} }),
      },
    }));

    mock.module('@db/index', () => ({
      ensureDatabaseReady: async () => {},
      flushDatabaseSnapshot: async () => {
        flushCount += 1;
      },
      originalDb: {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => {
                const row = sqlitePatientRows[TEST_PATIENT_A];
                return row ? [row] : [];
              },
            }),
          }),
        }),
        update: () => ({
          set: (values: { avatarUrl?: string | null; updatedAt?: Date }) => ({
            where: async () => {
              if (sqlitePatientRows[TEST_PATIENT_A]) {
                sqlitePatientRows[TEST_PATIENT_A] = {
                  ...sqlitePatientRows[TEST_PATIENT_A],
                  ...values,
                };
              }
            },
          }),
        }),
      },
      db: {},
    }));

    mock.module('@db/hydrate', () => ({
      upsertPatientSummary: async (summary: { id: string; avatarUrl: string | null }) => {
        sqlitePatientRows[summary.id] = {
          id: summary.id,
          avatarUrl: summary.avatarUrl,
        };
      },
    }));

    mock.module('../services/api/apiClient', () => ({
      ApiError: class ApiError extends Error {
        readonly status: number;
        readonly errors: Array<{ field: string | null; code: string; message: string }>;
        constructor(message: string, status: number) {
          super(message);
          this.status = status;
          this.errors = [{ field: null, code: 'ERROR', message }];
        }
        get firstMessage() {
          return this.message;
        }
      },
      api: {
        postForm: async (_getToken: unknown, reqPath: string, form: FormData) => {
          postFormCalls.push({ path: reqPath, form });
          if (nextPostFormResult instanceof Error) {
            throw nextPostFormResult;
          }
          return nextPostFormResult;
        },
        delete: async (_getToken: unknown, reqPath: string) => {
          deleteCalls.push({ path: reqPath });
          return { ...nextPostFormResult, avatarUrl: null };
        },
      },
    }));

    mock.module('../services/api/multipart', () => ({
      appendFilePart: async (form: FormData, field: string, file: { uri: string; name: string; mimeType: string }) => {
        form.append(field, JSON.stringify(file));
      },
    }));
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>).window;
  });

  test('uploadPatientAvatar and deletePatientAvatar target /patients/{id}/avatar', async () => {
    const { uploadPatientAvatar, deletePatientAvatar } = await import('../services/api/patientApi');
    const getToken = async () => 'jwt-token';

    const uploaded = await uploadPatientAvatar(getToken, TEST_PATIENT_A, {
      uri: 'file:///cropped.jpg',
      name: 'avatar.jpg',
      mimeType: 'image/jpeg',
    });

    expect(postFormCalls).toHaveLength(1);
    expect(postFormCalls[0].path).toBe(`/patients/${TEST_PATIENT_A}/avatar`);
    expect(postFormCalls[0].form.get('file')).toBe(
      JSON.stringify({ uri: 'file:///cropped.jpg', name: 'avatar.jpg', mimeType: 'image/jpeg' }),
    );
    expect(uploaded.avatarUrl).toBe(`/api/v1/patients/${TEST_PATIENT_A}/avatar?v=new123456789`);

    const deleted = await deletePatientAvatar(getToken, TEST_PATIENT_A);
    expect(deleteCalls).toHaveLength(1);
    expect(deleteCalls[0].path).toBe(`/patients/${TEST_PATIENT_A}/avatar`);
    expect(deleted.avatarUrl).toBeNull();
  });

  test('uploadAndPersistPatientAvatar updates SQLite, emits profile-synced, and mirrors to Clerk with reload()', async () => {
    const { uploadAndPersistPatientAvatar } = await import('../services/profile/patientAvatarService');
    const setProfileImage = mock(async () => ({}));
    const reload = mock(async () => ({}));
    let afterPersistAvatar: string | null = null;

    const result = await uploadAndPersistPatientAvatar({
      getToken: async () => 'jwt-token',
      patientId: TEST_PATIENT_A,
      uploadFile: { uri: 'data:image/jpeg;base64,abc', name: 'avatar.jpg', mimeType: 'image/jpeg' },
      clerkUser: { id: 'clerk_1', setProfileImage, reload },
      resolveClerkFile: async () => 'data:image/jpeg;base64,abc',
      onAfterPersist: async (updated) => {
        afterPersistAvatar = updated.avatarUrl;
      },
    });

    const expectedUrl = `/api/v1/patients/${TEST_PATIENT_A}/avatar?v=new123456789`;
    expect(result.avatarUrl).toBe(expectedUrl);
    expect(afterPersistAvatar).toBe(expectedUrl);
    expect(sqlitePatientRows[TEST_PATIENT_A].avatarUrl).toBe(expectedUrl);
    expect(flushCount).toBe(1);
    expect(emittedEvents.some((e) => e.event === 'profile-synced')).toBe(true);
    expect(setProfileImage).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);

    // Once previewUri is cleared, resolveProfileAvatar resolves to the NEW versioned URL, never reverting
    expect(
      resolveProfileAvatar(
        sqlitePatientRows[TEST_PATIENT_A].avatarUrl,
        'file:///old-cache.jpg',
        'https://img.clerk.com/stale.png',
      ),
    ).toBe(expectedUrl);
  });

  test('uploadAndPersistPatientAvatar succeeds even when Clerk mirroring fails, and does not touch SQLite when patient-api upload fails', async () => {
    const { uploadAndPersistPatientAvatar } = await import('../services/profile/patientAvatarService');
    const failingClerkUser = {
      id: 'clerk_1',
      setProfileImage: mock(async () => {
        throw new Error('Clerk rate limit');
      }),
      reload: mock(async () => ({})),
    };

    const okResult = await uploadAndPersistPatientAvatar({
      getToken: async () => 'jwt-token',
      patientId: TEST_PATIENT_A,
      uploadFile: { uri: 'file:///new.png', name: 'avatar.png', mimeType: 'image/png' },
      clerkUser: failingClerkUser,
      resolveClerkFile: async () => 'data:image/png;base64,xyz',
    });

    expect(okResult.avatarUrl).toBe(`/api/v1/patients/${TEST_PATIENT_A}/avatar?v=new123456789`);
    expect(sqlitePatientRows[TEST_PATIENT_A].avatarUrl).toBe(
      `/api/v1/patients/${TEST_PATIENT_A}/avatar?v=new123456789`,
    );

    // Now test server upload failure: SQLite & events must remain untouched
    const previousAvatar = sqlitePatientRows[TEST_PATIENT_A].avatarUrl;
    emittedEvents.length = 0;
    nextPostFormResult = new Error('Server 500');

    await expect(
      uploadAndPersistPatientAvatar({
        getToken: async () => 'jwt-token',
        patientId: TEST_PATIENT_A,
        uploadFile: { uri: 'file:///bad.jpg', name: 'avatar.jpg', mimeType: 'image/jpeg' },
      }),
    ).rejects.toThrow('Server 500');

    expect(sqlitePatientRows[TEST_PATIENT_A].avatarUrl).toBe(previousAvatar);
    expect(emittedEvents).toHaveLength(0);
  });

  test('local avatar caches are scoped by patientId, resilient to QuotaExceededError, and cleared on logout', async () => {
    const {
      clearScopedWebAvatarCaches,
      getScopedNativeAvatarFilename,
      inferAvatarUploadFile,
      readScopedWebAvatarCache,
      writeScopedWebAvatarCache,
    } = await import('../services/profile/patientAvatarService');

    expect(getScopedNativeAvatarFilename(TEST_PATIENT_A)).not.toBe(
      getScopedNativeAvatarFilename(TEST_PATIENT_B),
    );

    expect(writeScopedWebAvatarCache(TEST_PATIENT_A, 'data:image/jpeg;base64,A')).toBe(true);
    expect(writeScopedWebAvatarCache(TEST_PATIENT_B, 'data:image/jpeg;base64,B')).toBe(true);
    expect(readScopedWebAvatarCache(TEST_PATIENT_A)).toBe('data:image/jpeg;base64,A');
    expect(readScopedWebAvatarCache(TEST_PATIENT_B)).toBe('data:image/jpeg;base64,B');

    clearScopedWebAvatarCaches();
    expect(readScopedWebAvatarCache(TEST_PATIENT_A)).toBeNull();
    expect(readScopedWebAvatarCache(TEST_PATIENT_B)).toBeNull();

    installMockWindowStorage({ throwOnSet: true });
    expect(writeScopedWebAvatarCache(TEST_PATIENT_A, 'data:image/jpeg;base64,huge')).toBe(false);

    expect(inferAvatarUploadFile({ uri: 'file:///tmp/photo.png' })).toEqual({
      uri: 'file:///tmp/photo.png',
      name: 'avatar.png',
      mimeType: 'image/png',
    });
    expect(
      inferAvatarUploadFile({ uri: 'blob:https://app.test/123', fileName: 'pic.jpg', mimeType: 'image/jpg' }),
    ).toEqual({
      uri: 'blob:https://app.test/123',
      name: 'pic.jpg',
      mimeType: 'image/jpeg',
    });
  });

  test('ProfileCard, ProfileCard.web, WebSidebar, TabHomeHeader, useHomeDashboard, LockScreen, and AuthContext wire the authoritative flow', () => {
    const appRoot = path.resolve(import.meta.dir, '..');
    const read = (rel: string) => fs.readFileSync(path.join(appRoot, rel), 'utf8').replace(/\r\n/g, '\n');

    const cardNative = read('components/ProfileCard.tsx');
    const cardWeb = read('components/ProfileCard.web.tsx');
    const sidebar = read('components/layout/WebSidebar.web.tsx');
    const tabHeader = read('components/home/TabHomeHeader.tsx');
    const homeHook = read('hooks/useHomeDashboard.ts');
    const lockScreen = read('navigation/screens/Lock.screen.tsx');
    const authCtx = read('contexts/AuthContext.tsx');

    // No global cache keys anywhere
    expect(cardNative).not.toContain("'profile_avatar.jpg'");
    expect(cardWeb).not.toContain("'patient_avatar_local'");
    expect(sidebar).not.toContain("'patient_avatar_local'");
    expect(tabHeader).not.toContain("'patient_avatar_local'");

    // Authoritative upload + base64 data URI Clerk mirror on native
    expect(cardNative).toContain('uploadAndPersistPatientAvatar');
    expect(cardNative).toContain('getScopedNativeAvatarFilename');
    expect(cardNative).toContain('EncodingType.Base64');
    expect(cardNative).not.toContain('setProfileImage({ file: avatarFile })');

    // Web sets localUri outside writeScopedWebAvatarCache so quota errors do not skip state update
    expect(cardWeb).toContain('uploadAndPersistPatientAvatar');
    expect(cardWeb).toContain('writeScopedWebAvatarCache(internalPatientId, pickedUri);\n');
    expect(cardWeb).toContain('setLocalUri(pickedUri);');

    // Reactivity & precedence across Home, TabHeader, Lock, Auth logout
    expect(homeHook).toContain("DeviceEventEmitter.addListener('profile-synced'");
    expect(lockScreen).toContain('resolveProfileAvatar(patientRecord?.avatarUrl');
    expect(authCtx).toContain('clearResolvedAvatarCache()');
    expect(authCtx).toContain('clearScopedWebAvatarCaches()');
  });
});
