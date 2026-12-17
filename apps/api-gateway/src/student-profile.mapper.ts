import type {
  ChallengeCatalogItemDto,
  StudentProfileDto,
} from '@kabiru/contracts';

interface StudentProfileData {
  profile: {
    fullName: string;
    avatarUrl?: string | null;
  };
  ranks: Array<{
    menu: string;
    averagePoint: number | string;
    rankTier: { name: string };
  }>;
  position: number | null;
  challenges: ChallengeCatalogItemDto[];
  challengeProgress: Array<{
    challengeId: string;
    periodStart: string | Date;
    currentValue: number;
  }>;
  streak: { currentStreak: number };
  exp: {
    totalExp: number | string;
    currentLevel: { name: string } | null;
    nextLevel: { name: string } | null;
    expToNextLevel: number;
  };
  today: string;
}

export function mapStudentProfile(data: StudentProfileData): StudentProfileDto {
  const topRank = data.ranks.reduce<typeof data.ranks[number] | null>(
    (best, rank) =>
      !best || Number(rank.averagePoint) > Number(best.averagePoint) ? rank : best,
    null,
  );
  const todayProgress = new Map(
    data.challengeProgress
      .filter((progress) => new Date(progress.periodStart).toISOString().slice(0, 10) === data.today)
      .map((progress) => [progress.challengeId, progress.currentValue]),
  );
  const dailyChallenges = data.challenges
    .filter((challenge) => challenge.period?.toLowerCase() === 'daily')
    .map((challenge) => {
      const progress = todayProgress.get(challenge.id) ?? 0;
      const target = challenge.tiers.length
        ? Math.min(...challenge.tiers.map((tier) => tier.threshold))
        : 1;

      return {
        id: challenge.id,
        code: challenge.code,
        title: challenge.title,
        description: challenge.description,
        progress,
        target,
        completed: progress >= target,
      };
    });

  return {
    name: data.profile.fullName,
    avatarUrl: data.profile.avatarUrl ?? null,
    rank: topRank
      ? {
          name: topRank.rankTier.name,
          menu: topRank.menu,
          averagePoint: Number(topRank.averagePoint),
        }
      : null,
    position: data.position,
    challengesToday: {
      completed: dailyChallenges.filter((challenge) => challenge.completed).length,
      total: dailyChallenges.length,
      items: dailyChallenges,
    },
    streak: data.streak.currentStreak,
    exp: {
      total: data.exp.totalExp,
      currentLevel: data.exp.currentLevel?.name ?? null,
      nextLevel: data.exp.nextLevel?.name ?? null,
      toNextLevel: data.exp.expToNextLevel,
    },
  };
}
