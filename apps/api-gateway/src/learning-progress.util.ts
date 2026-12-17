import type {
  ChallengeStudentProgressDto,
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
 * Menghitung hierarki progress siswa secara bottom-up berdasarkan ProgressTest (status = COMPLETED):
 * 1. Material: finished = jumlah Test COMPLETED, total = total Test aktif.
 *    Material dianggap selesai bila total > 0 && finished === total.
 * 2. Topic: finished = jumlah Material selesai, total = total Material published.
 *    Topic dianggap selesai bila total > 0 && finished === total.
 * 3. Subject: finished = jumlah Topic selesai, total = total Topic published.
 */
export function computeCurriculumProgress(
  progressMap: CurriculumProgressMapResponseDto,
  completedTestIds: Iterable<string>,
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
      for (const testId of material.testIds) {
        if (completedSet.has(testId)) {
          finishedTests += 1;
        }
      }

      byMaterial.set(material.id, {
        finished: finishedTests,
        total: totalTests,
      });

      if (totalTests > 0 && finishedTests === totalTests) {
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

export function mergeChallengesWithProgress<
  T extends { id: string; targetValue: number },
>(
  challenges: T[],
  records: ProgressChallengeRecordLike[],
): Array<T & { progress: ChallengeStudentProgressDto }> {
  // Records dari progress-service sudah diurutkan periodStart DESC; ambil record terbaru per challengeId.
  const latestByChallenge = new Map<string, ProgressChallengeRecordLike>();
  for (const rec of records) {
    if (!latestByChallenge.has(rec.challengeId)) {
      latestByChallenge.set(rec.challengeId, rec);
    }
  }

  return challenges.map((challenge) => {
    const rec = latestByChallenge.get(challenge.id);
    const targetValue = Math.max(0, Number(challenge.targetValue ?? 0));
    const currentValue = rec ? Math.max(0, Number(rec.currentValue ?? 0)) : 0;
    const bestValue = rec ? Math.max(0, Number(rec.bestValue ?? 0)) : 0;
    const percentage =
      targetValue > 0
        ? Math.min(100, Math.round((currentValue / targetValue) * 100))
        : 0;
    const isCompleted = targetValue > 0 && currentValue >= targetValue;

    return {
      ...challenge,
      progress: {
        currentValue,
        bestValue,
        targetValue,
        percentage,
        isCompleted,
        periodStart: rec?.periodStart
          ? new Date(rec.periodStart).toISOString()
          : null,
        updatedAt: rec?.updatedAt ? new Date(rec.updatedAt).toISOString() : null,
      },
    };
  });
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

export interface GradedQuizPayload {
  rawScore: number;
  rawMax: number;
  maxScore: number;
  unit: string;
  gradedServerSide: boolean;
}

/**
 * Menilai jawaban quiz di sisi server (anti-cheat) menggunakan answerKey dari learning-service,
 * atau meneruskan skor ternormalisasi jika quiz berupa Game Module interaktif.
 */
export function gradeQuizSubmission(
  testEval: TestForEvaluationInternalDto,
  body: SubmitQuizRequestDto,
): GradedQuizPayload {
  const maxScore = testEval.points > 0 ? testEval.points : 100;

  // 1. Jalur skor langsung (untuk Quiz berbasis Game Module interaktif)
  if (body.rawScore !== undefined || body.score !== undefined) {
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

  // 2. Server-side grading dari answerKey
  const key = testEval.answerKey ?? {};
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

  const expected =
    key.correctOptionId ??
    key.correctOptionIds ??
    key.correctOrder ??
    key.correctAnswer ??
    key.expected ??
    key.answer ??
    key.acceptedAnswers ??
    key.mapping;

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
