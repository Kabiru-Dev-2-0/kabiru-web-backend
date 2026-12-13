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
  ADMIN_CREATE_USER: 'auth.admin.createUser',
} as const;

export type AuthPattern = (typeof AUTH_PATTERNS)[keyof typeof AUTH_PATTERNS];
