import { Injectable } from '@nestjs/common';
import { ExpSource, MasteryLevel, Prisma, ProgressStatus } from '.prisma/progress-client';
import type { GameSubmissionResultDto } from '@kabiru/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { getDaysDifference, normalizeToUtcDate } from '../common/date.util';
import { createRpcError } from '../common/rpc-exception.util';
import {
  MAX_RANK_AVERAGE_POINT,
  resolveRankTierNameFromAverage,
} from '../rank/rank.service';

export interface CreateGameSubmissionInput {
  userId: string;
  testId: string;
  maxScore?: number;
  maxAttempts?: number | null;
  score?: number;
  rawScore?: number;
  rawMax?: number;
  /** Nilai rubrik Bernik dkk. (2025) skala 0–10 untuk Practice SMA */
  rubricScore?: number;
  unit?: string;
  /** Level hint tertinggi yang dibuka (0..3) */
  highestHintLevel?: number;
  hintsUsed?: number;
  durationSeconds?: number;
  answers?: Record<string, unknown>;
  /** Sumber EXP & jenis tes: CASE_STUDY untuk Practice SMA, QUIZ untuk Quiz/Game */
  sourceType?: 'QUIZ' | 'CASE_STUDY';
  /** Domain Rule: Rank hanya dihitung & diperbarui ketika siswa SMA mengerjakan Practice */
  eligibleForRank?: boolean;
  /** Menu/kategori rank pada tabel user_rank (default: PRACTICE_SMA) */
  rankMenu?: string;
  /** Daftar seluruh ID soal Practice SMA dari learning-service untuk isolasi rata-rata poin Rank */
  practiceTestIds?: string[];
}

/**
 * Bobot Hint -> Tingkat Penguasaan (Yang dkk., 2024 + ketetapan awal tim Kabiru):
 * - Tidak dibuka (0)      -> EXPERT            -> bobot 5
 * - Level 1: Pseudocode   -> COMPETENT         -> bobot 4
 * - Level 2: Cloze Code   -> ADVANCE_BEGINNER  -> bobot 3
 * - Level 3: Full Code    -> NOVICE            -> bobot 2
 */
export const PRACTICE_HINT_WEIGHTS: Record<MasteryLevel, number> = {
  [MasteryLevel.EXPERT]: 5,
  [MasteryLevel.COMPETENT]: 4,
  [MasteryLevel.ADVANCE]: 3.5,
  [MasteryLevel.ADVANCE_BEGINNER]: 3,
  [MasteryLevel.BEGINNER]: 2.5,
  [MasteryLevel.NOVICE]: 2,
};

export function clampPracticeHintLevel(level?: number): number {
  if (typeof level !== 'number' || !Number.isFinite(level)) return 0;
  return Math.min(3, Math.max(0, Math.trunc(level)));
}

export function resolvePracticeMasteryFromHint(highestHintLevel: number): MasteryLevel {
  const level = clampPracticeHintLevel(highestHintLevel);
  if (level === 0) return MasteryLevel.EXPERT;
  if (level === 1) return MasteryLevel.COMPETENT;
  if (level === 2) return MasteryLevel.ADVANCE_BEGINNER;
  return MasteryLevel.NOVICE;
}

export function resolvePracticeHintWeight(
  mastery: MasteryLevel,
  rulePointMap?: ReadonlyMap<MasteryLevel, number>,
): number {
  const configured = rulePointMap?.get(mastery);
  // Abaikan nilai legacy 40..100 bila DB belum di-reseed ke skala 0–5
  if (
    configured !== undefined &&
    Number.isFinite(configured) &&
    configured > 0 &&
    configured <= MAX_RANK_AVERAGE_POINT
  ) {
    return configured;
  }
  return PRACTICE_HINT_WEIGHTS[mastery] ?? 2;
}

export interface PracticeQuestionEvaluation {
  rubricScore: number;
  highestHintLevel: number;
  mastery: MasteryLevel;
  hintWeight: number;
  questionRankPoint: number;
}

/**
 * Formula Draft Rancangan Rank Kabiru:
 * Poin soal = bobot hint × (nilai rubrik / 10), skala 0.00–5.00.
 * Contoh: nilai 8 dengan 1 hint -> 4 × 0.8 = 3.2.
 */
