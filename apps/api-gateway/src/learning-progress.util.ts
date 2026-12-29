import type {
  BadgeCatalogItemDto,
  ChallengeCatalogItemDto,
  ChallengeStudentProgressDto,
  ChallengeTierDto,
  ChallengeTierProgressDto,
  CurriculumProgressMapResponseDto,
  ProgressSummaryDto,
  SubmitQuizRequestDto,
  TestForEvaluationInternalDto,
} from '@kabiru/contracts';

export interface ComputedCurriculumProgress {
  byMaterial: Map<string, ProgressSummaryDto>;
  byTopic: Map<string, ProgressSummaryDto>;
  bySubject: Map<string, ProgressSummaryDto>;
}

/**
 * Menghitung hierarki progress siswa secara bottom-up berdasarkan ProgressTest:
 * 1. Material: finished = jumlah Test COMPLETED, total = total Test aktif.
 *    Material dianggap selesai bila:
 *    - semua test berstatus COMPLETED (total > 0 && finished === total), ATAU
 *    - semua test sudah pernah dikerjakan dan rata-rata bestScore >= passingAverageScore (default 70).
 * 2. Topic: finished = jumlah Material selesai, total = total Material published.
 *    Topic dianggap selesai bila total > 0 && finished === total.
 * 3. Subject: finished = jumlah Topic selesai, total = total Topic published.
 */
export function computeCurriculumProgress(
  progressMap: CurriculumProgressMapResponseDto,
  completedTestIds: Iterable<string>,
  testBestScores?: Readonly<Record<string, number>>,
  passingAverageScore = 70,
): ComputedCurriculumProgress {
  const completedSet = new Set(completedTestIds);
  const byMaterial = new Map<string, ProgressSummaryDto>();
  const byTopic = new Map<string, ProgressSummaryDto>();
  const bySubject = new Map<string, ProgressSummaryDto>();

  for (const topic of progressMap.topics) {
    let finishedMaterials = 0;
    const totalMaterials = topic.materials.length;

    for (const material of topic.materials) {
      const totalTests = material.testIds.length;
      let finishedTests = 0;
      let attemptedTests = 0;
      let scoreSum = 0;

      for (const testId of material.testIds) {
        const isCompleted = completedSet.has(testId);
        if (isCompleted) {
          finishedTests += 1;
        }
        if (testBestScores && Object.prototype.hasOwnProperty.call(testBestScores, testId)) {
          attemptedTests += 1;
          scoreSum += Number(testBestScores[testId] ?? 0);
        } else if (isCompleted) {
          attemptedTests += 1;
          scoreSum += 100;
        }
      }

      const avgScore = totalTests > 0 ? scoreSum / totalTests : 0;
      const isMaterialPassedByAverage =
        Boolean(testBestScores) &&
        totalTests > 0 &&
        attemptedTests === totalTests &&
        avgScore >= passingAverageScore;

      const isMaterialFinished =
        (totalTests > 0 && finishedTests === totalTests) || isMaterialPassedByAverage;

      byMaterial.set(material.id, {
        finished: isMaterialFinished ? totalTests : finishedTests,
        total: totalTests,
      });

      if (isMaterialFinished) {
        finishedMaterials += 1;
      }
    }

    byTopic.set(topic.id, {
      finished: finishedMaterials,
      total: totalMaterials,
    });

    const isTopicFinished = totalMaterials > 0 && finishedMaterials === totalMaterials;
    const prevSubject = bySubject.get(topic.subjectId) ?? { finished: 0, total: 0 };
    bySubject.set(topic.subjectId, {
      finished: prevSubject.finished + (isTopicFinished ? 1 : 0),
      total: prevSubject.total + 1,
    });
  }

  return { byMaterial, byTopic, bySubject };
}

export interface ProgressChallengeRecordLike {
  challengeId: string;
  currentValue: number;
  bestValue: number;
  periodStart: string | Date;
  updatedAt?: string | Date;
}

export type ChallengeMergeInput = {
  id: string;
  period?: string | null;
  maxScore?: number | null;
  targetValue?: number | null;
  tiers?: ChallengeTierDto[];
};

function toUtcDateKey(date: Date | string): string {
  return new Date(date).toISOString().slice(0, 10);
}

/**
 * Menghitung kunci tanggal `periodStart` (format YYYY-MM-DD UTC) untuk challenge periodik
 * maupun permanen agar konsisten saat membaca (`GET /learning/challenges`) dan menulis
 * (`progress.challenge.update`).
 */
