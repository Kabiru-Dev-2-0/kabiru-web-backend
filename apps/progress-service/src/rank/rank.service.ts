import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { createRpcError } from '../common/rpc-exception.util';
import { CreateRankTierDto, UpdateRankDto } from './dto/update-rank.dto';

/**
 * Skala poin Rank Kabiru (Draft Rancangan Rank Kabiru):
 * Poin soal = bobot hint (2..5) × (nilai rubrik 0..10 / 10) -> rentang 0.00–5.00.
 */
export const MAX_RANK_AVERAGE_POINT = 5;
const MAX_RANK_SCALED_INT = MAX_RANK_AVERAGE_POINT * 100;

export type KabiruRankTierName =
  | 'Perunggu'
  | 'Perak'
  | 'Emas'
  | 'Platinum'
  | 'Diamond';

/**
 * Pemetaan kanonis rata-rata poin (0.00–5.00) ke 5 tier Rank Kabiru:
 * - < 2.0  -> Perunggu
 * - 2.0 .. < 3.0 -> Perak
 * - 3.0 .. < 4.0 -> Emas
 * - 4.0 .. < 5.0 -> Platinum
 * - 5.0 -> Diamond
 */
export function resolveRankTierNameFromAverage(
  averagePoint: number,
): KabiruRankTierName {
  if (averagePoint >= 5) return 'Diamond';
  if (averagePoint >= 4) return 'Platinum';
  if (averagePoint >= 3) return 'Emas';
  if (averagePoint >= 2) return 'Perak';
  return 'Perunggu';
}

@Injectable()
export class RankService {
  private readonly logger = new Logger(RankService.name);

  constructor(private readonly prisma: PrismaService) {}

  async getUserRank(userId: string, menu: string) {
    if (!userId || !menu) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId dan menu wajib diisi',
      });
    }

    return this.prisma.userRank.findUnique({
      where: {
        userId_menu: {
          userId,
          menu,
        },
      },
      include: {
        rankTier: true,
      },
    });
  }

  async getUserRanks(userId: string) {
    if (!userId) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId wajib diisi',
      });
    }

    return this.prisma.userRank.findMany({
      where: { userId },
      include: {
        rankTier: true,
      },
      orderBy: {
        averagePoint: 'desc',
      },
    });
  }

  async getRankTiers() {
    return this.prisma.rankTier.findMany({
      orderBy: { minAveragePoint: 'asc' },
    });
  }

  async createRankTier(dto: CreateRankTierDto) {
    if (!dto.name || dto.minAveragePoint === undefined || dto.maxAveragePoint === undefined) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'name, minAveragePoint, dan maxAveragePoint wajib diisi',
      });
    }

    if (
      !Number.isFinite(dto.minAveragePoint) ||
      !Number.isFinite(dto.maxAveragePoint) ||
      dto.minAveragePoint < 0 ||
      dto.maxAveragePoint > MAX_RANK_AVERAGE_POINT ||
      dto.minAveragePoint > dto.maxAveragePoint
    ) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: `Rentang rank tier harus berada dalam 0–${MAX_RANK_AVERAGE_POINT} dan minimum tidak boleh melebihi maksimum`,
      });
    }

    const existing = await this.prisma.rankTier.findMany({
      orderBy: { minAveragePoint: 'asc' },
    });
    const candidate = {
      min: Math.round(dto.minAveragePoint * 100),
      max: Math.round(dto.maxAveragePoint * 100),
    };

    const intervals = [
      ...existing.map((tier) => ({
        min: Math.round(Number(tier.minAveragePoint) * 100),
        max: Math.round(Number(tier.maxAveragePoint) * 100),
      })),
      candidate,
    ].sort((a, b) => a.min - b.min);

    for (let index = 0; index < intervals.length; index += 1) {
      const interval = intervals[index];
      if (interval.min === candidate.min && interval.max === candidate.max) {
        const matches = intervals.filter(
          (item) => item.min === candidate.min && item.max === candidate.max,
        );
        if (matches.length > 1) {
          throw createRpcError({
            code: 'RANK_TIER_OVERLAP',
            httpStatus: 409,
            message: 'Rank tier baru tumpang tindih dengan rank tier yang sudah ada',
          });
        }
      }

      if (index > 0) {
        const previous = intervals[index - 1];
        if (interval.min <= previous.max) {
          throw createRpcError({
            code: 'RANK_TIER_OVERLAP',
            httpStatus: 409,
            message: 'Rank tier baru tumpang tindih dengan rank tier yang sudah ada',
          });
        }
        if (interval.min > previous.max + 1) {
          throw createRpcError({
            code: 'RANK_TIER_GAP',
            httpStatus: 409,
            message: `Rank tier tidak boleh meninggalkan gap pada rentang 0–${MAX_RANK_AVERAGE_POINT}`,
          });
        }
      }
    }

    if (intervals[0].min !== 0 || intervals[intervals.length - 1].max !== MAX_RANK_SCALED_INT) {
      throw createRpcError({
        code: 'RANK_TIER_GAP',
        httpStatus: 409,
        message: `Rank tier harus mencakup rentang 0–${MAX_RANK_AVERAGE_POINT} tanpa gap`,
      });
    }

    return this.prisma.rankTier.create({
      data: {
        name: dto.name,
        minAveragePoint: dto.minAveragePoint,
        maxAveragePoint: dto.maxAveragePoint,
      },
    });
  }

  async updateUserRank(dto: UpdateRankDto) {
    if (!dto.userId || !dto.menu || dto.averagePoint === undefined) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: 'userId, menu, dan averagePoint wajib diisi',
      });
    }

    if (
      !Number.isFinite(dto.averagePoint) ||
      dto.averagePoint < 0 ||
      dto.averagePoint > MAX_RANK_AVERAGE_POINT
    ) {
      throw createRpcError({
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        message: `averagePoint harus berada dalam rentang 0–${MAX_RANK_AVERAGE_POINT}`,
      });
    }

    // Cari rank tier yang cocok berdasarkan rentang point rata-rata (0.00–5.00)
    const matchedTier = await this.prisma.rankTier.findFirst({
      where: {
        minAveragePoint: {
          lte: dto.averagePoint,
        },
        maxAveragePoint: {
          gte: dto.averagePoint,
        },
      },
      orderBy: {
        minAveragePoint: 'desc',
      },
    });

    if (!matchedTier) {
      throw createRpcError({
        code: 'RANK_TIER_NOT_FOUND',
        httpStatus: 404,
        message: `Tidak ditemukan rank tier yang sesuai untuk nilai rata-rata: ${dto.averagePoint}`,
      });
    }

    return this.prisma.userRank.upsert({
      where: {
        userId_menu: {
          userId: dto.userId,
          menu: dto.menu,
        },
      },
      update: {
        averagePoint: dto.averagePoint,
        rankTierId: matchedTier.id,
      },
      create: {
        userId: dto.userId,
        menu: dto.menu,
        averagePoint: dto.averagePoint,
        rankTierId: matchedTier.id,
      },
      include: {
        rankTier: true,
      },
    });
  }
}
