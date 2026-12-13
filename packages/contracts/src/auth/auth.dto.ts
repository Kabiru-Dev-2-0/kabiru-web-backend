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
    type: 'access' | 'refresh';
    jti?: string;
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

export interface AdminCreateUserRequest {
    email: string;
    password: string;
    fullName: string;
    role: UserRole;
    phone?: string | null;
    avatarUrl?: string | null;
    schoolName?: string | null;
    educationLevel?: string | null;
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