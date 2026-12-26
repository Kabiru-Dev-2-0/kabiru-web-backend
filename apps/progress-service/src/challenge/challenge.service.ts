import { Injectable, Logger } from '@nestjs/common';
import { ExpSource, Prisma } from '.prisma/progress-client';
import type {
  ChallengeGameSubmissionResultDto,
  ChallengeGameUnlockedTierDto,
} from '@kabiru/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { normalizeToUtcDate } from '../common/date.util';
import { createRpcError } from '../common/rpc-exception.util';
import { computeNextStreak } from '../submission/submission.service';
import {
  GetChallengeProgressDto,
  SubmitChallengeGameDto,
  UpdateChallengeProgressDto,
} from './dto/update-challenge-progress.dto';

@Injectable()
export class ChallengeProgressService {
  private readonly logger = new Logger(ChallengeProgressService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getProgress(dto: GetChallengeProgressDto) {
    if (!dto.userId || !dto.challengeId || !dto.periodStart) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId, challengeId, dan periodStart wajib diisi',
      });
    }

    const periodStart = normalizeToUtcDate(dto.periodStart);

    const record = await this.prisma.progressChallenge.findUnique({
      where: {
        userId_challengeId_periodStart: {
          userId: dto.userId,
          challengeId: dto.challengeId,
          periodStart,
        },
      },
    });

    if (!record) {
      return {
        userId: dto.userId,
        challengeId: dto.challengeId,
        periodStart,
        currentValue: 0,
        bestValue: 0,
        updatedAt: new Date(),
      };
    }

    return record;
  }

  async getUserChallenges(userId: string, periodStart?: string) {
    if (!userId) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId wajib diisi',
      });
    }

    return this.prisma.progressChallenge.findMany({
      where: {
        userId,
        ...(periodStart ? { periodStart: normalizeToUtcDate(periodStart) } : {}),
      },
      orderBy: { periodStart: 'desc' },
    });
  }

  async updateProgress(dto: UpdateChallengeProgressDto) {
    if (!dto.userId || !dto.challengeId || !dto.periodStart) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId, challengeId, dan periodStart wajib diisi',
      });
    }

    if (
      (dto.incrementValue !== undefined &&
        (!Number.isFinite(dto.incrementValue) || dto.incrementValue < 0)) ||
      (dto.setValue !== undefined &&
        (!Number.isFinite(dto.setValue) || dto.setValue < 0))
    ) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'incrementValue dan setValue harus bernilai non-negatif',
      });
    }

    const periodStart = normalizeToUtcDate(dto.periodStart);

    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const existing = await tx.progressChallenge.findUnique({
        where: {
          userId_challengeId_periodStart: {
            userId: dto.userId,
            challengeId: dto.challengeId,
            periodStart,
          },
        },
      });

      let nextCurrentValue = 0;
      if (dto.setValue !== undefined) {
        nextCurrentValue = dto.setValue;
      } else {
        nextCurrentValue = (existing?.currentValue ?? 0) + (dto.incrementValue ?? 1);
      }

      const nextBestValue = Math.max(existing?.bestValue ?? 0, nextCurrentValue);

      return tx.progressChallenge.upsert({
        where: {
          userId_challengeId_periodStart: {
            userId: dto.userId,
            challengeId: dto.challengeId,
            periodStart,
          },
        },
        update: {
          currentValue: nextCurrentValue,
          bestValue: nextBestValue,
        },
        create: {
          userId: dto.userId,
          challengeId: dto.challengeId,
          periodStart,
          currentValue: nextCurrentValue,
          bestValue: nextBestValue,
        },
      });
    });
  }

  /**
   * Menyimpan hasil permainan Side Quest / Event Game (tanpa relasi ke Material/Test):
   * 1. Normalisasi skor ke skala 0..maxScore (default 100)
   * 2. Upsert progress_challenge (currentValue & bestValue per periode)
   * 3. Anti-Farming EXP: cairkan rewardExp hanya untuk tier yang baru pertama kali tembus threshold di periode ini
   * 4. Auto-Award UserBadge (idempotent) untuk setiap tier yang tercapai dan memiliki badgeId
   * 5. Update UserStat (totalExp + streak), DailyActivity, dan evaluasi Level (tanpa menyentuh user_rank SMA)
   */
  async submitChallengeGame(
    dto: SubmitChallengeGameDto,
  ): Promise<ChallengeGameSubmissionResultDto> {
    if (!dto.userId || !dto.challengeId || !dto.periodStart) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId, challengeId, dan periodStart wajib diisi',
      });
    }

    const maxScore =
      typeof dto.maxScore === 'number' && Number.isFinite(dto.maxScore) && dto.maxScore > 0
        ? Math.round(dto.maxScore)
        : 100;

    let rawScore: number;
    let rawMax: number;

    if (dto.rawScore !== undefined && dto.rawMax !== undefined) {
      if (
        !Number.isFinite(dto.rawScore) ||
        dto.rawScore < 0 ||
        !Number.isFinite(dto.rawMax) ||
        dto.rawMax <= 0
      ) {
        throw createRpcError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'rawScore harus non-negatif dan rawMax harus lebih besar dari 0',
        });
      }
      rawScore = Math.min(dto.rawScore, dto.rawMax);
      rawMax = dto.rawMax;
    } else if (dto.score !== undefined) {
      if (!Number.isFinite(dto.score) || dto.score < 0) {
        throw createRpcError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'score harus bernilai non-negatif',
        });
      }
      rawScore = Math.min(dto.score, maxScore);
      rawMax = maxScore;
    } else {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'Wajib menyertakan score atau pasangan (rawScore dan rawMax)',
      });
    }

    const normalizedFloat = Math.min(maxScore, Math.max(0, (rawScore / rawMax) * maxScore));
    const finalScore = Number(normalizedFloat.toFixed(2));
    const scoreInt = Math.round(normalizedFloat);
    const periodStart = normalizeToUtcDate(dto.periodStart);
    const periodStartKey = periodStart.toISOString().slice(0, 10);
    const sortedTiers = [...(dto.tiers ?? [])].sort((a, b) => a.threshold - b.threshold);

    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const existing = await tx.progressChallenge.findUnique({
        where: {
          userId_challengeId_periodStart: {
            userId: dto.userId,
            challengeId: dto.challengeId,
            periodStart,
          },
        },
      });

      const prevBestValue = existing?.bestValue ?? 0;
      const nextBestValue = Math.max(prevBestValue, scoreInt);

      await tx.progressChallenge.upsert({
        where: {
          userId_challengeId_periodStart: {
            userId: dto.userId,
            challengeId: dto.challengeId,
            periodStart,
          },
        },
        update: {
          currentValue: scoreInt,
          bestValue: nextBestValue,
        },
        create: {
          userId: dto.userId,
          challengeId: dto.challengeId,
          periodStart,
          currentValue: scoreInt,
          bestValue: nextBestValue,
        },
      });

      let expEarned = 0;
      const unlockedTiers: ChallengeGameUnlockedTierDto[] = [];
      const newlyAwardedBadgeIds: string[] = [];

      for (const tier of sortedTiers) {
        const isUnlocked = nextBestValue >= tier.threshold;
        let newlyUnlocked = false;

        if (isUnlocked && tier.threshold > prevBestValue) {
          // Defense-in-depth anti-farming: cek ledger exp_transaction pada periode ini
          const existingExpTx =
            tier.rewardExp > 0
              ? await tx.expTransaction.findFirst({
                  where: {
                    userId: dto.userId,
                    sourceType: ExpSource.CHALLENGE,
                    sourceId: tier.id,
                    createdAt: { gte: periodStart },
                  },
                  select: { id: true },
                })
              : null;

          if (!existingExpTx) {
            newlyUnlocked = true;
            if (tier.rewardExp > 0) {
              expEarned += tier.rewardExp;
              await tx.expTransaction.create({
                data: {
                  userId: dto.userId,
                  amount: tier.rewardExp,
                  sourceType: ExpSource.CHALLENGE,
                  sourceId: tier.id,
                },
              });
            }
          }
        }

        if (isUnlocked) {
          unlockedTiers.push({
            tierId: tier.id,
            tier: tier.tier,
            threshold: tier.threshold,
            rewardExp: tier.rewardExp,
            badgeId: tier.badgeId,
            newlyUnlocked,
          });

          if (tier.badgeId) {
            const existingBadge = await tx.userBadge.findUnique({
              where: {
                userId_badgeId: {
                  userId: dto.userId,
                  badgeId: tier.badgeId,
                },
              },
            });

            if (!existingBadge) {
              await tx.userBadge.create({
                data: {
                  userId: dto.userId,
                  badgeId: tier.badgeId,
                },
              });
              newlyAwardedBadgeIds.push(tier.badgeId);
            }
          }
        }
      }

      const passed =
        sortedTiers.length > 0
          ? nextBestValue >= sortedTiers[0].threshold
          : normalizedFloat >= maxScore * 0.6;

      const activityDate = normalizeToUtcDate();
      const prevStat = await tx.userStat.findUnique({ where: { userId: dto.userId } });
      const prevTotalExp = prevStat?.totalExp ?? BigInt(0);
      const nextStreak = computeNextStreak(prevStat, activityDate);

      const userStat = await tx.userStat.upsert({
        where: { userId: dto.userId },
        update: {
          totalExp: { increment: BigInt(expEarned) },
          currentStreak: nextStreak.currentStreak,
          longestStreak: nextStreak.longestStreak,
          lastActivityDate: nextStreak.lastActivityDate,
          streakFreezeCount: nextStreak.streakFreezeCount,
        },
        create: {
          userId: dto.userId,
          totalExp: BigInt(expEarned),
          currentStreak: nextStreak.currentStreak,
          longestStreak: nextStreak.longestStreak,
          lastActivityDate: nextStreak.lastActivityDate,
          streakFreezeCount: nextStreak.streakFreezeCount,
          dailyTarget: 0,
        },
      });

      await tx.dailyActivity.upsert({
        where: {
          userId_activityDate: {
            userId: dto.userId,
            activityDate,
          },
        },
        update: {
          expEarned: { increment: expEarned },
          testsDone: { increment: passed ? 1 : 0 },
          loggedIn: true,
          ...(nextStreak.freezeUsed ? { freezeUsed: true } : {}),
        },
        create: {
          userId: dto.userId,
          activityDate,
          expEarned,
          testsDone: passed ? 1 : 0,
          loggedIn: true,
          freezeUsed: nextStreak.freezeUsed,
        },
      });

      const levels = await tx.level.findMany({ orderBy: { minExp: 'asc' } });
      let prevLevel: { id: string; name: string; minExp: number } | null = null;
      let currentLevel: { id: string; name: string; minExp: number } | null = null;

      for (const lvl of levels) {
        if (BigInt(lvl.minExp) <= prevTotalExp) {
          prevLevel = { id: lvl.id, name: lvl.name, minExp: lvl.minExp };
        }
        if (BigInt(lvl.minExp) <= userStat.totalExp) {
          currentLevel = { id: lvl.id, name: lvl.name, minExp: lvl.minExp };
        }
      }

      const leveledUp = Boolean(
        currentLevel && (!prevLevel || currentLevel.minExp > prevLevel.minExp),
      );

      const totalExpOut =
        userStat.totalExp <= BigInt(Number.MAX_SAFE_INTEGER)
          ? Number(userStat.totalExp)
          : userStat.totalExp.toString();

      return {
        challengeId: dto.challengeId,
        periodStart: periodStartKey,
        finalScore,
        bestScore: nextBestValue,
        rawScore,
        rawMax,
        maxScore,
        unit: dto.unit ?? null,
        passed,
        expEarned,
        totalExp: totalExpOut,
        currentLevel,
        leveledUp,
        currentStreak: userStat.currentStreak,
        longestStreak: userStat.longestStreak,
        unlockedTiers,
        newlyAwardedBadgeIds,
      };
    });
  }
}
