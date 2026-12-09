import axios, { AxiosInstance, AxiosRequestConfig, InternalAxiosRequestConfig } from 'axios';
import {
  safeAwait,
  ApiResponse,
  ApiError,
  extractApiError,
  resolveTenantContext,
  getStoredTenantSlug,
  getStoredFacilitySlug,
  ensureApiPrefix,
  joinApiUrl,
} from '@shared/safe';
import { getApiBaseUrl } from './runtimeConfig';
import { ensureFreshToken, getAccessToken, refreshSession } from './authSession';

export const API_PREFIX = '/api/v1';

/** Absolute URL for a clinic API path (e.g. `/lab-orders/{id}/report-pdf`). Throws until a server is configured. */
export function clinicApiUrl(path: string): string {
  const base = getApiBaseUrl();
  if (!base) throw new ApiError('Connect this device to your clinic server first.', 0);
  return joinApiUrl(base, path);
}

/** Absolute `/api/v1/...` URL for a versioned clinic API endpoint (e.g. map tile proxy). Throws until configured. */
export function clinicApiV1Url(path: string): string {
  const base = getApiBaseUrl();
  if (!base) throw new ApiError('Connect this device to your clinic server first.', 0);
  return joinApiUrl(ensureApiPrefix(base), path);
}

export type ClinicRequestConfig = AxiosRequestConfig & { skipAuth?: boolean };

type RetriableConfig = InternalAxiosRequestConfig & { _retried?: boolean; skipAuth?: boolean };

export interface ClinicApiClientOptions {
  /** Resolves the server origin per request, so a server address entered after launch is picked up. */
  baseUrl: () => string | null;
  /** Attach the signed-in staff member's bearer token (clinic server only). */
  authenticated: boolean;
}

export class ClinicApiClient {
  private client: AxiosInstance;