export function resolveChallengePeriodStart(
  period: string | null | undefined,
  now: Date = new Date(),
): string {
  const normalized = (period ?? 'permanent').trim().toLowerCase();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();

  if (normalized === 'daily') {
    return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
  }

  if (normalized === 'weekly') {
    // ISO week: mulai hari Senin (UTC)
    const utcDay = now.getUTCDay(); // 0=Min, 1=Sen, ..., 6=Sab
    const daysSinceMonday = utcDay === 0 ? 6 : utcDay - 1;
    return new Date(Date.UTC(year, month, day - daysSinceMonday)).toISOString().slice(0, 10);
  }

  if (normalized === 'monthly') {
    return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  }

  return '1970-01-01';
}

function isPeriodicChallenge(period: string | null | undefined): boolean {
  const normalized = (period ?? 'permanent').trim().toLowerCase();
  return normalized === 'daily' || normalized === 'weekly' || normalized === 'monthly';
}

/**
 * Menggabungkan katalog Challenge (dari learning-service) dengan record ProgressChallenge
 * (dari progress-service), termasuk:
 * - Filter periode aktif (daily/weekly/monthly otomatis reset 0 pada periode baru).
 * - Kalkulasi target & tahapan dari `tiers[].threshold` (bronze -> silver -> gold).
 */
export function mergeChallengesWithProgress<T extends ChallengeMergeInput>(
  challenges: T[],
  records: ProgressChallengeRecordLike[],
  now: Date = new Date(),
): Array<
  Omit<T, 'tiers'> & {
    tiers?: ChallengeTierProgressDto[];
    progress: ChallengeStudentProgressDto;
  }
> {
  const recordsByChallenge = new Map<string, ProgressChallengeRecordLike[]>();
  for (const rec of records) {
    const list = recordsByChallenge.get(rec.challengeId) ?? [];
    list.push(rec);
    recordsByChallenge.set(rec.challengeId, list);
  }

  return challenges.map((challenge) => {
    const candidateRecords = recordsByChallenge.get(challenge.id) ?? [];
    let activeRec: ProgressChallengeRecordLike | undefined;

    if (isPeriodicChallenge(challenge.period)) {
      const expectedPeriodKey = resolveChallengePeriodStart(challenge.period, now);
      activeRec = candidateRecords.find(
        (rec) => toUtcDateKey(rec.periodStart) === expectedPeriodKey,
      );
    } else {
      // Permanent: records sudah diurutkan periodStart DESC; ambil yang terbaru
      activeRec = candidateRecords[0];
    }

    const currentValue = activeRec ? Math.max(0, Number(activeRec.currentValue ?? 0)) : 0;
    const bestValue = activeRec ? Math.max(0, Number(activeRec.bestValue ?? 0)) : 0;

    const sortedTiers = [...(challenge.tiers ?? [])].sort((a, b) => a.threshold - b.threshold);
    const tiersWithStatus: ChallengeTierProgressDto[] | undefined = challenge.tiers
      ? sortedTiers.map((t) => ({
          ...t,
          isUnlocked: currentValue >= t.threshold,
        }))
      : undefined;

    const unlockedTiers = (tiersWithStatus ?? []).filter((t) => t.isUnlocked);
    const nextLockedTier = (tiersWithStatus ?? []).find((t) => !t.isUnlocked) ?? null;

    const totalTiers = sortedTiers.length;
    const completedTiers = unlockedTiers.length;
    const currentTier =
      unlockedTiers.length > 0 ? unlockedTiers[unlockedTiers.length - 1].tier : null;
    const nextTier = nextLockedTier
      ? {
          tier: nextLockedTier.tier,
          threshold: nextLockedTier.threshold,
          rewardExp: nextLockedTier.rewardExp,
        }
      : null;

    let targetValue = 1;
    if (sortedTiers.length > 0) {
      targetValue = Math.max(
        1,
        nextLockedTier
          ? nextLockedTier.threshold
          : sortedTiers[sortedTiers.length - 1].threshold,
      );
    } else if (typeof challenge.targetValue === 'number' && challenge.targetValue > 0) {
      targetValue = challenge.targetValue;
    } else if (typeof challenge.maxScore === 'number' && challenge.maxScore > 0) {
      targetValue = challenge.maxScore;
    }

    const percentage =
      targetValue > 0 ? Math.min(100, Math.round((currentValue / targetValue) * 100)) : 0;
    const isCompleted =
      totalTiers > 0 ? completedTiers === totalTiers : currentValue >= targetValue;

    return {
      ...challenge,
      ...(tiersWithStatus !== undefined ? { tiers: tiersWithStatus } : {}),
      progress: {
        currentValue,
        bestValue,
        targetValue,
        percentage,
        isCompleted,
        currentTier,
        nextTier,
        completedTiers,
        totalTiers,
        periodStart: activeRec?.periodStart
          ? new Date(activeRec.periodStart).toISOString()
          : null,
        updatedAt: activeRec?.updatedAt ? new Date(activeRec.updatedAt).toISOString() : null,
      },
    };
  });
}

