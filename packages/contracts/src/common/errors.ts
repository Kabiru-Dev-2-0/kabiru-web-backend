export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'UNAUTHENTICATED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'RATE_LIMITED',
  'DEPENDENCY_TIMEOUT',
  'DEPENDENCY_UNAVAILABLE',
  'UPSTREAM_TIMEOUT',
  'INTERNAL_ERROR',
  'AUTH_EMAIL_TAKEN',
  'AUTH_USERNAME_TAKEN',
  'AUTH_INVALID_CREDENTIALS',
  'AUTH_INVALID_TOKEN',
  'AUTH_ACCOUNT_INACTIVE',
  'AUTH_EMAIL_NOT_VERIFIED',
  'AUTH_GOOGLE_NOT_CONFIGURED',
  'AUTH_GOOGLE_EXCHANGE_FAILED',
  'AUTH_GOOGLE_INVALID_TOKEN',
  'AUTH_GOOGLE_INVALID_PROFILE',
  'AUTH_GOOGLE_NOT_ALLOWED_FOR_ROLE',
  'USER_PROFILE_NOT_FOUND',
  'AUTH_ACTIVATION_TOKEN_INVALID',
  'AUTH_ACTIVATION_TOKEN_EXPIRED',
  'AUTH_ALREADY_ACTIVE',
  'AUTH_MFA_REQUIRED',
  'AUTH_MFA_INVALID_CODE',
  'AUTH_MFA_NOT_ENABLED',
  'AUTH_MFA_ALREADY_ENABLED',
  'AUTH_MFA_NOT_SETUP',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ServiceErrorHttpStatus = 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 503 | 504;

export interface ApiErrorDetail {
  field: string;
  reason: string;
}

export interface ApiErrorResponse {
  error: {
    code: ErrorCode;
    message: string;
    details?: ApiErrorDetail[];
  };
  meta: {
    requestId: string;
  };
}

export interface ServiceErrorPayload {
  code: ErrorCode;
  httpStatus: ServiceErrorHttpStatus;
  message: string;
  details?: ApiErrorDetail[];
}

export function createServiceError(payload: ServiceErrorPayload): ServiceErrorPayload {
  return payload;
}

export function isServiceErrorPayload(value: unknown): value is ServiceErrorPayload {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.httpStatus === 'number' &&
    typeof candidate.message === 'string'
  );
}