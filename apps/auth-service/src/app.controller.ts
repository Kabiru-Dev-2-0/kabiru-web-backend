import { Controller } from "@nestjs/common";
import { MessagePattern, Payload } from "@nestjs/microservices";
import {
  AUTH_PATTERNS,
  type ActivateAccountRequest,
  type AdminCreateUserRequest,
  type AdminResendActivationRequest,
  type AdminResetMfaRequest,
  type CheckUsernameAvailabilityRequest,
  type GoogleAuthRequest,
  type InternalRequest,
  type ListUsersQueryDto,
  type LoginRequest,
  type LogoutRequest,
  type MfaDisableRequest,
  type MfaEnableRequest,
  type MfaSetupRequest,
  type MfaVerifyRequest,
  type PublicProfilesQueryDto,
  type RefreshRequest,
  type RegisterRequest,
  type UpdateUserRoleRequest,
  type VerifyTokenRequest,
  type OnboardRequest,
} from '@kabiru/contracts';
import { AuthService } from './auth.service';
import { requireAdmin } from './common/rpc-rbac.util';

function unwrapPayload<T>(payload: unknown): Partial<T> {
  if (typeof payload === "object" && payload !== null && "data" in payload) {
    const inner = (payload as InternalRequest<T>).data;
    return (
      typeof inner === "object" && inner !== null ? inner : {}
    ) as Partial<T>;
  }

  return (typeof payload === 'object' && payload !== null ? payload : {}) as Partial<T>;
}

@Controller()
export class AppController {
  constructor(private readonly authService: AuthService) {}

  @MessagePattern(AUTH_PATTERNS.REGISTER)
  register(@Payload() rawPayload: unknown) {
    return this.authService.register(
      unwrapPayload<RegisterRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.CHECK_USERNAME_AVAILABILITY)
  checkUsernameAvailability(@Payload() rawPayload: unknown) {
    return this.authService.checkUsernameAvailability(
      unwrapPayload<CheckUsernameAvailabilityRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.LOGIN)
  login(@Payload() rawPayload: unknown) {
    return this.authService.login(unwrapPayload<LoginRequest>(rawPayload));
  }

  @MessagePattern(AUTH_PATTERNS.GOOGLE_AUTH)
  googleAuth(@Payload() rawPayload: unknown) {
    return this.authService.googleAuth(
      unwrapPayload<GoogleAuthRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.REFRESH)
  refresh(@Payload() rawPayload: unknown) {
    return this.authService.refresh(unwrapPayload<RefreshRequest>(rawPayload));
  }

  @MessagePattern(AUTH_PATTERNS.LOGOUT)
  logout(@Payload() rawPayload: unknown) {
    return this.authService.logout(unwrapPayload<LogoutRequest>(rawPayload));
  }

  @MessagePattern(AUTH_PATTERNS.VERIFY)
  verify(@Payload() rawPayload: unknown) {
    return this.authService.verify(
      unwrapPayload<VerifyTokenRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.UPDATE_ROLE)
  updateRole(@Payload() rawPayload: unknown) {
    requireAdmin(rawPayload);
    return this.authService.updateRole(
      unwrapPayload<UpdateUserRoleRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.LIST_USERS)
  listUsers(@Payload() rawPayload: unknown) {
    requireAdmin(rawPayload);
    return this.authService.listUsers(
      unwrapPayload<ListUsersQueryDto>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.GET_PUBLIC_PROFILES)
  getPublicProfiles(@Payload() rawPayload: unknown) {
    return this.authService.getPublicProfiles(
      unwrapPayload<PublicProfilesQueryDto>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.ADMIN_CREATE_USER)
  adminCreateUser(@Payload() rawPayload: unknown) {
    requireAdmin(rawPayload);
    return this.authService.adminCreateUser(
      unwrapPayload<AdminCreateUserRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.ACTIVATE_ACCOUNT)
  activateAccount(@Payload() rawPayload: unknown) {
    return this.authService.activateAccount(
      unwrapPayload<ActivateAccountRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.ADMIN_RESEND_ACTIVATION)
  adminResendActivation(@Payload() rawPayload: unknown) {
    requireAdmin(rawPayload);
    return this.authService.adminResendActivation(
      unwrapPayload<AdminResendActivationRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.MFA_SETUP)
  setupMfa(@Payload() rawPayload: unknown) {
    return this.authService.setupMfa(
      unwrapPayload<MfaSetupRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.MFA_ENABLE)
  enableMfa(@Payload() rawPayload: unknown) {
    return this.authService.enableMfa(
      unwrapPayload<MfaEnableRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.MFA_VERIFY)
  verifyMfaLogin(@Payload() rawPayload: unknown) {
    return this.authService.verifyMfaLogin(
      unwrapPayload<MfaVerifyRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.MFA_DISABLE)
  disableMfa(@Payload() rawPayload: unknown) {
    return this.authService.disableMfa(
      unwrapPayload<MfaDisableRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.ADMIN_RESET_MFA)
  adminResetMfa(@Payload() rawPayload: unknown) {
    requireAdmin(rawPayload);
    return this.authService.adminResetMfa(
      unwrapPayload<AdminResetMfaRequest>(rawPayload),
    );
  }

  @MessagePattern(AUTH_PATTERNS.ONBOARD)
  onboard(@Payload() rawPayload: unknown) {
    const data = unwrapPayload<OnboardRequest>(rawPayload);
    const actorUserId =
      typeof rawPayload === 'object' &&
      rawPayload !== null &&
      'meta' in rawPayload
        ? (rawPayload as InternalRequest<OnboardRequest>).meta?.actor?.userId
        : undefined;
    return this.authService.onboard({
      ...data,
      userId: actorUserId ?? data.userId,
    });
  }
}
