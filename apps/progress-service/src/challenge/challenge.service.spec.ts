import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PrismaService } from '../prisma/prisma.service';
import { ChallengeProgressService } from './challenge.service';

describe('ChallengeProgressService', () => {
  it('filters a user challenge history to one UTC date when requested', async () => {
    let query: unknown;
    const service = new ChallengeProgressService({
      progressChallenge: {
        findMany: async (args: unknown) => {
          query = args;
          return [];
        },
      },
    } as unknown as PrismaService);

    await service.getUserChallenges('user-1', '2026-12-13');

    assert.deepEqual(query, {
      where: {
        userId: 'user-1',
        periodStart: new Date('2026-12-13T00:00:00.000Z'),
      },
      orderBy: { periodStart: 'desc' },
    });
  });

  it('menolak increment dan setValue negatif', async () => {
    const service = new ChallengeProgressService({} as PrismaService);

    await assert.rejects(
      service.updateProgress({
        userId: 'user-1',
        challengeId: 'challenge-1',
        periodStart: '2026-11-22',
        incrementValue: -1,
      }),
      (error: any) => error?.getError?.().code === 'VALIDATION_ERROR',
    );

    await assert.rejects(
      service.updateProgress({
        userId: 'user-1',
        challengeId: 'challenge-1',
        periodStart: '2026-11-22',
        setValue: -1,
      }),
      (error: any) => error?.getError?.().code === 'VALIDATION_ERROR',
    );
  });

  it('submitChallengeGame: mencairkan EXP multi-tier, memberikan Badge idempotent, dan mencegah EXP farming pada submit ulang', async () => {
    const progressStore = new Map<string, { currentValue: number; bestValue: number }>();
    const expTxs: Array<{ sourceType: string; sourceId: string; amount: number }> = [];
    const awardedBadges = new Set<string>();
    let totalExp = BigInt(420);

    const prismaMock = {
      $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          progressChallenge: {
            findUnique: async ({
              where,
            }: {
              where: {
                userId_challengeId_periodStart: {
                  userId: string;
                  challengeId: string;
                  periodStart: Date;
                };
              };
            }) => {
              const k = `${where.userId_challengeId_periodStart.userId}:${where.userId_challengeId_periodStart.challengeId}:${where.userId_challengeId_periodStart.periodStart.toISOString()}`;
              return progressStore.get(k) ?? null;
            },
            upsert: async ({
              where,
              update,
              create,
            }: {
              where: {
                userId_challengeId_periodStart: {
                  userId: string;
                  challengeId: string;
                  periodStart: Date;
                };
              };
              update: { currentValue: number; bestValue: number };
              create: { currentValue: number; bestValue: number };
            }) => {
              const k = `${where.userId_challengeId_periodStart.userId}:${where.userId_challengeId_periodStart.challengeId}:${where.userId_challengeId_periodStart.periodStart.toISOString()}`;
              const next = progressStore.has(k) ? update : create;
              progressStore.set(k, next);
              return next;
            },
          },
          expTransaction: {
            findFirst: async ({ where }: { where: { sourceId: string } }) =>
              expTxs.find((t) => t.sourceId === where.sourceId) ? { id: 'tx-existing' } : null,
            create: async ({
              data,
            }: {
              data: { sourceType: string; sourceId: string; amount: number };
            }) => {
              expTxs.push(data);
              return data;
            },
          },
          userBadge: {
            findUnique: async ({
              where,
            }: {
              where: { userId_badgeId: { badgeId: string } };
            }) => (awardedBadges.has(where.userId_badgeId.badgeId) ? { badgeId: where.userId_badgeId.badgeId } : null),
            create: async ({ data }: { data: { badgeId: string } }) => {
              awardedBadges.add(data.badgeId);
              return data;
            },
          },
          userStat: {
            findUnique: async () => ({
              userId: 'user-1',
              totalExp,
              currentStreak: 2,
              longestStreak: 5,
              lastActivityDate: null,
              streakFreezeCount: 0,
            }),
            upsert: async ({ update }: { update: { totalExp: { increment: bigint } } }) => {
              totalExp += update.totalExp.increment;
              return {
                userId: 'user-1',
                totalExp,
                currentStreak: 1,
                longestStreak: 5,
              };
            },
          },
          dailyActivity: {
            upsert: async () => ({}),
          },
          level: {
            findMany: async () => [
              { id: 'lvl-1', name: 'Beginner', minExp: 0 },
              { id: 'lvl-2', name: 'Intermediate', minExp: 500 },
            ],
          },
        }),
    } as unknown as PrismaService;

    const service = new ChallengeProgressService(prismaMock);
    const tiers = [
      { id: 'tier-bronze', tier: 'bronze' as const, threshold: 50, rewardExp: 50, badgeId: null },
      { id: 'tier-silver', tier: 'silver' as const, threshold: 80, rewardExp: 100, badgeId: 'badge-silver' },
      { id: 'tier-gold', tier: 'gold' as const, threshold: 95, rewardExp: 200, badgeId: 'badge-gold' },
    ];

    // 1. Submit pertama skor 85/100 -> tembus Bronze (50) + Silver (100) = +150 EXP, naik level, dapat badge-silver
    const first = await service.submitChallengeGame({
      userId: 'user-1',
      challengeId: 'ch-event-1',
      periodStart: '2026-12-26',
      maxScore: 100,
      rawScore: 85,
      rawMax: 100,
      unit: 'points',
      tiers,
    });

    assert.equal(first.passed, true);
    assert.equal(first.finalScore, 85);
    assert.equal(first.bestScore, 85);
    assert.equal(first.expEarned, 150);
    assert.equal(first.totalExp, 570);
    assert.equal(first.leveledUp, true);
    assert.equal(first.currentLevel?.name, 'Intermediate');
    assert.deepEqual(first.newlyAwardedBadgeIds, ['badge-silver']);
    assert.equal(first.unlockedTiers.length, 2);

    // 2. Submit ulang dengan skor sama/lebih rendah (80/100) -> anti-farming: 0 EXP, 0 badge baru
    const repeat = await service.submitChallengeGame({
      userId: 'user-1',
      challengeId: 'ch-event-1',
      periodStart: '2026-12-26',
      maxScore: 100,
      rawScore: 80,
      rawMax: 100,
      tiers,
    });

    assert.equal(repeat.bestScore, 85);
    assert.equal(repeat.expEarned, 0);
    assert.equal(repeat.totalExp, 570);
    assert.deepEqual(repeat.newlyAwardedBadgeIds, []);
    assert.equal(repeat.unlockedTiers.every((t) => !t.newlyUnlocked), true);

    // 3. Submit ketiga tembus Gold (100/100) -> hanya cair selisih Gold (+200 EXP) + badge-gold
    const upgraded = await service.submitChallengeGame({
      userId: 'user-1',
      challengeId: 'ch-event-1',
      periodStart: '2026-12-26',
      maxScore: 100,
      rawScore: 100,
      rawMax: 100,
      tiers,
    });

    assert.equal(upgraded.bestScore, 100);
    assert.equal(upgraded.expEarned, 200);
    assert.equal(upgraded.totalExp, 770);
    assert.deepEqual(upgraded.newlyAwardedBadgeIds, ['badge-gold']);
    assert.deepEqual(
      upgraded.unlockedTiers.filter((t) => t.newlyUnlocked).map((t) => t.tier),
      ['gold'],
    );
  });

  it('submitChallengeGame: menolak skor negatif atau rawMax <= 0', async () => {
    const service = new ChallengeProgressService({} as PrismaService);

    await assert.rejects(
      service.submitChallengeGame({
        userId: 'user-1',
        challengeId: 'ch-event-1',
        periodStart: '2026-12-26',
        rawScore: -5,
        rawMax: 100,
        tiers: [],
      }),
      (error: any) => error?.getError?.().code === 'VALIDATION_ERROR',
    );
  });
});
