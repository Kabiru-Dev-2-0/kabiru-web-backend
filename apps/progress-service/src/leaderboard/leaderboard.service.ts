import { Injectable } from '@nestjs/common';
import { Prisma } from '.prisma/progress-client';

import { PrismaService } from '../prisma/prisma.service';

import type {
  LeaderboardQueryDto,
  LeaderboardResultDto,
} from '@kabiru/contracts';

interface LeaderboardSqlRow {
  user_id: string | null;
  total_exp: bigint | null;
  position: bigint | null;
  total_items: bigint;
}

interface LeaderboardPositionSqlRow {
  position: bigint;
}

@Injectable()
export class LeaderboardService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  async getLeaderboard(
    query: LeaderboardQueryDto,
  ): Promise<LeaderboardResultDto> {
    const { page, limit } = query;

    const offset = (page - 1) * limit;

    const rows = await this.prisma.$queryRaw<
      LeaderboardSqlRow[]
    >(Prisma.sql`
      WITH ranked AS (
        SELECT
          user_id,
          total_exp,
          RANK() OVER (
            ORDER BY total_exp DESC
          ) AS position
        FROM user_stat
        WHERE total_exp > 0
      ),

      totals AS (
        SELECT COUNT(*)::BIGINT AS total_items
        FROM ranked
      ),

      page_rows AS (
        SELECT
          user_id,
          total_exp,
          position

        FROM ranked

        ORDER BY
          total_exp DESC,
          user_id ASC

        LIMIT ${limit}
        OFFSET ${offset}
      )

      SELECT
        page_rows.user_id,
        page_rows.total_exp,
        page_rows.position,
        totals.total_items

      FROM totals

      LEFT JOIN page_rows ON TRUE

      ORDER BY
        page_rows.position NULLS LAST,
        page_rows.user_id;
    `);

    const totalItems = Number(
      rows[0]?.total_items ?? 0n,
    );

    const items = rows
      .filter(
        (row) => row.user_id !== null,
      )
      .map((row) => ({
        userId: row.user_id as string,

        position: Number(row.position),

        totalExp: String(row.total_exp ?? 0n),
      }));

    return {
      items,

      pagination: {
        page,
        limit,
        totalItems,
        totalPages: Math.ceil(totalItems / limit),
      },
    };
  }

  async getUserPosition(userId: string): Promise<number | null> {
    const rows = await this.prisma.$queryRaw<LeaderboardPositionSqlRow[]>(
      Prisma.sql`
        SELECT position
        FROM (
          SELECT
            user_id,
            RANK() OVER (ORDER BY total_exp DESC) AS position
          FROM user_stat
          WHERE total_exp > 0
        ) ranked
        WHERE user_id = CAST(${userId} AS UUID)
        LIMIT 1;
      `,
    );

    return rows[0] ? Number(rows[0].position) : null;
  }
}