  constructor(private readonly options: ClinicApiClientOptions) {
    this.client = axios.create({
      timeout: 15000,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    this.client.interceptors.request.use(async (config) => {
      const base = this.options.baseUrl();
      if (!base) {
        throw new ApiError('Connect this device to your clinic server first.', 0);
      }
      config.baseURL = ensureApiPrefix(base);

      // Workspace hints (cloud multi-tenant hosts). On-prem single-clinic servers resolve the clinic themselves.
      const context = resolveTenantContext();
      const effectiveFacility = context.facilitySlug || getStoredFacilitySlug();
      const tenantHint = context.tenantSlug || (!effectiveFacility ? getStoredTenantSlug() : null);
      if (effectiveFacility) config.headers['X-Facility-Slug'] = effectiveFacility;
      if (tenantHint) config.headers['X-Tenant-Id'] = tenantHint;
      if (context.clinicId) config.headers['X-Clinic-Id'] = context.clinicId;

      if (this.options.authenticated && !(config as RetriableConfig).skipAuth) {
        await ensureFreshToken();
        const token = getAccessToken();
        if (token) config.headers.Authorization = `Bearer ${token}`;
      }
      return config;
    });

    if (options.authenticated) {
      this.client.interceptors.response.use(undefined, async (error) => {
        const original = error?.config as RetriableConfig | undefined;
        if (error?.response?.status === 401 && original && !original._retried && !original.skipAuth) {
          original._retried = true;
          // Single-flight: concurrent 401s share one refresh rotation.
          if (await refreshSession()) {
            const token = getAccessToken();
            if (token) original.headers.Authorization = `Bearer ${token}`;
            return this.client.request(original);
          }
        }
        throw error;
      });
    }
  }

  private static toError<_T = unknown>(error: unknown): ApiError {
    return extractApiError(error);
  }

  async get<T>(url: string, config?: ClinicRequestConfig): Promise<[T | null, ApiError | null]> {
    const [response, error] = await safeAwait(this.client.get<ApiResponse<T>>(url, config));
    if (error) return [null, ClinicApiClient.toError<T>(error)];
    return [response?.data?.data ?? null, null];
  }

  async post<T>(url: string, data?: unknown, config?: ClinicRequestConfig): Promise<[T | null, ApiError | null]> {
    const [response, error] = await safeAwait(this.client.post<ApiResponse<T>>(url, data, config));
    if (error) return [null, ClinicApiClient.toError<T>(error)];
    return [response?.data?.data ?? null, null];
  }

  async put<T>(url: string, data?: unknown, config?: ClinicRequestConfig): Promise<[T | null, ApiError | null]> {
    const [response, error] = await safeAwait(this.client.put<ApiResponse<T>>(url, data, config));
    if (error) return [null, ClinicApiClient.toError<T>(error)];
    return [response?.data?.data ?? null, null];
  }

  async patch<T>(url: string, data?: unknown, config?: ClinicRequestConfig): Promise<[T | null, ApiError | null]> {
    const [response, error] = await safeAwait(this.client.patch<ApiResponse<T>>(url, data, config));
    if (error) return [null, ClinicApiClient.toError<T>(error)];
    return [response?.data?.data ?? null, null];
  }

  async delete<T>(url: string, config?: ClinicRequestConfig): Promise<[T | null, ApiError | null]> {
    const [response, error] = await safeAwait(this.client.delete<ApiResponse<T>>(url, config));
    if (error) return [null, ClinicApiClient.toError<T>(error)];
    return [response?.data?.data ?? null, null];
  }

  /** Authenticated binary download (PDFs, attachments). */
  async getBlob(url: string, config?: ClinicRequestConfig): Promise<[Blob | null, ApiError | null]> {
    const [response, error] = await safeAwait(this.client.get<Blob>(url, { ...config, responseType: 'blob' }));
    if (error) return [null, ClinicApiClient.toError(error)];
    return [response?.data ?? null, null];
  }

  /** Authenticated binary POST request (dynamic PDF previews). */
  async postBlob<B = unknown>(url: string, body?: B, config?: ClinicRequestConfig): Promise<[Blob | null, ApiError | null]> {
    const [response, error] = await safeAwait(this.client.post<Blob>(url, body, { ...config, responseType: 'blob' }));
    if (error) return [null, ClinicApiClient.toError(error)];
    return [response?.data ?? null, null];
  }

  /**
   * Synchronously dispatches a browser `fetch(..., { keepalive: true })` JSON write so pending
   * consultation drafts survive hard page refreshes (`pagehide` / `beforeunload`) and tab hides.
   * Returns `false` when unavailable or when payload exceeds the browser 64 KiB keepalive cap.
   */
  sendKeepaliveJson(method: 'POST' | 'PUT', path: string, data: unknown): boolean {
    if (typeof fetch !== 'function') return false;
    const base = this.options.baseUrl();
    if (!base) return false;

    const jsonBody = JSON.stringify(data ?? {});
    // Browser keepalive body limit is 64 KiB; guard conservatively at 60,000 UTF-16 code units / bytes.
    const estimatedBytes =
      typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(jsonBody).length : jsonBody.length * 2;
    if (estimatedBytes > 60000) {
      return false;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const context = resolveTenantContext();
    const effectiveFacility = context.facilitySlug || getStoredFacilitySlug();
    const tenantHint = context.tenantSlug || (!effectiveFacility ? getStoredTenantSlug() : null);
    if (effectiveFacility) headers['X-Facility-Slug'] = effectiveFacility;
    if (tenantHint) headers['X-Tenant-Id'] = tenantHint;
    if (context.clinicId) headers['X-Clinic-Id'] = context.clinicId;

    if (this.options.authenticated) {
      const token = getAccessToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }

    try {
      const fullUrl = joinApiUrl(base, path);
      void fetch(fullUrl, {
        method,
        headers,
        body: jsonBody,
        keepalive: true,
      }).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }
}

export const clinicApiClient = new ClinicApiClient({ baseUrl: getApiBaseUrl, authenticated: true });
