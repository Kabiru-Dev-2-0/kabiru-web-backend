import { MasteryLevel, Prisma, PrismaClient } from '.prisma/progress-client';

interface StudentAuthRow {
  id: string;
  full_name: string;
  education_level: string | null;
}

const DEFAULT_LEVELS = [
  { id: '20000000-0000-4000-8000-000000000001', name: 'Beginner', minExp: 0 },
  { id: '20000000-0000-4000-8000-000000000002', name: 'Intermediate', minExp: 500 },
  { id: '20000000-0000-4000-8000-000000000003', name: 'Advanced', minExp: 1500 },
  { id: '20000000-0000-4000-8000-000000000004', name: 'Expert', minExp: 3000 },
] as const;

// 5 Rank Tier sesuai Draft Rancangan Rank Kabiru (skala 0.00–5.00)
const KABIRU_RANK_TIERS = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    name: 'Perunggu',
    minAveragePoint: new Prisma.Decimal('0.00'),
    maxAveragePoint: new Prisma.Decimal('1.99'),
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    name: 'Perak',
    minAveragePoint: new Prisma.Decimal('2.00'),
    maxAveragePoint: new Prisma.Decimal('2.99'),
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    name: 'Emas',
    minAveragePoint: new Prisma.Decimal('3.00'),
    maxAveragePoint: new Prisma.Decimal('3.99'),
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    name: 'Platinum',
    minAveragePoint: new Prisma.Decimal('4.00'),
    maxAveragePoint: new Prisma.Decimal('4.99'),
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    name: 'Diamond',
    minAveragePoint: new Prisma.Decimal('5.00'),
    maxAveragePoint: new Prisma.Decimal('5.00'),
  },
] as const;

const KABIRU_MASTERY_RULES: Array<{
  id: string;
  mastery: MasteryLevel;
  baseExp: number;
  expBonus: number;
  rankPoint: Prisma.Decimal;
}> = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    mastery: MasteryLevel.NOVICE,
    baseExp: 10,
    expBonus: 0,
    rankPoint: new Prisma.Decimal('2.00'),
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    mastery: MasteryLevel.BEGINNER,
    baseExp: 20,
    expBonus: 5,
    rankPoint: new Prisma.Decimal('2.50'),
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    mastery: MasteryLevel.ADVANCE_BEGINNER,
    baseExp: 30,
    expBonus: 10,
    rankPoint: new Prisma.Decimal('3.00'),
  },
  {
    id: '30000000-0000-4000-8000-000000000004',
    mastery: MasteryLevel.ADVANCE,
    baseExp: 40,
    expBonus: 15,
    rankPoint: new Prisma.Decimal('3.50'),
  },
  {
    id: '30000000-0000-4000-8000-000000000005',
    mastery: MasteryLevel.COMPETENT,
    baseExp: 50,
    expBonus: 20,
    rankPoint: new Prisma.Decimal('4.00'),
  },
  {
    id: '30000000-0000-4000-8000-000000000006',
    mastery: MasteryLevel.EXPERT,
    baseExp: 60,
    expBonus: 25,
    rankPoint: new Prisma.Decimal('5.00'),
  },
];

// Pola dummy EXP & poin Rank SMA yang bervariasi agar leaderboard dan profil tampil realistis
const DUMMY_EXP_PRESETS = [
  1850, 1420, 1180, 960, 820, 690, 540, 430, 320, 240, 2150, 1640, 1290, 750, 480,
];
const DUMMY_SMA_RANK_PRESETS = [4.4, 3.6, 3.2, 2.8, 4.8, 2.4, 3.8, 1.8, 5.0, 4.1];

