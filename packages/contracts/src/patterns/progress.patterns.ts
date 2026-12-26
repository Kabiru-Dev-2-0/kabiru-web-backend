export const PROGRESS_PATTERNS = {
  LEADERBOARD_GET: 'progress.leaderboard.get',
  LEADERBOARD_USER_POSITION: 'progress.leaderboard.userPosition',
  CHALLENGE_LIST: 'progress.challenge.list',
  CHALLENGE_UPDATE: 'progress.challenge.update',
  CHALLENGE_SUBMIT_GAME: 'progress.challenge.submitGame',
  BADGE_USER_LIST: 'progress.badge.userBadges',
  BADGE_UPDATE_PROGRESS: 'progress.badge.updateProgress',
  BADGE_AWARD: 'progress.badge.award',
  EXPERIENCE_USER_LEVEL: 'progress.experience.userLevel',
  RANK_LIST: 'progress.rank.list',
  RANK_TIERS: 'progress.rank.tiers',
  STREAK_GET: 'progress.streak.get',
  SUBMISSION_CREATE: 'progress.submission.create',
  TEST_COMPLETED_IDS: 'progress.test.completedIds',
  TEST_RECORD_HINT: 'progress.test.recordHint',
} as const;

export type ProgressPattern =
  (typeof PROGRESS_PATTERNS)[keyof typeof PROGRESS_PATTERNS];