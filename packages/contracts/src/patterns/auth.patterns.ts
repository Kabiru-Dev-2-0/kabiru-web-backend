export const AUTH_PATTERNS = {
  REGISTER: 'auth.register',
  CHECK_USERNAME_AVAILABILITY: 'auth.username.checkAvailability',
  LOGIN: 'auth.login',
  REFRESH: 'auth.refresh',
  VERIFY: 'auth.verify',
  LOGOUT: 'auth.logout',
  GOOGLE_AUTH: 'auth.google',
  UPDATE_ROLE: 'auth.user.updateRole',
  LIST_USERS: 'auth.user.list',
  GET_PUBLIC_PROFILES: 'auth.user.publicProfiles',
  ADMIN_CREATE_USER: 'auth.admin.createUser',
  ACTIVATE_ACCOUNT: 'auth.account.activate',
  ADMIN_RESEND_ACTIVATION: 'auth.admin.resendActivation',
  MFA_SETUP: 'auth.mfa.setup',
  MFA_ENABLE: 'auth.mfa.enable',
  MFA_VERIFY: 'auth.mfa.verify',
  MFA_DISABLE: 'auth.mfa.disable',
  ADMIN_RESET_MFA: 'auth.admin.resetMfa',
  ONBOARD: 'auth.onboard',
} as const;

export type AuthPattern = (typeof AUTH_PATTERNS)[keyof typeof AUTH_PATTERNS];