export interface ChallengeUpdateCommand {
  challengeId: string;
  periodStart: string;
  incrementValue?: number;
  setValue?: number;
}

export interface QuizChallengeSyncContext {
  activeChallenges: Pick<
    ChallengeCatalogItemDto,
    'id' | 'type' | 'period' | 'isActive' | 'startsAt' | 'endsAt'
  >[];
  passed: boolean;
  isFirstCompletion: boolean;
  expEarned: number;
  totalExp: number | string;
  currentStreak: number;
  isTopicCompletedNow: boolean;
  now?: Date;
}

/**
 * Memeriksa apakah waktu saat ini berada dalam rentang event [startsAt, endsAt] (inklusif).
 */
export function isWithinEventWindow(
  startsAt?: string | Date | null,
  endsAt?: string | Date | null,
  now: Date = new Date(),
): boolean {
  const nowMs = now.getTime();
  if (startsAt) {
    const startMs = new Date(startsAt).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (endsAt) {
    const endMs = new Date(endsAt).getTime();
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

/**
 * Menurunkan daftar perintah update `ProgressChallenge` pasca-submit quiz secara deterministik
 * (pure function) untuk seluruh tipe challenge: `streak`, `test_count`, `total_exp`, `topic_completion`.
 */
export function buildChallengeUpdatesAfterQuiz(
  ctx: QuizChallengeSyncContext,
): ChallengeUpdateCommand[] {
  const now = ctx.now ?? new Date();
  const updates: ChallengeUpdateCommand[] = [];

  for (const ch of ctx.activeChallenges) {
    if (!ch.isActive) continue;
    if (!isWithinEventWindow(ch.startsAt, ch.endsAt, now)) continue;

    const periodStart = resolveChallengePeriodStart(ch.period, now);
    const periodic = isPeriodicChallenge(ch.period);

    switch (ch.type) {
      case 'streak': {
        if (ctx.currentStreak > 0) {
          updates.push({
            challengeId: ch.id,
            periodStart,
            setValue: ctx.currentStreak,
          });
        }
        break;
      }
      case 'test_count': {
        // Challenge permanen hanya bertambah saat kelulusan pertama (anti-farming);
        // challenge periodik (daily/weekly/monthly) bertambah tiap quiz lulus.
        if (ctx.passed && (periodic || ctx.isFirstCompletion)) {
          updates.push({
            challengeId: ch.id,
            periodStart,
            incrementValue: 1,
          });
        }
        break;
      }
      case 'total_exp': {
        if (periodic) {
          if (ctx.expEarned > 0) {
            updates.push({
              challengeId: ch.id,
              periodStart,
              incrementValue: ctx.expEarned,
            });
          }
        } else {
          const totalExpNum = Number(ctx.totalExp);
          if (Number.isFinite(totalExpNum) && totalExpNum > 0) {
            updates.push({
              challengeId: ch.id,
              periodStart,
              setValue: totalExpNum,
            });
          }
        }
        break;
      }
      case 'topic_completion': {
        if (ctx.passed && ctx.isFirstCompletion && ctx.isTopicCompletedNow) {
          updates.push({
            challengeId: ch.id,
            periodStart,
            incrementValue: 1,
          });
        }
        break;
      }
    }
  }

  return updates;
}

const RANK_TIER_ORDER: Record<string, number> = {
  perunggu: 1,
  perak: 2,
  emas: 3,
  platinum: 4,
  diamond: 5,
};

export interface BadgeAutoAwardEvaluation {
  directAwardBadgeIds: string[];
  progressUpdates: Array<{
    badgeId: string;
    incrementValue: number;
    targetValue: number;
  }>;
}

/**
 * Mengevaluasi badge yang layak langsung dianugerahkan atau ditambah progress-nya pasca aktivitas belajar:
 * 1) Hadiah Tier Misi/Side Quest (ChallengeTier.badgeId ketika bestValue >= threshold).
 * 2) Badge berbasis Event Otomatis (Badge.criteria.eventType + targetValue + rentang waktu event).
 */
export function evaluateBadgeAwardsAfterActivity(ctx: {
  activeChallenges: ChallengeCatalogItemDto[];
  updatedChallengeBestValues: ReadonlyMap<string, number>;
  badgeCatalog: BadgeCatalogItemDto[];
  educationLevelCode: string;
  passed: boolean;
  isFirstCompletion: boolean;
  totalExp: number | string;
  currentStreak: number;
  isTopicCompletedNow: boolean;
  rankTierName?: string | null;
  now?: Date;
}): BadgeAutoAwardEvaluation {
  const now = ctx.now ?? new Date();
  const directAwardSet = new Set<string>();
  const progressUpdates: BadgeAutoAwardEvaluation['progressUpdates'] = [];

  // 1. Hadiah Badge dari Misi / Side Quest yang tier-nya baru tercapai
  for (const ch of ctx.activeChallenges) {
    if (!ch.isActive) continue;
    if (!isWithinEventWindow(ch.startsAt, ch.endsAt, now)) continue;
    const bestVal = ctx.updatedChallengeBestValues.get(ch.id);
    if (bestVal === undefined) continue;

    for (const tier of ch.tiers ?? []) {
      if (bestVal >= tier.threshold && tier.badge?.id) {
        directAwardSet.add(tier.badge.id);
      }
    }
  }

  // 2. Badge berbasis Event Whitelist pada Badge.criteria
  const totalExpNum = Number(ctx.totalExp);
  const currentRankOrder = ctx.rankTierName
    ? (RANK_TIER_ORDER[ctx.rankTierName.trim().toLowerCase()] ?? 0)
    : 0;

  for (const badge of ctx.badgeCatalog) {
    const criteria = badge.criteria as Record<string, unknown> | null;
    if (!criteria || typeof criteria.eventType !== 'string') continue;

    const eventType = criteria.eventType;
    if (eventType === 'challenge_reward') continue;

    const reqLevel =
      typeof criteria.educationLevel === 'string' && criteria.educationLevel.trim()
        ? criteria.educationLevel.trim().toUpperCase()
        : null;
    if (reqLevel && reqLevel !== ctx.educationLevelCode.toUpperCase()) continue;

    const startsAt = typeof criteria.startsAt === 'string' ? criteria.startsAt : null;
    const endsAt = typeof criteria.endsAt === 'string' ? criteria.endsAt : null;
    if (!isWithinEventWindow(startsAt, endsAt, now)) continue;

    const targetValue =
      typeof badge.targetValue === 'number' && badge.targetValue > 0 ? badge.targetValue : 1;

    switch (eventType) {
      case 'streak': {
        if (ctx.currentStreak >= targetValue) {
          directAwardSet.add(badge.id);
        }
        break;
      }
      case 'total_exp': {
        if (Number.isFinite(totalExpNum) && totalExpNum >= targetValue) {
          directAwardSet.add(badge.id);
        }
        break;
      }
      case 'test_count': {
        if (ctx.passed && ctx.isFirstCompletion) {
          progressUpdates.push({
            badgeId: badge.id,
            incrementValue: 1,
            targetValue,
          });
        }
        break;
      }
      case 'topic_completion': {
        if (ctx.passed && ctx.isFirstCompletion && ctx.isTopicCompletedNow) {
          progressUpdates.push({
            badgeId: badge.id,
            incrementValue: 1,
            targetValue,
          });
        }
        break;
      }
      case 'practice_rank': {
        if (ctx.educationLevelCode.toUpperCase() !== 'SMA') break;
        const minTierRaw =
          typeof criteria.minRankTier === 'string'
            ? criteria.minRankTier.trim().toLowerCase()
            : '';
        const requiredOrder = RANK_TIER_ORDER[minTierRaw] ?? 0;
        if (requiredOrder > 0 && currentRankOrder >= requiredOrder) {
          directAwardSet.add(badge.id);
        }
        break;
      }
    }
  }

  return {
    directAwardBadgeIds: Array.from(directAwardSet),
    progressUpdates,
  };
}

function normalizeScalar(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return value.trim().toLowerCase();
  return JSON.stringify(value ?? '');
}

function toStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.map((item) => normalizeScalar(item));
}

export class QuizGradingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuizGradingValidationError';
  }
}

