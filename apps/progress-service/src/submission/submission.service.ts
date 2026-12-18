import { Injectable } from '@nestjs/common';
import { ExpSource, MasteryLevel, Prisma, ProgressStatus } from '.prisma/progress-client';
import type { GameSubmissionResultDto } from '@kabiru/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { getDaysDifference, normalizeToUtcDate } from '../common/date.util';
import { createRpcError } from '../common/rpc-exception.util';

export interface CreateGameSubmissionInput {
  userId: string;
  testId: string;
  maxScore?: number;
  maxAttempts?: number | null;
  score?: number;
  rawScore?: number;
  rawMax?: number;
  unit?: string;
  hintsUsed?: number;
  durationSeconds?: number;
  answers?: Record<string, unknown>;
}

const MASTERY_RANK: Record<MasteryLevel, number> = {
  [MasteryLevel.NOVICE]: 0,
  [MasteryLevel.BEGINNER]: 1,
  [MasteryLevel.ADVANCE_BEGINNER]: 2,
  [MasteryLevel.ADVANCE]: 3,
  [MasteryLevel.COMPETENT]: 4,
  [MasteryLevel.EXPERT]: 5,
};

export function resolveMasteryFromNormalizedScore(score100: number): MasteryLevel {
  if (score100 >= 95) return MasteryLevel.EXPERT;
  if (score100 >= 85) return MasteryLevel.COMPETENT;
  if (score100 >= 75) return MasteryLevel.ADVANCE;
  if (score100 >= 60) return MasteryLevel.ADVANCE_BEGINNER;
  if (score100 >= 40) return MasteryLevel.BEGINNER;
  return MasteryLevel.NOVICE;
}

export function pickBestMastery(
  prev: MasteryLevel | null | undefined,
  next: MasteryLevel,
): MasteryLevel {
  if (!prev) return next;
  return MASTERY_RANK[prev] >= MASTERY_RANK[next] ? prev : next;
}

export interface StreakComputationResult {
  currentStreak: number;
  longestStreak: number;
  lastActivityDate: Date;
  streakFreezeCount: number;
  freezeUsed: boolean;
}

export function computeNextStreak(
  prevStat:
    | {
        currentStreak: number;
        longestStreak: number;
        lastActivityDate: Date | null;
        streakFreezeCount: number;
      }
    | null
    | undefined,
  activityDate: Date,
): StreakComputationResult {
  const prevFreeze = prevStat?.streakFreezeCount ?? 0;

  if (!prevStat || !prevStat.lastActivityDate) {
    const longest = Math.max(prevStat?.longestStreak ?? 0, 1);
    return {
      currentStreak: 1,
      longestStreak: longest,
      lastActivityDate: activityDate,
      streakFreezeCount: prevFreeze,
      freezeUsed: false,
    };
  }

  const diffDays = getDaysDifference(prevStat.lastActivityDate, activityDate);

  if (diffDays <= 0) {
    return {
      currentStreak: Math.max(prevStat.currentStreak, 1),
      longestStreak: Math.max(prevStat.longestStreak, Math.max(prevStat.currentStreak, 1)),
      lastActivityDate: prevStat.lastActivityDate,
      streakFreezeCount: prevFreeze,
      freezeUsed: false,
    };
  }

  if (diffDays === 1) {
    const nextCurrent = prevStat.currentStreak + 1;
    return {
      currentStreak: nextCurrent,
      longestStreak: Math.max(prevStat.longestStreak, nextCurrent),
      lastActivityDate: activityDate,
      streakFreezeCount: prevFreeze,
      freezeUsed: false,
    };
  }

  if (prevFreeze > 0) {
    const keptCurrent = Math.max(prevStat.currentStreak, 1);
    return {
      currentStreak: keptCurrent,
      longestStreak: Math.max(prevStat.longestStreak, keptCurrent),
      lastActivityDate: activityDate,
      streakFreezeCount: prevFreeze - 1,
      freezeUsed: true,
    };
  }

  return {
    currentStreak: 1,
    longestStreak: Math.max(prevStat.longestStreak, 1),
    lastActivityDate: activityDate,
    streakFreezeCount: 0,
    freezeUsed: false,
  };
}

@Injectable()
export class SubmissionService {
  constructor(private readonly prisma: PrismaService) {}

