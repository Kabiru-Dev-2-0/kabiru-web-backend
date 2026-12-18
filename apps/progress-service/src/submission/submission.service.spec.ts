import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ExpSource, MasteryLevel, Prisma, ProgressStatus } from '.prisma/progress-client';
import type { PrismaService } from '../prisma/prisma.service';
import {
  computeNextStreak,
  pickBestMastery,
  SubmissionService,
} from './submission.service';

describe('SubmissionService (v1.1.0)', () => {
  it('FR-35 & FR-33: menormalisasi skor bintang (12 dari 15 -> 80.00) dan mencairkan EXP pada kelulusan pertama', async () => {
    let createdExpTx: Record<string, unknown> | null = null;
    let savedSubmissionAnswer: Record<string, unknown> | null = null;

    const prismaMock = {
      $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          submission: {
            create: async (args: { data: { answer: Record<string, unknown> } }) => {
              savedSubmissionAnswer = args.data.answer;
              return { id: 'sub-star-1' };
            },
          },
          progressTest: {
            findUnique: async () => null,
            upsert: async () => ({}),
          },
          masteryRule: {
            findUnique: async () => ({
              id: 'rule-adv',
              mastery: MasteryLevel.ADVANCE,
              baseExp: 100,
              expBonus: 25,
              rankPoint: 20,
            }),
          },
          expTransaction: {
            create: async (args: { data: Record<string, unknown> }) => {
              createdExpTx = args.data;
              return { id: 'exp-1', ...args.data };
            },
          },
          userStat: {
            findUnique: async () => ({
              userId: 'student-1',
              totalExp: BigInt(50),
              currentStreak: 0,
              longestStreak: 0,
              lastActivityDate: null,
              streakFreezeCount: 0,
            }),
            upsert: async () => ({
              userId: 'student-1',
              totalExp: BigInt(150),
              currentStreak: 1,
              longestStreak: 1,
            }),
          },
          dailyActivity: {
            upsert: async () => ({}),
          },
          level: {
            findMany: async () => [
              { id: 'lvl-1', name: 'Pemula', minExp: 0 },
              { id: 'lvl-2', name: 'Penjelajah', minExp: 100 },
            ],
          },
        }),
    } as unknown as PrismaService;

    const service = new SubmissionService(prismaMock);
    const res = await service.submitGameTest({
      userId: 'student-1',
      testId: '11111111-1111-4111-8111-111111111401',
      maxScore: 100,
      rawScore: 12,
      rawMax: 15,
      unit: 'stars',
      durationSeconds: 45,
      answers: { perQuestionStars: [3, 2, 3, 1, 3] },
    });

    assert.equal(res.finalScore, 80);
    assert.equal(res.rawScore, 12);
    assert.equal(res.rawMax, 15);
    assert.equal(res.passed, true);
    assert.equal(res.mastery, MasteryLevel.ADVANCE);
    assert.equal(res.expEarned, 100);
    assert.equal(res.leveledUp, true);
    assert.equal(res.isFirstCompletion, true);
    assert.equal(res.currentStreak, 1);
    assert.equal(createdExpTx?.sourceType, ExpSource.QUIZ);
    assert.equal(savedSubmissionAnswer?.unit, 'stars');
  });

  it('FR-34: mencegah farming EXP (expEarned = 0) saat siswa mengulang kuis yang sudah pernah mencairkan EXP', async () => {
    let expTxCreated = false;

    const prismaMock = {
      $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          submission: {
            create: async () => ({ id: 'sub-repeat-2' }),
          },
          progressTest: {
            findUnique: async () => ({
              userId: 'student-1',
              testId: 'test-1',
              bestScore: 80,
              bestMastery: MasteryLevel.ADVANCE,
              attemptsCount: 1,
              status: ProgressStatus.COMPLETED,
              expAwardedAt: new Date('2026-11-28T05:00:00Z'),
            }),
            upsert: async () => ({}),
          },
          expTransaction: {
            create: async () => {
              expTxCreated = true;
              return {};
            },
          },
          userStat: {
            findUnique: async () => ({
              userId: 'student-1',
              totalExp: BigInt(150),
              currentStreak: 2,
              longestStreak: 2,
              lastActivityDate: new Date('2026-12-17T00:00:00Z'),
              streakFreezeCount: 0,
            }),
            upsert: async () => ({
              userId: 'student-1',
              totalExp: BigInt(150),
              currentStreak: 3,
              longestStreak: 3,
            }),
          },
          dailyActivity: {
            upsert: async () => ({}),
          },
          level: {
            findMany: async () => [{ id: 'lvl-2', name: 'Penjelajah', minExp: 100 }],
          },
        }),
    } as unknown as PrismaService;

    const service = new SubmissionService(prismaMock);
    const res = await service.submitGameTest({
      userId: 'student-1',
      testId: 'test-1',
      rawScore: 15,
      rawMax: 15,
      unit: 'stars',
    });

    assert.equal(res.finalScore, 100);
    assert.equal(res.expEarned, 0);
    assert.equal(res.isFirstCompletion, false);
    assert.equal(expTxCreated, false);
  });

  it('OWASP Input Validation: menolak rawMax <= 0 dan men-clamp rawScore yang melebihi rawMax ke batas maksimal', async () => {
    const prismaMock = {
      $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          submission: { create: async () => ({ id: 'sub-clamp' }) },
          progressTest: {
            findUnique: async () => ({
              expAwardedAt: new Date(),
              bestScore: 100,
              bestMastery: MasteryLevel.EXPERT,
              attemptsCount: 1,
              status: ProgressStatus.COMPLETED,
            }),
            upsert: async () => ({}),
          },
          userStat: {
            findUnique: async () => ({
              userId: 'student-1',
              totalExp: BigInt(100),
              currentStreak: 1,
              longestStreak: 1,
              lastActivityDate: new Date(),
              streakFreezeCount: 0,
            }),
            upsert: async () => ({
              userId: 'student-1',
              totalExp: BigInt(100),
              currentStreak: 1,
              longestStreak: 1,
            }),
          },
          dailyActivity: { upsert: async () => ({}) },
          level: { findMany: async () => [] },
        }),
    } as unknown as PrismaService;

    const service = new SubmissionService(prismaMock);

    await assert.rejects(async () => {
      await service.submitGameTest({
        userId: 'student-1',
        testId: 'test-1',
        rawScore: 5,
        rawMax: 0,
      });
    });

    const clamped = await service.submitGameTest({
      userId: 'student-1',
      testId: 'test-1',
      maxScore: 100,
      rawScore: 9999,
      rawMax: 15,
    });

    assert.equal(clamped.rawScore, 15);
    assert.equal(clamped.finalScore, 100);
  });

  it('pickBestMastery: tidak pernah menurunkan bestMastery saat percobaan ulang mendapat skor lebih rendah', () => {
    assert.equal(pickBestMastery(MasteryLevel.EXPERT, MasteryLevel.NOVICE), MasteryLevel.EXPERT);
    assert.equal(
      pickBestMastery(MasteryLevel.COMPETENT, MasteryLevel.BEGINNER),
      MasteryLevel.COMPETENT,
    );
    assert.equal(pickBestMastery(MasteryLevel.BEGINNER, MasteryLevel.ADVANCE), MasteryLevel.ADVANCE);
    assert.equal(pickBestMastery(undefined, MasteryLevel.BEGINNER), MasteryLevel.BEGINNER);
  });

  it('computeNextStreak: menghitung inisialisasi, hari berurutan, hari sama, streak freeze, dan reset', () => {
    const day1 = new Date('2026-12-17T00:00:00.000Z');
    const day2 = new Date('2026-12-18T00:00:00.000Z');
    const day4 = new Date('2026-12-20T00:00:00.000Z');

    assert.equal(computeNextStreak(null, day2).currentStreak, 1);

    const consecutive = computeNextStreak(
      { currentStreak: 3, longestStreak: 3, lastActivityDate: day1, streakFreezeCount: 0 },
      day2,
    );
    assert.equal(consecutive.currentStreak, 4);
    assert.equal(consecutive.longestStreak, 4);

    const sameDay = computeNextStreak(
      { currentStreak: 4, longestStreak: 4, lastActivityDate: day2, streakFreezeCount: 0 },
      day2,
    );
    assert.equal(sameDay.currentStreak, 4);

    const withFreeze = computeNextStreak(
      { currentStreak: 5, longestStreak: 5, lastActivityDate: day1, streakFreezeCount: 2 },
      day4,
    );
    assert.equal(withFreeze.currentStreak, 5);
    assert.equal(withFreeze.streakFreezeCount, 1);
    assert.equal(withFreeze.freezeUsed, true);

    const noFreeze = computeNextStreak(
      { currentStreak: 5, longestStreak: 5, lastActivityDate: day1, streakFreezeCount: 0 },
      day4,
    );
    assert.equal(noFreeze.currentStreak, 1);
    assert.equal(noFreeze.longestStreak, 5);
    assert.equal(noFreeze.freezeUsed, false);
  });

  it('menolak submission dengan 409 CONFLICT bila attemptsCount sudah mencapai maxAttempts', async () => {
    let createCalled = false;
    const prisma = {
      $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          progressTest: {
            findUnique: async () => ({
              userId: 'u-1',
              testId: 't-1',
              bestScore: new Prisma.Decimal(60),
              bestMastery: MasteryLevel.ADVANCE_BEGINNER,
              attemptsCount: 3,
              wrongAttemptsCount: 3,
              status: ProgressStatus.FAILED,
              expAwardedAt: null,
            }),
          },
          submission: {
            create: async () => {
              createCalled = true;
              return { id: 'sub-should-not-create' };
            },
          },
        }),
    } as unknown as PrismaService;

    const service = new SubmissionService(prisma);
    await assert.rejects(
      () =>
        service.submitGameTest({
          userId: 'u-1',
          testId: 't-1',
          rawScore: 100,
          rawMax: 100,
          maxAttempts: 3,
        }),
      (err: unknown) => JSON.stringify(err).includes('CONFLICT'),
    );
    assert.equal(createCalled, false);
  });

  it('menjaga bestMastery tetap EXPERT saat percobaan ulang mendapat skor rendah (20/100)', async () => {
    let capturedBestMastery: MasteryLevel | undefined;

    const prisma = {
      $transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          progressTest: {
            findUnique: async () => ({
              userId: 'u-1',
              testId: 't-1',
              bestScore: new Prisma.Decimal(100),
              bestMastery: MasteryLevel.EXPERT,
              attemptsCount: 1,
              wrongAttemptsCount: 0,
              status: ProgressStatus.COMPLETED,
              expAwardedAt: new Date('2026-12-17T00:00:00.000Z'),
            }),
            upsert: async ({ update }: { update: { bestMastery: MasteryLevel } }) => {
              capturedBestMastery = update.bestMastery;
              return {};
            },
          },
          submission: {
            create: async () => ({ id: 'sub-low-2' }),
          },
          userStat: {
            findUnique: async () => ({
              userId: 'u-1',
              totalExp: BigInt(100),
              currentStreak: 2,
              longestStreak: 2,
              lastActivityDate: new Date('2026-12-17T00:00:00.000Z'),
              streakFreezeCount: 0,
            }),
            upsert: async ({ update }: { update: { currentStreak: number; longestStreak: number } }) => ({
              totalExp: BigInt(100),
              currentStreak: update.currentStreak,
              longestStreak: update.longestStreak,
            }),
          },
          dailyActivity: { upsert: async () => ({}) },
          level: { findMany: async () => [{ id: 'lvl-1', name: 'Pemula', minExp: 0 }] },
        }),
    } as unknown as PrismaService;

    const service = new SubmissionService(prisma);
    const res = await service.submitGameTest({
      userId: 'u-1',
      testId: 't-1',
      rawScore: 20,
      rawMax: 100,
      maxAttempts: 5,
    });

    assert.equal(capturedBestMastery, MasteryLevel.EXPERT);
    assert.equal(res.expEarned, 0);
    assert.equal(res.attemptsCount, 2);
  });
});
