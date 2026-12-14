import { resolve } from 'node:path';
import * as bcrypt from 'bcryptjs';
import { PrismaClient, UserRole } from '.prisma/auth-client';

// Load root .env secara transparan agar AUTH_DATABASE_URL tersedia saat seed dijalankan langsung
try {
  process.loadEnvFile?.(resolve(process.cwd(), '.env'));
} catch {
  try {
    process.loadEnvFile?.(resolve(process.cwd(), '../../.env'));
  } catch {}
}

const prisma = new PrismaClient();

const DEV_SEED_USERS: Array<{
  id: string;
  email: string;
  username: string;
  fullName: string;
  role: UserRole;
}> = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'guru@kabiru.id',
    username: 'guru.penguji',
    fullName: 'Guru Penguji',
    role: UserRole.TEACHER,
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    email: 'admin@kabiru.id',
    username: 'admin.kabiru',
    fullName: 'Admin Kabiru',
    role: UserRole.ADMIN,
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    email: 'dev@kabiru.id',
    username: 'dev.modul',
    fullName: 'Developer Modul',
    role: UserRole.DEVELOPER,
  },
  {
    id: '00000000-0000-4000-8000-000000000004',
    email: 'siswa@kabiru.id',
    username: 'siswa.ujicoba',
    fullName: 'Siswa Uji Coba',
    role: UserRole.STUDENT,
  },
];

async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.warn('[auth-seed] Seed akun dev dilewati pada NODE_ENV=production.');
    return;
  }

  const defaultPassword = process.env.DEV_SEED_PASSWORD ?? 'password123';
  const passwordHash = await bcrypt.hash(defaultPassword, 10);

  for (const user of DEV_SEED_USERS) {
    await prisma.appUser.upsert({
      where: { email: user.email },
      update: {
        username: user.username,
        fullName: user.fullName,
        role: user.role,
        isActive: true,
        deletedAt: null,
      },
      create: {
        id: user.id,
        email: user.email,
        username: user.username,
        fullName: user.fullName,
        role: user.role,
        passwordHash,
        emailVerified: true,
        isActive: true,
      },
    });
  }

  console.log(`[auth-seed] Berhasil upsert ${DEV_SEED_USERS.length} akun dev ke tabel app_user (kabiru_auth).`);
}

main()
  .catch((err) => {
    console.error('[auth-seed] Gagal menjalankan seed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
