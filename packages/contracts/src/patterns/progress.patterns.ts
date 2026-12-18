export const PROGRESS_PATTERNS = {
  LEADERBOARD_GET: 'progress.leaderboard.get',
  LEADERBOARD_USER_POSITION: 'progress.leaderboard.userPosition',
  CHALLENGE_LIST: 'progress.challenge.list',
  CHALLENGE_UPDATE: 'progress.challenge.update',
  EXPERIENCE_USER_LEVEL: 'progress.experience.userLevel',
  RANK_LIST: 'progress.rank.list',
  STREAK_GET: 'progress.streak.get',
  SUBMISSION_CREATE: 'progress.submission.create',
  TEST_COMPLETED_IDS: 'progress.test.completedIds',
} as const;

export type ProgressPattern =
  (typeof PROGRESS_PATTERNS)[keyof typeof PROGRESS_PATTERNS];