  async submitGameTest(dto: CreateGameSubmissionInput): Promise<GameSubmissionResultDto> {
    if (!dto.userId || !dto.testId) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId dan testId wajib diisi',
      });
    }

    const maxScore = dto.maxScore && dto.maxScore > 0 ? dto.maxScore : 100;
    const rawMax = dto.rawMax !== undefined ? dto.rawMax : maxScore;

    if (!Number.isFinite(rawMax) || rawMax <= 0) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'rawMax harus bernilai positif (> 0)',
      });
    }

    const rawCandidate = dto.rawScore !== undefined ? dto.rawScore : dto.score;
    if (rawCandidate === undefined || !Number.isFinite(rawCandidate) || rawCandidate < 0) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'Skor permainan tidak valid',
      });
    }

    // Clamping rawScore ke [0, rawMax] & normalisasi ke skala maxScore dan skala 0..100 (FR-35)
    const clampedRaw = Math.min(Math.max(0, rawCandidate), rawMax);
    const finalScore = Number(((clampedRaw / rawMax) * maxScore).toFixed(2));
    const normalized100 = Number(((clampedRaw / rawMax) * 100).toFixed(2));
    const passed = normalized100 >= 70;
    const mastery = resolveMasteryFromNormalizedScore(normalized100);

    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const prevProgress = await tx.progressTest.findUnique({
        where: {
          userId_testId: {
            userId: dto.userId,
            testId: dto.testId,
          },
        },
      });

      // 0. Validasi batas percobaan maksimal (maxAttempts) sebelum mencatat submission baru
      if (
        typeof dto.maxAttempts === 'number' &&
        dto.maxAttempts > 0 &&
        prevProgress &&
        prevProgress.attemptsCount >= dto.maxAttempts
      ) {
        throw createRpcError({
          code: 'CONFLICT',
          httpStatus: 409,
          message: `Batas percobaan maksimal (${dto.maxAttempts}x) untuk soal ini telah tercapai`,
        });
      }

      // 1. Simpan Submission & Score ternormalisasi
      const submission = await tx.submission.create({
        data: {
          userId: dto.userId,
          testId: dto.testId,
          isCorrect: passed,
          hintsUsed: dto.hintsUsed ?? 0,
          mastery,
          durationSeconds: dto.durationSeconds ?? 0,
          answer: {
            ...(dto.answers ?? {}),
            rawScore: clampedRaw,
            rawMax,
            unit: dto.unit ?? null,
          } as Prisma.InputJsonValue,
          score: {
            create: {
              finalScore: new Prisma.Decimal(finalScore),
            },
          },
        },
      });

      const isFirstCompletion = passed && prevProgress?.status !== ProgressStatus.COMPLETED;

      // 2. Anti-Farming EXP (FR-34): Cairkan EXP hanya saat kelulusan pertama pada Test ini
      let expEarned = 0;
      const shouldAwardExp = passed && !prevProgress?.expAwardedAt;

      if (shouldAwardExp) {
        const rule = await tx.masteryRule.findUnique({ where: { mastery } });
        expEarned = rule ? rule.baseExp + (normalized100 === 100 ? rule.expBonus : 0) : 50;

        if (expEarned > 0) {
          await tx.expTransaction.create({
            data: {
              userId: dto.userId,
              amount: expEarned,
              sourceType: ExpSource.QUIZ,
              sourceId: dto.testId,
            },
          });
        }
      }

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

      // 3. Catat aktivitas harian (DailyActivity)
      await tx.dailyActivity.upsert({
        where: {
          userId_activityDate: {
            userId: dto.userId,
            activityDate,
          },
        },
        update: {
          expEarned: { increment: expEarned },
          testsDone: { increment: 1 },
          ...(nextStreak.freezeUsed ? { freezeUsed: true } : {}),
        },
        create: {
          userId: dto.userId,
          activityDate,
          expEarned,
          testsDone: 1,
          loggedIn: true,
          freezeUsed: nextStreak.freezeUsed,
        },
      });

      // 4. Update ProgressTest (bestScore & bestMastery tidak pernah turun)
      const bestScoreVal =
        prevProgress && Number(prevProgress.bestScore) > finalScore
          ? prevProgress.bestScore
          : new Prisma.Decimal(finalScore);
      const bestMasteryVal = pickBestMastery(prevProgress?.bestMastery, mastery);
      const nextAttemptsCount = (prevProgress?.attemptsCount ?? 0) + 1;

      await tx.progressTest.upsert({
        where: {
          userId_testId: {
            userId: dto.userId,
            testId: dto.testId,
          },
        },
        update: {
          bestScore: bestScoreVal,
          bestMastery: bestMasteryVal,
          attemptsCount: { increment: 1 },
          ...(passed ? {} : { wrongAttemptsCount: { increment: 1 } }),
          status: passed || prevProgress?.status === ProgressStatus.COMPLETED
            ? ProgressStatus.COMPLETED
            : ProgressStatus.FAILED,
          ...(shouldAwardExp ? { expAwardedAt: new Date() } : {}),
        },
        create: {
          userId: dto.userId,
          testId: dto.testId,
          bestScore: new Prisma.Decimal(finalScore),
          bestMastery: bestMasteryVal,
          attemptsCount: 1,
          wrongAttemptsCount: passed ? 0 : 1,
          status: passed ? ProgressStatus.COMPLETED : ProgressStatus.FAILED,
          expAwardedAt: shouldAwardExp ? new Date() : null,
        },
      });

      // 5. Evaluasi Level User (sebelum vs sesudah pencairan EXP)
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
        submissionId: submission.id,
        testId: dto.testId,
        finalScore,
        rawScore: clampedRaw,
        rawMax,
        unit: dto.unit ?? null,
        passed,
        mastery,
        expEarned,
        totalExp: totalExpOut,
        currentLevel,
        leveledUp,
        isPreview: false,
        isFirstCompletion,
        currentStreak: userStat.currentStreak,
        longestStreak: userStat.longestStreak,
        attemptsCount: nextAttemptsCount,
      };
    });
  }

  async getCompletedTestIds(dto: {
    userId: string;
    testIds?: string[];
  }): Promise<{ completedTestIds: string[] }> {
    if (!dto?.userId) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId wajib diisi',
      });
    }

    if (Array.isArray(dto.testIds) && dto.testIds.length === 0) {
      return { completedTestIds: [] };
    }

    const rows = await this.prisma.progressTest.findMany({
      where: {
        userId: dto.userId,
        status: ProgressStatus.COMPLETED,
        ...(Array.isArray(dto.testIds) && dto.testIds.length > 0
          ? { testId: { in: dto.testIds } }
          : {}),
      },
      select: { testId: true },
    });

    return {
      completedTestIds: rows.map((r) => r.testId),
    };
  }
}
