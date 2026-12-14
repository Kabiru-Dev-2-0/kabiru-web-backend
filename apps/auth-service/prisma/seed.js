"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_path_1 = require("node:path");
const bcrypt = require("bcryptjs");
const auth_client_1 = require(".prisma/auth-client");
try {
    process.loadEnvFile?.((0, node_path_1.resolve)(process.cwd(), '.env'));
}
catch {
    try {
        process.loadEnvFile?.((0, node_path_1.resolve)(process.cwd(), '../../.env'));
    }
    catch { }
}
const prisma = new auth_client_1.PrismaClient();
const DEV_SEED_USERS = [
    {
        id: '00000000-0000-4000-8000-000000000001',
        email: 'guru@kabiru.id',
        username: 'guru.penguji',
        fullName: 'Guru Penguji',
        role: auth_client_1.UserRole.TEACHER,
    },
    {
        id: '00000000-0000-4000-8000-000000000002',
        email: 'admin@kabiru.id',
        username: 'admin.kabiru',
        fullName: 'Admin Kabiru',
        role: auth_client_1.UserRole.ADMIN,
    },
    {
        id: '00000000-0000-4000-8000-000000000003',
        email: 'dev@kabiru.id',
        username: 'dev.modul',
        fullName: 'Developer Modul',
        role: auth_client_1.UserRole.DEVELOPER,
    },
    {
        id: '00000000-0000-4000-8000-000000000004',
        email: 'siswa@kabiru.id',
        username: 'siswa.ujicoba',
        fullName: 'Siswa Uji Coba',
        role: auth_client_1.UserRole.STUDENT,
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
//# sourceMappingURL=seed.js.map