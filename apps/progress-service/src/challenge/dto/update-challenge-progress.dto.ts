export interface UpdateChallengeProgressDto {
  userId: string;
  challengeId: string;
  periodStart: string | Date;
  incrementValue?: number;
  setValue?: number;
}

export interface GetChallengeProgressDto {
  userId: string;
  challengeId: string;
  periodStart: string | Date;
}

export interface SubmitChallengeGameTierInput {
  id: string;
  tier: 'bronze' | 'silver' | 'gold';
  threshold: number;
  rewardExp: number;
  badgeId: string | null;
}

export interface SubmitChallengeGameDto {
  userId: string;
  challengeId: string;
  periodStart: string | Date;
  maxScore?: number;
  score?: number;
  rawScore?: number;
  rawMax?: number;
  unit?: string | null;
  tiers: SubmitChallengeGameTierInput[];
}
