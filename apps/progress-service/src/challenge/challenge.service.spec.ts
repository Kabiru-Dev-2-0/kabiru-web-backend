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
});