export function computePracticeQuestionPoint(
  rubricScore0To10: number,
  highestHintLevel: number,
  rulePointMap?: ReadonlyMap<MasteryLevel, number>,
): PracticeQuestionEvaluation {
  const clampedRubric = Number(
    Math.min(10, Math.max(0, Number.isFinite(rubricScore0To10) ? rubricScore0To10 : 0)).toFixed(2),
  );
  const clampedHint = clampPracticeHintLevel(highestHintLevel);
  const mastery = resolvePracticeMasteryFromHint(clampedHint);
  const hintWeight = resolvePracticeHintWeight(mastery, rulePointMap);
  const questionRankPoint = Number(
    Math.min(MAX_RANK_AVERAGE_POINT, Math.max(0, hintWeight * (clampedRubric / 10))).toFixed(2),
  );

  return {
    rubricScore: clampedRubric,
    highestHintLevel: clampedHint,
    mastery,
    hintWeight,
    questionRankPoint,
  };
}

/**
 * Rata-rata poin soal = total poin soal terbaik / jumlah soal yang dikerjakan (skala 0.00–5.00).
 * Menggunakan floor 2 desimal (+1e-9 epsilon) agar angka seperti 4.995 tidak salah dibulatkan ke 5.00 (Diamond).
 */
export function computePracticeAverageRankPoint(
  bestQuestionPoints: ReadonlyArray<number>,
): number {
  if (bestQuestionPoints.length === 0) return 0;
  const total = bestQuestionPoints.reduce((acc, pt) => {
    const safePt = Number.isFinite(pt)
      ? Math.min(MAX_RANK_AVERAGE_POINT, Math.max(0, pt))
      : 0;
    return acc + safePt;
  }, 0);
  const rawAvg = total / bestQuestionPoints.length;
  const clamped = Math.min(MAX_RANK_AVERAGE_POINT, Math.max(0, rawAvg));
  return Math.floor(clamped * 100 + 1e-9) / 100;
}

