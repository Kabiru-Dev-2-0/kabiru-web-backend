export const USER_PATTERNS = {
  PROFILE_CREATE: 'user.profile.create',
  PROFILE_GET: 'user.profile.get',
  PROFILE_UPDATE: 'user.profile.update',
  PROFILE_LIST: 'user.profile.list',
  ONBOARDING_UPDATE: 'user.onboarding.update',
  USERNAME_CHECK: 'user.username.check',
} as const;

export type UserPattern = (typeof USER_PATTERNS)[keyof typeof USER_PATTERNS];
