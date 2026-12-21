import type { UserRole } from '../common/envelope';

export interface RegisterRequest {
    email: string;
    password: string;
    username: string;
    schoolName?: string | null;
    educationLevel?: string | null;
    avatarUrl?: string | null;
    role?: UserRole;
}

export interface CheckUsernameAvailabilityRequest {
    username: string;
}

export interface UsernameAvailabilityResponse {
    username: string;
    available: boolean;
}

export interface LoginRequest {
    email: string;
    password: string;
}

export interface RefreshRequest {
    refreshToken: string;
}

export interface LogoutRequest {
    refreshToken: string;
}

export interface GoogleAuthRequest {
    /** Authorization code dari Google Sign-In frontend (flow: 'auth-code'). */
    code: string;
    /** Opsional: override redirect_uri jika frontend memakai redirect mode (harus cocok dengan whitelist). Default: 'postmessage'. */
    redirectUri?: string;
}

export interface AuthTokenPayload {
  sub: string;
  userId: string;
  role: UserRole;
  type: 'access' | 'refresh' | 'mfa';
  jti?: string;
}

export interface MfaChallengeResponse {
  mfaRequired: true;
  mfaToken: string;
  expiresIn: number;
}

export type LoginResponse = AuthSuccessResponse | MfaChallengeResponse;

export interface AdminCreateUserRequest {
  email: string;
  /** Opsional: jika dikosongkan, sistem membuat akun inactive & mengirim One-Time Activation Link. */
  password?: string;
  fullName: string;
  role: UserRole;
  phone?: string | null;
  avatarUrl?: string | null;
  schoolName?: string | null;
  educationLevel?: string | null;
}

export interface AdminCreateUserResponse {
  userId: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  activationRequired: boolean;
  activationExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActivateAccountRequest {
  token: string;
  password: string;
}

export interface ActivateAccountResponse {
  userId: string;
  email: string;
  activated: true;
}

export interface AdminResendActivationRequest {
  userId: string;
}

export interface MfaSetupRequest {
  userId: string;
}

export interface MfaSetupResponse {
  secret: string;
  otpauthUrl: string;
}

export interface MfaEnableRequest {
  userId: string;
  code: string;
}

export interface MfaVerifyRequest {
  mfaToken: string;
  code: string;
}

export interface MfaDisableRequest {
  userId: string;
  password: string;
  code: string;
}

export interface AdminResetMfaRequest {
  userId: string;
}

export interface AuthSuccessResponse {
    userId: string;
    role: UserRole;
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
}

export interface GoogleAuthSuccessResponse extends AuthSuccessResponse {
    email: string;
    fullName: string;
    avatarUrl?: string | null;
    isNewUser: boolean;
}

export interface VerifyTokenRequest {
    accessToken: string;
}

export interface VerifyTokenResponse {
    valid: true;
    userId: string;
    role: UserRole;
}

export interface UserProfileResponse {
    id: string;
    userId: string;
    fullName: string;
    phone?: string | null;
    avatarUrl?: string | null;
    schoolName?: string | null;
    educationLevel?: string | null;
    role: UserRole;
    createdAt: string;
    updatedAt: string;
}

export interface UpdateUserRoleRequest {
    userId: string;
    role: UserRole;
}

export interface UserSummaryItemDto {
    id: string;
    userId: string;
    email: string;
    fullName: string;
    role: UserRole;
    phone?: string | null;
    avatarUrl?: string | null;
    schoolName?: string | null;
    educationLevel?: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface ListUsersQueryDto {
    role?: UserRole;
    search?: string;
    userIds?: string[];
}

export interface PublicProfilesQueryDto {
    userIds: string[];
}

export interface PublicUserProfileDto {
    userId: string;
    fullName: string;
    username: string | null;
    avatarUrl: string | null;
    educationLevel?: string | null;
}

export interface OnboardRequest {
    userId: string;
    fullName?: string;
    username?: string;
    avatarUrl?: string | null;
    schoolName?: string | null;
    educationLevel?: 'SD' | 'SMP' | 'SMA' | null;
}

export interface OnboardResponse {
    userId: string;
    fullName: string;
    username: string | null;
    avatarUrl: string | null;
    schoolName: string | null;
    educationLevel: string | null;
    updatedAt: string;
}