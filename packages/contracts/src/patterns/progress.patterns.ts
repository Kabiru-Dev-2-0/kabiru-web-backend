export const PROGRESS_PATTERNS = {
  LEADERBOARD_GET: 'progress.leaderboard.get',
  SUBMISSION_CREATE: 'progress.submission.create',
  TEST_COMPLETED_IDS: 'progress.test.completedIds',
  CHALLENGE_LIST: 'progress.challenge.list',
} as const;

export type ProgressPattern =
  (typeof PROGRESS_PATTERNS)[keyof typeof PROGRESS_PATTERNS];