import type { ApiErrorResponse, ApiSuccessResponse, HealthData } from '../types/api';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? ((await response.json()) as ApiSuccessResponse<T> | ApiErrorResponse)
    : null;

  if (!response.ok || !payload || !payload.success) {
    const errorInfo = payload && !payload.success ? payload.error : null;
    throw new ApiClientError(
      response.status,
      errorInfo?.code ?? 'REQUEST_FAILED',
      errorInfo?.message ?? `Request failed with status ${response.status}`,
      errorInfo?.details
    );
  }

  return payload.data;
}

export function fetchHealth() {
  return apiRequest<HealthData>('/health');
}