function todayUtcDateOnly(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

async function ensureMasterData(progressPrisma: PrismaClient): Promise<Map<string, string>> {
  // 1. Level (Beginner..Expert)
  for (const lvl of DEFAULT_LEVELS) {
    const existing = await progressPrisma.level.findFirst({
      where: { OR: [{ id: lvl.id }, { name: lvl.name }, { minExp: lvl.minExp }] },
      select: { id: true },
    });
    if (!existing) {
      await progressPrisma.level.create({ data: lvl });
    }
  }

  // 2. RankTier (Perunggu..Diamond skala 0.00–5.00, aman meski DB lama punya Bronze..Platinum)
  const tierIdByName = new Map<string, string>();
  for (const tier of KABIRU_RANK_TIERS) {
    const byId = await progressPrisma.rankTier.findUnique({
      where: { id: tier.id },
      select: { id: true },
    });
    const byName = await progressPrisma.rankTier.findUnique({
      where: { name: tier.name },
      select: { id: true },
    });

    if (byName) {
      await progressPrisma.rankTier.update({
        where: { id: byName.id },
        data: {
          minAveragePoint: tier.minAveragePoint,
          maxAveragePoint: tier.maxAveragePoint,
        },
      });
      tierIdByName.set(tier.name, byName.id);
    } else if (byId) {
      await progressPrisma.rankTier.update({
        where: { id: byId.id },
        data: {
          name: tier.name,
          minAveragePoint: tier.minAveragePoint,
          maxAveragePoint: tier.maxAveragePoint,
        },
      });
      tierIdByName.set(tier.name, byId.id);
    } else {
      const created = await progressPrisma.rankTier.create({ data: tier });
      tierIdByName.set(tier.name, created.id);
    }
  }

  // 3. MasteryRule (bobot 2.00–5.00 sesuai Draft Rancangan Rank Kabiru)
  for (const rule of KABIRU_MASTERY_RULES) {
    await progressPrisma.masteryRule.upsert({
      where: { mastery: rule.mastery },
      update: {
        baseExp: rule.baseExp,
        expBonus: rule.expBonus,
        rankPoint: rule.rankPoint,
      },
      create: rule,
    });
  }

  return tierIdByName;
}

function pickTierName(avgPoint: number): string {
  if (avgPoint >= 5) return 'Diamond';
  if (avgPoint >= 4) return 'Platinum';
  if (avgPoint >= 3) return 'Emas';
  if (avgPoint >= 2) return 'Perak';
  return 'Perunggu';
}

async function runReset(progressPrisma: PrismaClient): Promise<void> {
  console.log('[Dummy EXP] Menjalankan mode --reset (hanya menghapus data dummy tanpa riwayat real)...');

  const deletedStats = await progressPrisma.$executeRaw`
    DELETE FROM user_stat
    WHERE user_id NOT IN (SELECT DISTINCT user_id FROM exp_transaction)
  `;

  const deletedActivities = await progressPrisma.$executeRaw`
    DELETE FROM daily_activity
    WHERE user_id NOT IN (SELECT DISTINCT user_id FROM exp_transaction)
  `;

  const deletedRanks = await progressPrisma.$executeRaw`
    DELETE FROM user_rank
    WHERE user_id NOT IN (SELECT DISTINCT user_id FROM submission)
  `;

  console.log(
    `[Dummy EXP] Reset selesai -> user_stat dihapus: ${deletedStats}, daily_activity dihapus: ${deletedActivities}, user_rank dihapus: ${deletedRanks}.`,
  );
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const isReset = args.has('--reset');
  const isForce = args.has('--force');
  const skipRank = args.has('--no-rank');

  const progressUrl = process.env.PROGRESS_DATABASE_URL || process.env.DATABASE_URL;
  const authUrl = process.env.AUTH_DATABASE_URL || process.env.DATABASE_URL;

  if (!progressUrl) {
    throw new Error('DATABASE_URL atau PROGRESS_DATABASE_URL wajib diatur di environment.');
  }

  const progressPrisma = new PrismaClient({
    datasources: { db: { url: progressUrl } },
  });

  if (isReset) {
    try {
      await runReset(progressPrisma);
    } finally {
      await progressPrisma.$disconnect();
    }
    return;
  }

  if (!authUrl) {
    throw new Error('AUTH_DATABASE_URL atau DATABASE_URL wajib diatur untuk membaca akun siswa.');
  }

  const authPrisma = new PrismaClient({
    datasources: { db: { url: authUrl } },
  });

  try {
    console.log('[Dummy EXP] Memastikan master data level, rank_tier (0–5.00), & mastery_rule...');
    const tierIdByName = await ensureMasterData(progressPrisma);

    const students = await authPrisma.$queryRaw<StudentAuthRow[]>`
      SELECT id::text AS id, full_name, education_level
      FROM app_user
      WHERE role = 'student'
        AND deleted_at IS NULL
        AND is_active = true
      ORDER BY created_at ASC
    `;

    if (students.length === 0) {
      console.log('[Dummy EXP] Tidak ditemukan akun siswa aktif di tabel app_user.');
      return;
    }

    const today = todayUtcDateOnly();
    let seededStatCount = 0;
    let skippedStatCount = 0;
    let seededRankCount = 0;

    for (let idx = 0; idx < students.length; idx += 1) {
      const student = students[idx];
      const baseExp = DUMMY_EXP_PRESETS[idx % DUMMY_EXP_PRESETS.length] + Math.floor(idx / DUMMY_EXP_PRESETS.length) * 35;
      const streak = (idx % 7) + 1;
      const longestStreak = streak + (idx % 4);

      const existingStat = await progressPrisma.userStat.findUnique({
        where: { userId: student.id },
        select: { totalExp: true },
      });

      const shouldWriteStat = isForce || !existingStat || existingStat.totalExp === BigInt(0);
      if (shouldWriteStat) {
        await progressPrisma.userStat.upsert({
          where: { userId: student.id },
          update: {
            totalExp: BigInt(baseExp),
            currentStreak: streak,
            longestStreak,
            lastActivityDate: today,
            streakFreezeCount: 1,
            dailyTarget: 50,
          },
          create: {
            userId: student.id,
            totalExp: BigInt(baseExp),
            currentStreak: streak,
            longestStreak,
            lastActivityDate: today,
            streakFreezeCount: 1,
            dailyTarget: 50,
          },
        });

        await progressPrisma.dailyActivity.upsert({
          where: {
            userId_activityDate: {
              userId: student.id,
              activityDate: today,
            },
          },
          update: {
            expEarned: Math.min(baseExp, 120),
            testsDone: 2,
            loggedIn: true,
          },
          create: {
            userId: student.id,
            activityDate: today,
            expEarned: Math.min(baseExp, 120),
            testsDone: 2,
            loggedIn: true,
            freezeUsed: false,
          },
        });

        seededStatCount += 1;
      } else {
        skippedStatCount += 1;
      }

      // Domain Rule: Rank hanya untuk siswa SMA
      const isSma = (student.education_level ?? '').toUpperCase() === 'SMA';
      if (!skipRank && isSma) {
        const existingRank = await progressPrisma.userRank.findUnique({
          where: {
            userId_menu: {
              userId: student.id,
              menu: 'PRACTICE_SMA',
            },
          },
          select: { userId: true },
        });

        if (isForce || !existingRank) {
          const avgPoint = DUMMY_SMA_RANK_PRESETS[idx % DUMMY_SMA_RANK_PRESETS.length];
          const tierName = pickTierName(avgPoint);
          const rankTierId = tierIdByName.get(tierName);
          if (rankTierId) {
            await progressPrisma.userRank.upsert({
              where: {
                userId_menu: {
                  userId: student.id,
                  menu: 'PRACTICE_SMA',
                },
              },
              update: {
                averagePoint: new Prisma.Decimal(avgPoint.toFixed(2)),
                rankTierId,
              },
              create: {
                userId: student.id,
                menu: 'PRACTICE_SMA',
                averagePoint: new Prisma.Decimal(avgPoint.toFixed(2)),
                rankTierId,
              },
            });
            seededRankCount += 1;
          }
        }
      }
    }

    console.log(
      `[Dummy EXP] Selesai! Total siswa ditemukan: ${students.length} | user_stat diisi: ${seededStatCount} (dilewati/sudah ada: ${skippedStatCount}) | user_rank SMA diisi: ${seededRankCount}.`,
    );
  } finally {
    await Promise.all([progressPrisma.$disconnect(), authPrisma.$disconnect()]);
  }
}

main().catch((err: unknown) => {
  console.error('[Dummy EXP] Gagal menjalankan seed dummy:', err);
  process.exitCode = 1;
});