export interface GradedQuizPayload {
  rawScore: number;
  rawMax: number;
  maxScore: number;
  unit: string;
  gradedServerSide: boolean;
}

function extractExpectedAnswer(answerKey: Record<string, unknown> | null | undefined): unknown {
  if (!answerKey) return undefined;
  return (
    answerKey.correctOptionId ??
    answerKey.correctOptionIds ??
    answerKey.correctOrder ??
    answerKey.correctAnswer ??
    answerKey.expected ??
    answerKey.answer ??
    answerKey.acceptedAnswers ??
    answerKey.mapping
  );
}

/**
 * Menilai jawaban quiz di sisi server (anti-cheat) menggunakan answerKey dari learning-service,
 * atau meneruskan skor ternormalisasi HANYA jika soal berupa Game Module (`gameModuleVersionId`)
 * atau tidak memiliki kunci jawaban server-side (`answerKey`).
 */
export function gradeQuizSubmission(
  testEval: TestForEvaluationInternalDto,
  body: SubmitQuizRequestDto,
): GradedQuizPayload {
  const maxScore = testEval.points > 0 ? testEval.points : 100;
  const expected = extractExpectedAnswer(testEval.answerKey);
  const canUseClientScore = Boolean(testEval.gameModuleVersionId) || expected === undefined;
  const hasSubmittedAnswer = body.answer !== undefined || body.answers !== undefined;

  // 1. Jalur skor langsung (HANYA untuk Quiz berbasis Game Module atau soal tanpa answerKey)
  if (body.rawScore !== undefined || body.score !== undefined) {
    if (canUseClientScore) {
      const rawScore = Number(body.rawScore ?? body.score ?? 0);
      const rawMax = Number(body.rawMax ?? maxScore);
      return {
        rawScore: Number.isFinite(rawScore) ? rawScore : 0,
        rawMax: Number.isFinite(rawMax) && rawMax > 0 ? rawMax : maxScore,
        maxScore,
        unit: body.unit ?? 'points',
        gradedServerSide: false,
      };
    }

    // Proteksi OWASP A04 (Anti-Cheat): tolak upaya mem-bypass server-side grading
    if (!hasSubmittedAnswer) {
      throw new QuizGradingValidationError(
        'Soal ini dinilai otomatis di server. Wajib menyertakan field answer atau answers, bukan skor langsung.',
      );
    }
  }

  // 2. Server-side grading dari answerKey
  const submitted =
    body.answer !== undefined
      ? body.answer
      : body.answers !== undefined
        ? body.answers
        : undefined;

  if (submitted === undefined) {
    return {
      rawScore: 0,
      rawMax: maxScore,
      maxScore,
      unit: 'points',
      gradedServerSide: true,
    };
  }

  if (expected === undefined) {
    // Fallback aman bila soal belum memiliki kunci jawaban eksplisit
    return {
      rawScore: 0,
      rawMax: maxScore,
      maxScore,
      unit: 'points',
      gradedServerSide: true,
    };
  }

  let isCorrect = false;
  const qType = testEval.questionType;

  if (qType === 'multi_select' || qType === 'checkbox') {
    const expArr = toStringArray(expected);
    const subArr = toStringArray(submitted);
    if (expArr && subArr && expArr.length === subArr.length) {
      const expSet = new Set(expArr);
      isCorrect = subArr.every((v) => expSet.has(v));
    }
  } else if (qType === 'sorting') {
    const expArr = toStringArray(expected);
    const subArr = toStringArray(submitted);
    if (expArr && subArr && expArr.length === subArr.length) {
      isCorrect = expArr.every((v, idx) => v === subArr[idx]);
    }
  } else if (qType === 'fill_blank' && Array.isArray(expected)) {
    const accepted = toStringArray(expected) ?? [];
    isCorrect = accepted.includes(normalizeScalar(submitted));
  } else if (
    qType === 'drag_drop' &&
    typeof expected === 'object' &&
    expected !== null &&
    !Array.isArray(expected) &&
    typeof submitted === 'object' &&
    submitted !== null &&
    !Array.isArray(submitted)
  ) {
    const expEntries = Object.entries(expected as Record<string, unknown>);
    const subObj = submitted as Record<string, unknown>;
    isCorrect =
      expEntries.length > 0 &&
      expEntries.every(([k, v]) => normalizeScalar(subObj[k]) === normalizeScalar(v));
  } else {
    isCorrect = normalizeScalar(submitted) === normalizeScalar(expected);
  }

  return {
    rawScore: isCorrect ? maxScore : 0,
    rawMax: maxScore,
    maxScore,
    unit: 'points',
    gradedServerSide: true,
  };
}
