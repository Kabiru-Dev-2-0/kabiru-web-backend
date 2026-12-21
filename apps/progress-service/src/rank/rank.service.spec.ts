import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Prisma } from '.prisma/progress-client';
import type { PrismaService } from '../prisma/prisma.service';
import { RankService, resolveRankTierNameFromAverage } from './rank.service';

describe('RankService (Draft Rancangan Rank Kabiru — skala 0.00–5.00)', () => {
  it('menolak rank tier dengan rentang overlap pada skala 0–5', async () => {
    const prismaMock = {
      rankTier: {
        findMany: async () => [
          {
            minAveragePoint: new Prisma.Decimal('0.00'),
            maxAveragePoint: new Prisma.Decimal('2.99'),
          },
          {
            minAveragePoint: new Prisma.Decimal('3.00'),
            maxAveragePoint: new Prisma.Decimal('5.00'),
          },
        ],
      },
    } as unknown as PrismaService;
    const service = new RankService(prismaMock);

    await assert.rejects(
      service.createRankTier({
        name: 'Overlap',
        minAveragePoint: 2.0,
        maxAveragePoint: 3.5,
      }),
      (error: any) => error?.getError?.().code === 'RANK_TIER_OVERLAP',
    );
  });

  it('menolak rank tier yang meninggalkan gap pada skala 0–5', async () => {
    const prismaMock = {
      rankTier: {
        findMany: async () => [
          {
            minAveragePoint: new Prisma.Decimal('0.00'),
            maxAveragePoint: new Prisma.Decimal('1.99'),
          },
          {
            minAveragePoint: new Prisma.Decimal('4.00'),
            maxAveragePoint: new Prisma.Decimal('5.00'),
          },
        ],
      },
    } as unknown as PrismaService;
    const service = new RankService(prismaMock);

    await assert.rejects(
      service.createRankTier({
        name: 'Perak',
        minAveragePoint: 2.0,
        maxAveragePoint: 2.99,
      }),
      (error: any) => error?.getError?.().code === 'RANK_TIER_GAP',
    );
  });

  it('menolak averagePoint di luar rentang 0 sampai 5', async () => {
    const service = new RankService({} as PrismaService);

    await assert.rejects(
      service.updateUserRank({
        userId: 'user-1',
        menu: 'PRACTICE_SMA',
        averagePoint: 5.01,
      }),
      (error: any) => error?.getError?.().code === 'VALIDATION_ERROR',
    );

    await assert.rejects(
      service.updateUserRank({
        userId: 'user-1',
        menu: 'PRACTICE_SMA',
        averagePoint: -0.1,
      }),
      (error: any) => error?.getError?.().code === 'VALIDATION_ERROR',
    );
  });

  it('memetakan batas 5 tier Rank Kabiru (Perunggu, Perak, Emas, Platinum, Diamond) secara presisi', () => {
    assert.equal(resolveRankTierNameFromAverage(0), 'Perunggu');
    assert.equal(resolveRankTierNameFromAverage(1.99), 'Perunggu');
    assert.equal(resolveRankTierNameFromAverage(2.0), 'Perak');
    assert.equal(resolveRankTierNameFromAverage(2.99), 'Perak');
    assert.equal(resolveRankTierNameFromAverage(3.0), 'Emas');
    assert.equal(resolveRankTierNameFromAverage(3.99), 'Emas');
    assert.equal(resolveRankTierNameFromAverage(4.0), 'Platinum');
    assert.equal(resolveRankTierNameFromAverage(4.99), 'Platinum');
    assert.equal(resolveRankTierNameFromAverage(5.0), 'Diamond');
  });
});
