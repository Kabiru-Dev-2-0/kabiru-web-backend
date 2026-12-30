import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildChallengeUpdatesAfterQuiz,
  computeCurriculumProgress,
  evaluateBadgeAwardsAfterActivity,
  gradeQuizSubmission,
  mergeChallengesWithProgress,
  QuizGradingValidationError,
  resolveChallengePeriodStart,
} from './learning-progress.util';
import type {
  BadgeCatalogItemDto,
  ChallengeCatalogItemDto,
  CurriculumProgressMapResponseDto,
  TestForEvaluationInternalDto,
} from '@kabiru/contracts';

describe('learning-progress.util', () => {
  describe('computeCurriculumProgress', () => {
    const progressMap: CurriculumProgressMapResponseDto = {
      topics: [
        {
          id: 'topic-1',
          subjectId: 'sub-1',
          materials: [
            { id: 'mat-1', topicId: 'topic-1', testIds: ['t1', 't2'] },
            { id: 'mat-2', topicId: 'topic-1', testIds: ['t3'] },
          ],
        },
        {
          id: 'topic-2',
          subjectId: 'sub-1',
          materials: [
            { id: 'mat-3', topicId: 'topic-2', testIds: ['t4'] },
            // Edge case: material tanpa test tidak boleh otomatis dianggap selesai
            { id: 'mat-empty', topicId: 'topic-2', testIds: [] },
          ],
        },
      ],
      allTestIds: ['t1', 't2', 't3', 't4'],
    };

    it('menghitung progress bottom-up (Test -> Material -> Topic -> Subject) dengan akurat', () => {
      const res = computeCurriculumProgress(progressMap, ['t1', 't2', 't3', 't4']);

      assert.deepEqual(res.byMaterial.get('mat-1'), { finished: 2, total: 2 });
      assert.deepEqual(res.byMaterial.get('mat-2'), { finished: 1, total: 1 });
      assert.deepEqual(res.byMaterial.get('mat-3'), { finished: 1, total: 1 });
      assert.deepEqual(res.byMaterial.get('mat-empty'), { finished: 0, total: 0 });

      assert.deepEqual(res.byTopic.get('topic-1'), { finished: 2, total: 2 });
      assert.deepEqual(res.byTopic.get('topic-2'), { finished: 1, total: 2 });
      assert.deepEqual(res.bySubject.get('sub-1'), { finished: 1, total: 2 });
    });

    it('tidak menganggap material selesai jika baru sebagian test COMPLETED', () => {
      const res = computeCurriculumProgress(progressMap, ['t1', 't3']);

      assert.deepEqual(res.byMaterial.get('mat-1'), { finished: 1, total: 2 });
      assert.deepEqual(res.byMaterial.get('mat-2'), { finished: 1, total: 1 });
      assert.deepEqual(res.byTopic.get('topic-1'), { finished: 1, total: 2 });
      assert.deepEqual(res.bySubject.get('sub-1'), { finished: 0, total: 2 });
    });

    it('menganggap material selesai jika seluruh test dikerjakan dan rata-rata bestScore >= 70', () => {
      // t1=100, t2=50 -> rata-rata 75 >= 70 meski t2 belum COMPLETED
      const res = computeCurriculumProgress(progressMap, ['t1'], {
        t1: 100,
        t2: 50,
      });

      assert.deepEqual(res.byMaterial.get('mat-1'), { finished: 2, total: 2 });
      assert.deepEqual(res.byTopic.get('topic-1'), { finished: 1, total: 2 });
    });

    it('tidak menganggap material selesai jika rata-rata bestScore < 70 atau ada test belum dikerjakan', () => {
      const lowAvg = computeCurriculumProgress(progressMap, ['t1'], {
        t1: 100,
        t2: 20, // rata-rata 60 < 70
      });
      assert.deepEqual(lowAvg.byMaterial.get('mat-1'), { finished: 1, total: 2 });
      assert.deepEqual(lowAvg.byTopic.get('topic-1'), { finished: 0, total: 2 });

      const unattempted = computeCurriculumProgress(progressMap, ['t1'], {
        t1: 100, // t2 belum pernah dikerjakan
      });
      assert.deepEqual(unattempted.byMaterial.get('mat-1'), { finished: 1, total: 2 });
      assert.deepEqual(unattempted.byTopic.get('topic-1'), { finished: 0, total: 2 });
    });
  });

  describe('resolveChallengePeriodStart', () => {
    it('menghitung periodStart UTC secara konsisten untuk daily, weekly, monthly, dan permanent', () => {
      // Jumat 18 Des 2026 (Senin-nya adalah 14 Des 2026)
      const friday = new Date('2026-12-18T10:30:00.000Z');
      assert.equal(resolveChallengePeriodStart('daily', friday), '2026-12-18');
      assert.equal(resolveChallengePeriodStart('weekly', friday), '2026-12-14');
      assert.equal(resolveChallengePeriodStart('monthly', friday), '2026-12-01');
      assert.equal(resolveChallengePeriodStart('permanent', friday), '1970-01-01');

      // Minggu 20 Des 2026 tetap masuk minggu Senin 14 Des 2026
      const sunday = new Date('2026-12-20T23:59:59.000Z');
      assert.equal(resolveChallengePeriodStart('weekly', sunday), '2026-12-14');
    });
  });

  describe('mergeChallengesWithProgress', () => {
    const now = new Date('2026-12-18T10:00:00.000Z'); // Jumat (weekly period = 2026-12-14)

    const catalog: ChallengeCatalogItemDto[] = [
      {
        id: 'ch-streak',
        code: 'SMA_DAILY_STREAK',
        type: 'streak',
        educationLevelCode: 'SMA',
        title: 'Tantangan Streak',
        description: null,
        period: 'weekly',
        gameModuleVersionId: null,
        maxScore: null,
        isActive: true,
        tiers: [
          { id: 't-silver', tier: 'silver', threshold: 7, rewardExp: 150, badge: null },
          { id: 't-bronze', tier: 'bronze', threshold: 3, rewardExp: 50, badge: null },
        ],
      },
      {
        id: 'ch-daily',
        code: 'DAILY_QUIZ',
        type: 'test_count',
        educationLevelCode: 'SMA',
        title: 'Quiz Harian',
        description: null,
        period: 'daily',
        gameModuleVersionId: null,
        maxScore: null,
        isActive: true,
        tiers: [{ id: 't-gold-d', tier: 'gold', threshold: 2, rewardExp: 100, badge: null }],
      },
      {
        id: 'ch-topic',
        code: 'SMA_TOPIC_1_COMPLETION',
        type: 'topic_completion',
        educationLevelCode: 'SMA',
        title: 'Tamatkan Topik 1',
        description: null,
        period: 'permanent',
        gameModuleVersionId: null,
        maxScore: 100,
        isActive: true,
        tiers: [{ id: 't-gold', tier: 'gold', threshold: 1, rewardExp: 200, badge: null }],
      },
    ];

    it('menghitung targetValue, tiers[].isUnlocked, dan nextTier dari tiers[].threshold', () => {
      const merged = mergeChallengesWithProgress(
        catalog,
        [
          {
            challengeId: 'ch-streak',
            currentValue: 5,
            bestValue: 5,
            periodStart: '2026-12-14T00:00:00.000Z',
          },
          // Record kemarin untuk challenge daily -> HARUS diabaikan (reset ke 0 hari ini)
          {
            challengeId: 'ch-daily',
            currentValue: 2,
            bestValue: 2,
            periodStart: '2026-12-17T00:00:00.000Z',
          },
          // Record permanent dengan periodStart kapan pun -> tetap terbaca
          {
            challengeId: 'ch-topic',
            currentValue: 1,
            bestValue: 1,
            periodStart: '2026-12-01T00:00:00.000Z',
          },
        ],
        now,
      );

      // 1. Weekly streak: current=5 -> bronze(3) unlocked, silver(7) next target
      assert.equal(merged[0].progress.currentValue, 5);
      assert.equal(merged[0].progress.targetValue, 7);
      assert.equal(merged[0].progress.percentage, Math.round((5 / 7) * 100));
      assert.equal(merged[0].progress.isCompleted, false);
      assert.equal(merged[0].progress.currentTier, 'bronze');
      assert.deepEqual(merged[0].progress.nextTier, {
        tier: 'silver',
        threshold: 7,
        rewardExp: 150,
      });
      assert.equal(merged[0].progress.completedTiers, 1);
      assert.equal(merged[0].progress.totalTiers, 2);
      assert.equal(merged[0].tiers?.[0].tier, 'bronze');
      assert.equal(merged[0].tiers?.[0].isUnlocked, true);
      assert.equal(merged[0].tiers?.[1].tier, 'silver');
      assert.equal(merged[0].tiers?.[1].isUnlocked, false);

      // 2. Daily challenge: record kemarin tidak terbawa ke hari ini
      assert.equal(merged[1].progress.currentValue, 0);
      assert.equal(merged[1].progress.targetValue, 2);
      assert.equal(merged[1].progress.percentage, 0);
      assert.equal(merged[1].progress.isCompleted, false);
      assert.equal(merged[1].progress.currentTier, null);

      // 3. Permanent challenge: semua tier selesai
      assert.equal(merged[2].progress.currentValue, 1);
      assert.equal(merged[2].progress.targetValue, 1);
      assert.equal(merged[2].progress.percentage, 100);
      assert.equal(merged[2].progress.isCompleted, true);
      assert.equal(merged[2].progress.currentTier, 'gold');
      assert.equal(merged[2].progress.nextTier, null);
    });
  });

  describe('gradeQuizSubmission', () => {
    const baseTest: TestForEvaluationInternalDto = {
      id: 'test-1',
      materialId: 'mat-1',
      gameModuleVersionId: null,
      educationLevelCode: 'SMA',
      questionType: 'multiple_choice',
      points: 100,
      difficulty: 'medium',
      maxAttempts: 3,
      status: 'published',
      answerKey: { correctOptionId: 'B' },
      rubric: null,
      testCases: [],
    };

    it('menilai multiple_choice secara server-side (benar & salah)', () => {
      const ok = gradeQuizSubmission(baseTest, { answer: 'b' });
      assert.equal(ok.rawScore, 100);
      assert.equal(ok.gradedServerSide, true);

      const fail = gradeQuizSubmission(baseTest, { answer: 'A' });
      assert.equal(fail.rawScore, 0);
      assert.equal(fail.gradedServerSide, true);
    });

    it('menolak upaya anti-cheat bypass dengan mengirim score langsung pada soal non-Game Module', () => {
      assert.throws(
        () => gradeQuizSubmission(baseTest, { score: 100 }),
        QuizGradingValidationError,
      );

      // Jika client mengirim score: 100 sekaligus answer salah, server mengabaikan score client
      const res = gradeQuizSubmission(baseTest, { score: 100, answer: 'A' });
      assert.equal(res.rawScore, 0);
      assert.equal(res.gradedServerSide, true);
    });

    it('menilai multi_select tanpa peduli urutan dan sorting dengan urutan ketat', () => {
      const msTest: TestForEvaluationInternalDto = {
        ...baseTest,
        questionType: 'multi_select',
        answerKey: { correctOptionIds: ['A', 'C'] },
      };
      assert.equal(gradeQuizSubmission(msTest, { answer: ['C', 'A'] }).rawScore, 100);
      assert.equal(gradeQuizSubmission(msTest, { answer: ['A', 'B'] }).rawScore, 0);

      const sortTest: TestForEvaluationInternalDto = {
        ...baseTest,
        questionType: 'sorting',
        answerKey: { correctOrder: ['step1', 'step2', 'step3'] },
      };
      assert.equal(
        gradeQuizSubmission(sortTest, { answer: ['step1', 'step2', 'step3'] }).rawScore,
        100,
      );
      assert.equal(
        gradeQuizSubmission(sortTest, { answer: ['step2', 'step1', 'step3'] }).rawScore,
        0,
      );
    });

    it('meneruskan skor ternormalisasi untuk Quiz berbasis Game Module', () => {
      const gameTest: TestForEvaluationInternalDto = {
        ...baseTest,
        gameModuleVersionId: 'ver-game-1',
        answerKey: null,
      };
      const res = gradeQuizSubmission(gameTest, { rawScore: 8, rawMax: 10, unit: 'stars' });
      assert.equal(res.rawScore, 8);
      assert.equal(res.rawMax, 10);
      assert.equal(res.gradedServerSide, false);
    });
  });

  describe('buildChallengeUpdatesAfterQuiz', () => {
    const now = new Date('2026-12-18T10:00:00.000Z');
    const activeChallenges = [
      { id: 'c-streak', type: 'streak' as const, period: 'weekly', isActive: true },
      { id: 'c-count-daily', type: 'test_count' as const, period: 'daily', isActive: true },
      { id: 'c-count-perm', type: 'test_count' as const, period: 'permanent', isActive: true },
      { id: 'c-exp-weekly', type: 'total_exp' as const, period: 'weekly', isActive: true },
      { id: 'c-topic', type: 'topic_completion' as const, period: 'permanent', isActive: true },
    ];

    it('membangun update untuk semua tipe challenge saat kelulusan pertama menamatkan topik', () => {
      const updates = buildChallengeUpdatesAfterQuiz({
        activeChallenges,
        passed: true,
        isFirstCompletion: true,
        expEarned: 75,
        totalExp: 250,
        currentStreak: 4,
        isTopicCompletedNow: true,
        now,
      });

      assert.deepEqual(updates, [
        { challengeId: 'c-streak', periodStart: '2026-12-14', setValue: 4 },
        { challengeId: 'c-count-daily', periodStart: '2026-12-18', incrementValue: 1 },
        { challengeId: 'c-count-perm', periodStart: '1970-01-01', incrementValue: 1 },
        { challengeId: 'c-exp-weekly', periodStart: '2026-12-14', incrementValue: 75 },
        { challengeId: 'c-topic', periodStart: '1970-01-01', incrementValue: 1 },
      ]);
    });

    it('mencegah farming pada permanent test_count & topic_completion saat repeat submission', () => {
      const updates = buildChallengeUpdatesAfterQuiz({
        activeChallenges,
        passed: true,
        isFirstCompletion: false,
        expEarned: 0,
        totalExp: 250,
        currentStreak: 4,
        isTopicCompletedNow: true,
        now,
      });

      assert.deepEqual(updates, [
        { challengeId: 'c-streak', periodStart: '2026-12-14', setValue: 4 },
        { challengeId: 'c-count-daily', periodStart: '2026-12-18', incrementValue: 1 },
      ]);
    });

    it('melewati misi event yang belum dimulai atau sudah berakhir (startsAt / endsAt)', () => {
      const updates = buildChallengeUpdatesAfterQuiz({
        activeChallenges: [
          {
            id: 'c-future',
            type: 'test_count',
            period: 'event',
            isActive: true,
            startsAt: '2026-12-25T00:00:00.000Z',
            endsAt: '2026-12-31T23:59:59.000Z',
          },
          {
            id: 'c-expired',
            type: 'test_count',
            period: 'event',
            isActive: true,
            startsAt: '2026-12-01T00:00:00.000Z',
            endsAt: '2026-12-10T23:59:59.000Z',
          },
          {
            id: 'c-live',
            type: 'test_count',
            period: 'event',
            isActive: true,
            startsAt: '2026-12-15T00:00:00.000Z',
            endsAt: '2026-12-20T23:59:59.000Z',
          },
        ],
        passed: true,
        isFirstCompletion: true,
        expEarned: 50,
        totalExp: 200,
        currentStreak: 3,
        isTopicCompletedNow: false,
        now,
      });

      assert.equal(updates.length, 1);
      assert.equal(updates[0]?.challengeId, 'c-live');
    });
  });

  describe('evaluateBadgeAwardsAfterActivity', () => {
    const now = new Date('2026-12-18T10:00:00.000Z');

    it('memberikan badge hadiah tier misi + badge event otomatis (streak, rank SMA, test_count) dan memfilter jadwal/jenjang', () => {
      const tierBadge: BadgeCatalogItemDto = {
        id: 'badge-tier-gold',
        code: 'BADGE_EVENT_GOLD',
        name: 'Juara Event',
        description: null,
        criteria: { eventType: 'challenge_reward' },
        targetValue: null,
        iconAsset: null,
      };

      const activeChallenges: ChallengeCatalogItemDto[] = [
        {
          id: 'ch-1',
          code: 'MISI_PEKAN',
          type: 'test_count',
          educationLevelCode: 'SMA',
          title: 'Misi Pekan Coding',
          description: null,
          period: 'weekly',
          startsAt: '2026-12-15T00:00:00.000Z',
          endsAt: '2026-12-25T23:59:59.000Z',
          gameModuleVersionId: null,
          maxScore: null,
          isActive: true,
          tiers: [
            { id: 't-1', tier: 'gold', threshold: 3, rewardExp: 100, badge: tierBadge },
          ],
        },
      ];

      const badgeCatalog: BadgeCatalogItemDto[] = [
        tierBadge,
        {
          id: 'badge-streak-7',
          code: 'BADGE_STREAK_7',
          name: 'Rajin 7 Hari',
          description: null,
          criteria: { eventType: 'streak', educationLevel: null },
          targetValue: 7,
          iconAsset: null,
        },
        {
          id: 'badge-rank-emas',
          code: 'BADGE_RANK_EMAS',
          name: 'Master Practice SMA',
          description: null,
          criteria: { eventType: 'practice_rank', educationLevel: 'SMA', minRankTier: 'Emas' },
          targetValue: null,
          iconAsset: null,
        },
        {
          id: 'badge-expired',
          code: 'BADGE_EXPIRED',
          name: 'Event Lewat',
          description: null,
          criteria: {
            eventType: 'streak',
            startsAt: '2026-11-01T00:00:00.000Z',
            endsAt: '2026-11-30T23:59:59.000Z',
          },
          targetValue: 1,
          iconAsset: null,
        },
        {
          id: 'badge-quiz-10',
          code: 'BADGE_QUIZ_10',
          name: 'Selesaikan 10 Soal',
          description: null,
          criteria: { eventType: 'test_count', educationLevel: 'SMA' },
          targetValue: 10,
          iconAsset: null,
        },
      ];

      const res = evaluateBadgeAwardsAfterActivity({
        activeChallenges,
        updatedChallengeBestValues: new Map([['ch-1', 3]]),
        badgeCatalog,
        educationLevelCode: 'SMA',
        passed: true,
        isFirstCompletion: true,
        totalExp: 500,
        currentStreak: 7,
        isTopicCompletedNow: false,
        rankTierName: 'Platinum',
        now,
      });

      assert.deepEqual(
        res.directAwardBadgeIds.sort(),
        ['badge-rank-emas', 'badge-streak-7', 'badge-tier-gold'],
      );
      assert.deepEqual(res.progressUpdates, [
        { badgeId: 'badge-quiz-10', incrementValue: 1, targetValue: 10 },
      ]);
    });
  });
});