function extractStoredQuestionRankPoint(answer: unknown): number | null {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null;
  const practiceEval = (answer as Record<string, unknown>).practiceEvaluation;
  if (!practiceEval || typeof practiceEval !== 'object' || Array.isArray(practiceEval)) {
    return null;
  }
  const raw = (practiceEval as Record<string, unknown>).questionRankPoint;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= MAX_RANK_AVERAGE_POINT) {
    return raw;
  }
  return null;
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

  /**
   * Anti-Cheat Hint Tracking (OWASP A04):
   * Mencatat level hint tertinggi (1..3) yang pernah dibuka siswa untuk soal Practice tertentu.
   * Nilai current_hint_level terkunci permanen (monotonik naik: MAX(existing, level)).
   */
  async recordHintOpened(dto: {
    userId: string;
    testId: string;
    level: number;
  }): Promise<{ userId: string; testId: string; currentHintLevel: number }> {
    if (!dto?.userId || !dto?.testId) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId dan testId wajib diisi',
      });
    }

    if (!Number.isInteger(dto.level) || dto.level < 1 || dto.level > 3) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'Level hint harus bernilai 1, 2, atau 3',
      });
    }

    return this.prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const existing = await tx.progressTest.findUnique({
        where: {
          userId_testId: {
            userId: dto.userId,
            testId: dto.testId,
          },
        },
        select: { currentHintLevel: true },
      });

      const nextHintLevel = Math.max(existing?.currentHintLevel ?? 0, dto.level);

      await tx.progressTest.upsert({
        where: {
          userId_testId: {
            userId: dto.userId,
            testId: dto.testId,
          },
        },
        update: {
          currentHintLevel: nextHintLevel,
        },
        create: {
          userId: dto.userId,
          testId: dto.testId,
          bestScore: new Prisma.Decimal(0),
          bestMastery: MasteryLevel.NOVICE,
          attemptsCount: 0,
          wrongAttemptsCount: 0,
          currentHintLevel: nextHintLevel,
          status: ProgressStatus.IN_PROGRESS,
        },
      });

      return {
        userId: dto.userId,
        testId: dto.testId,
        currentHintLevel: nextHintLevel,
      };
    });
  }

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

    const rawCandidate =
      dto.rawScore !== undefined
        ? dto.rawScore
        : dto.score !== undefined
          ? dto.score
          : dto.rubricScore !== undefined
            ? dto.rubricScore * 10
            : undefined;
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
    const isPracticeRankMode = dto.eligibleForRank === true;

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

      // Hint tertinggi yang pernah dibuka untuk Practice terkunci permanen di server (MAX)
      const reportedHintLevel = isPracticeRankMode
        ? clampPracticeHintLevel(dto.highestHintLevel ?? dto.hintsUsed ?? 0)
        : Math.max(0, Math.trunc(dto.hintsUsed ?? 0));
      const effectiveHintLevel = isPracticeRankMode
        ? Math.max(prevProgress?.currentHintLevel ?? 0, reportedHintLevel)
        : reportedHintLevel;

      let rulePointMap: Map<MasteryLevel, number> | undefined;
      let practiceEval: PracticeQuestionEvaluation | null = null;

      if (isPracticeRankMode) {
        const masteryRules = await tx.masteryRule.findMany({
          select: { mastery: true, rankPoint: true },
        });
        rulePointMap = new Map<MasteryLevel, number>(
          masteryRules.map((r) => [r.mastery, Number(r.rankPoint)]),
        );
        const rubricScore =
          dto.rubricScore !== undefined && Number.isFinite(dto.rubricScore)
            ? dto.rubricScore
            : Number((normalized100 / 10).toFixed(2));
        practiceEval = computePracticeQuestionPoint(
          rubricScore,
          effectiveHintLevel,
          rulePointMap,
        );
      }

      // Practice SMA memakai pemetaan Hint -> Mastery (Yang dkk., 2024); Quiz/Game tetap berbasis skor
      const mastery = practiceEval
        ? practiceEval.mastery
        : resolveMasteryFromNormalizedScore(normalized100);

      // 1. Simpan Submission & Score ternormalisasi
      const submission = await tx.submission.create({
        data: {
          userId: dto.userId,
          testId: dto.testId,
          isCorrect: passed,
          hintsUsed: effectiveHintLevel,
          mastery,
          durationSeconds: dto.durationSeconds ?? 0,
          answer: {
            ...(dto.answers ?? {}),
            rawScore: clampedRaw,
            rawMax,
            unit: dto.unit ?? null,
            ...(practiceEval
              ? {
                  practiceEvaluation: {
                    rubricScore: practiceEval.rubricScore,
                    highestHintLevel: practiceEval.highestHintLevel,
                    hintWeight: practiceEval.hintWeight,
                    questionRankPoint: practiceEval.questionRankPoint,
                  },
                }
              : {}),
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
      const expSource =
        dto.sourceType === 'CASE_STUDY' ? ExpSource.CASE_STUDY : ExpSource.QUIZ;

      if (shouldAwardExp) {
        const rule = await tx.masteryRule.findUnique({ where: { mastery } });
        expEarned = rule ? rule.baseExp + (normalized100 === 100 ? rule.expBonus : 0) : 50;

        if (expEarned > 0) {
          await tx.expTransaction.create({
            data: {
              userId: dto.userId,
              amount: expEarned,
              sourceType: expSource,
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

      // 4. Update ProgressTest (bestScore & bestMastery tidak turun; currentHintLevel terkunci permanen naik)
      const bestScoreVal =
        prevProgress && Number(prevProgress.bestScore) > finalScore
          ? prevProgress.bestScore
          : new Prisma.Decimal(finalScore);
      const bestMasteryVal = pickBestMastery(prevProgress?.bestMastery, mastery);
      const nextAttemptsCount = (prevProgress?.attemptsCount ?? 0) + 1;
      const persistedHintLevel = isPracticeRankMode
        ? effectiveHintLevel
        : Math.max(prevProgress?.currentHintLevel ?? 0, 0);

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
          currentHintLevel: persistedHintLevel,
          attemptsCount: { increment: 1 },
          ...(passed ? {} : { wrongAttemptsCount: { increment: 1 } }),
          status:
            passed || prevProgress?.status === ProgressStatus.COMPLETED
              ? ProgressStatus.COMPLETED
              : ProgressStatus.FAILED,
          ...(shouldAwardExp ? { expAwardedAt: new Date() } : {}),
        },
        create: {
          userId: dto.userId,
          testId: dto.testId,
          bestScore: new Prisma.Decimal(finalScore),
          bestMastery: bestMasteryVal,
          currentHintLevel: persistedHintLevel,
          attemptsCount: 1,
          wrongAttemptsCount: passed ? 0 : 1,
          status: passed ? ProgressStatus.COMPLETED : ProgressStatus.FAILED,
          expAwardedAt: shouldAwardExp ? new Date() : null,
        },
      });

      // 5. Domain Rule: Perolehan Rank HANYA berlaku saat siswa SMA mengerjakan Practice (bukan Quiz/Game)
      //    Poin soal = bobot hint × (nilai rubrik / 10); retry mengambil poin terbaik (MAX) per soal.
      let updatedRank: GameSubmissionResultDto['rank'] = null;
      if (isPracticeRankMode && practiceEval) {
        const rankMenu = dto.rankMenu?.trim() || 'PRACTICE_SMA';
        const scopedPracticeIds = Array.from(
          new Set([...(dto.practiceTestIds ?? []), dto.testId].filter(Boolean)),
        );

        const practiceSubmissions = await tx.submission.findMany({
          where: {
            userId: dto.userId,
            testId: { in: scopedPracticeIds },
          },
          select: {
            testId: true,
            hintsUsed: true,
            answer: true,
            score: { select: { finalScore: true } },
          },
        });

        const bestPointByTestId = new Map<string, number>();
        for (const row of practiceSubmissions) {
          const storedPoint = extractStoredQuestionRankPoint(row.answer);
          const point =
            storedPoint !== null
              ? storedPoint
              : computePracticeQuestionPoint(
                  Number(row.score?.finalScore ?? 0) / 10,
                  row.hintsUsed ?? 0,
                  rulePointMap,
                ).questionRankPoint;

          const prevBest = bestPointByTestId.get(row.testId) ?? -1;
          if (point > prevBest) {
            bestPointByTestId.set(row.testId, point);
          }
        }

        // Pastikan submission saat ini selalu ikut terhitung meski di environment mock
        const currentTestBest = Math.max(
          bestPointByTestId.get(dto.testId) ?? 0,
          practiceEval.questionRankPoint,
        );
        bestPointByTestId.set(dto.testId, currentTestBest);

        const averagePoint = computePracticeAverageRankPoint(
          Array.from(bestPointByTestId.values()),
        );
        const canonicalTierName = resolveRankTierNameFromAverage(averagePoint);

        const matchedTier = await tx.rankTier.findFirst({
          where: {
            minAveragePoint: { lte: averagePoint },
            maxAveragePoint: { gte: averagePoint },
          },
          orderBy: { minAveragePoint: 'desc' },
        });

        if (matchedTier) {
          const isLegacyScale =
            matchedTier.maxAveragePoint !== undefined &&
            Number(matchedTier.maxAveragePoint) > MAX_RANK_AVERAGE_POINT;
          const resolvedTierName = isLegacyScale ? canonicalTierName : matchedTier.name;

          await tx.userRank.upsert({
            where: {
              userId_menu: {
                userId: dto.userId,
                menu: rankMenu,
              },
            },
            update: {
              averagePoint: new Prisma.Decimal(averagePoint),
              rankTierId: matchedTier.id,
            },
            create: {
              userId: dto.userId,
              menu: rankMenu,
              averagePoint: new Prisma.Decimal(averagePoint),
              rankTierId: matchedTier.id,
            },
          });

          updatedRank = {
            menu: rankMenu,
            averagePoint,
            tierName: resolvedTierName,
            questionRankPoint: practiceEval.questionRankPoint,
            bestQuestionRankPoint: currentTestBest,
            rubricScore: practiceEval.rubricScore,
            highestHintLevel: practiceEval.highestHintLevel,
            hintWeight: practiceEval.hintWeight,
          };
        }
      }

      // 6. Evaluasi Level User (sebelum vs sesudah pencairan EXP)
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
        rank: updatedRank,
      };
    });
  }

  async getCompletedTestIds(dto: {
    userId: string;
    testIds?: string[];
  }): Promise<{
    completedTestIds: string[];
    testBestScores: Record<string, number>;
  }> {
    if (!dto?.userId) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId wajib diisi',
      });
    }

    if (Array.isArray(dto.testIds) && dto.testIds.length === 0) {
      return { completedTestIds: [], testBestScores: {} };
    }

    const rows = await this.prisma.progressTest.findMany({
      where: {
        userId: dto.userId,
        ...(Array.isArray(dto.testIds) && dto.testIds.length > 0
          ? { testId: { in: dto.testIds } }
          : {}),
      },
      select: { testId: true, status: true, bestScore: true },
    });

    const completedTestIds: string[] = [];
    const testBestScores: Record<string, number> = {};

    for (const row of rows) {
      testBestScores[row.testId] = Number(row.bestScore ?? 0);
      if (row.status === ProgressStatus.COMPLETED) {
        completedTestIds.push(row.testId);
      }
    }

    return {
      completedTestIds,
      testBestScores,
    };
  }
}
