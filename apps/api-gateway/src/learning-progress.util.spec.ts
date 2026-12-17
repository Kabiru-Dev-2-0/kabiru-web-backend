import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeCurriculumProgress,
  gradeQuizSubmission,
  mergeChallengesWithProgress,
} from './learning-progress.util';
import type {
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

      // topic-1 selesai penuh (2/2 material selesai)
      assert.deepEqual(res.byTopic.get('topic-1'), { finished: 2, total: 2 });
      // topic-2 belum selesai karena mat-empty tidak punya test (1/2)
      assert.deepEqual(res.byTopic.get('topic-2'), { finished: 1, total: 2 });

      // sub-1: 1 dari 2 topic selesai
      assert.deepEqual(res.bySubject.get('sub-1'), { finished: 1, total: 2 });
    });

    it('tidak menganggap material selesai jika baru sebagian test COMPLETED', () => {
      const res = computeCurriculumProgress(progressMap, ['t1', 't3']);

      assert.deepEqual(res.byMaterial.get('mat-1'), { finished: 1, total: 2 });
      assert.deepEqual(res.byMaterial.get('mat-2'), { finished: 1, total: 1 });
      assert.deepEqual(res.byTopic.get('topic-1'), { finished: 1, total: 2 });
      assert.deepEqual(res.bySubject.get('sub-1'), { finished: 0, total: 2 });
    });
  });

  describe('mergeChallengesWithProgress', () => {
    it('menggabungkan katalog tantangan dengan record progress terbaru dan clamp persentase', () => {
      const merged = mergeChallengesWithProgress(
        [
          { id: 'ch-1', title: 'Streak 7 Hari', targetValue: 7 },
          { id: 'ch-2', title: 'Selesaikan 5 Tes', targetValue: 5 },
        ],
        [
          {
            challengeId: 'ch-1',
            currentValue: 10,
            bestValue: 10,
            periodStart: '2026-12-14T00:00:00.000Z',
          },
          // Record lebih lama diabaikan (records diasumsikan urut periodStart DESC)
          {
            challengeId: 'ch-1',
            currentValue: 2,
            bestValue: 2,
            periodStart: '2026-12-07T00:00:00.000Z',
          },
        ],
      );

      assert.equal(merged[0].progress.currentValue, 10);
      assert.equal(merged[0].progress.percentage, 100);
      assert.equal(merged[0].progress.isCompleted, true);

      assert.equal(merged[1].progress.currentValue, 0);
      assert.equal(merged[1].progress.percentage, 0);
      assert.equal(merged[1].progress.isCompleted, false);
    });
  });

  describe('gradeQuizSubmission', () => {
    const baseTest: TestForEvaluationInternalDto = {
      id: 'test-1',
      materialId: 'mat-1',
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
      const res = gradeQuizSubmission(baseTest, { rawScore: 8, rawMax: 10, unit: 'stars' });
      assert.equal(res.rawScore, 8);
      assert.equal(res.rawMax, 10);
      assert.equal(res.gradedServerSide, false);
    });
  });
});
