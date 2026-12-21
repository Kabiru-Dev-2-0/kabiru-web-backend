import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as bcrypt from 'bcryptjs';
import { UserRole as PrismaUserRole } from '.prisma/auth-client';
import { AuthService } from './auth.service';
import type { GoogleAuthService } from './google/google-auth.service';
import type { PrismaService } from './prisma/prisma.service';
import type { TokenService } from './token/token.service';
import { TotpService } from './mfa/totp.service';
import type { MailerService } from './mail/mailer.service';
import { TokenCryptoService } from './crypto/token-crypto.service';

const defaultTotp = new TotpService();
const defaultCrypto = new TokenCryptoService();
const noopMailer = {
  sendActivationEmail: async () => undefined,
} as unknown as MailerService;

describe('AuthService', () => {
  it('checks username availability case-insensitively', async () => {
    const queries: string[] = [];
    const prisma = {
      appUser: {
        findUnique: async ({ where }: { where: { username: string } }) => {
          queries.push(where.username);
          return where.username === 'existing.user' ? { id: 'user-1' } : null;
        },
      },
    } as unknown as PrismaService;
    const service = new AuthService(
      prisma,
      {} as TokenService,
      {} as GoogleAuthService,
      defaultTotp,
      noopMailer,
      defaultCrypto,
    );

    assert.deepEqual(
      await service.checkUsernameAvailability({ username: 'New.User' }),
      { username: 'new.user', available: true },
    );
    assert.deepEqual(
      await service.checkUsernameAvailability({ username: 'Existing.User' }),
      { username: 'existing.user', available: false },
    );
    assert.deepEqual(queries, ['new.user', 'existing.user']);
  });

  it('stores the registration username, avatar, school, and education level', async () => {
    let createdData: Record<string, unknown> | undefined;
    const prisma = {
      appUser: {
        findUnique: async () => null,
      },
      $transaction: async (
        operation: (tx: {
          appUser: {
            create: (args: { data: Record<string, unknown> }) => Promise<{
              id: string;
              role: PrismaUserRole;
            }>;
          };
        }) => Promise<unknown>,
      ) =>
        operation({
          appUser: {
            create: async ({ data }) => {
              createdData = data;
              return { id: 'user-1', role: PrismaUserRole.STUDENT };
            },
          },
        }),
    } as unknown as PrismaService;
    const tokenService = {
      issueTokenPair: async () => ({
        role: 'student',
        accessToken: 'access',
        refreshToken: 'refresh',
        expiresIn: 900,
      }),
    } as unknown as TokenService;
    const service = new AuthService(
      prisma,
      tokenService,
      {} as GoogleAuthService,
      defaultTotp,
      noopMailer,
      defaultCrypto,
    );

    await service.register({
      email: 'new.user@example.com',
      password: 'password123',
      username: 'New.User',
      avatarUrl: 'https://cdn.kabiru.id/avatar.png',
      schoolName: 'SMA Negeri 1 Kabiru',
      educationLevel: 'SMA',
    });

    assert.equal(createdData?.username, 'new.user');
    assert.equal(createdData?.fullName, 'new.user');
    assert.equal(createdData?.avatarUrl, 'https://cdn.kabiru.id/avatar.png');
    assert.equal(createdData?.schoolName, 'SMA Negeri 1 Kabiru');
    assert.equal(createdData?.educationLevel, 'SMA');
  });

  it('creates an inactive user and sends an activation link when admin omits password', async () => {
    let createdUserData: Record<string, unknown> | undefined;
    let storedTokenHash: string | undefined;
    let sentActivationUrl: string | undefined;

    const prisma = {
      appUser: {
        findUnique: async () => null,
        create: async ({ data }: { data: Record<string, unknown> }) => {
          createdUserData = data;
          return {
            id: 'user-admin-1',
            email: data.email,
            fullName: data.fullName,
            role: data.role,
            isActive: data.isActive,
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            updatedAt: new Date('2026-01-01T00:00:00.000Z'),
          };
        },
      },
      $transaction: async (
        op: (tx: {
          activationToken: {
            updateMany: () => Promise<unknown>;
            create: (args: { data: { tokenHash: string } }) => Promise<unknown>;
          };
        }) => Promise<unknown>,
      ) =>
        op({
          activationToken: {
            updateMany: async () => ({ count: 0 }),
            create: async ({ data }) => {
              storedTokenHash = data.tokenHash;
              return data;
            },
          },
        }),
    } as unknown as PrismaService;

    const mailer = {
      sendActivationEmail: async (payload: { activationUrl: string }) => {
        sentActivationUrl = payload.activationUrl;
      },
    } as unknown as MailerService;

    const service = new AuthService(
      prisma,
      {} as TokenService,
      {} as GoogleAuthService,
      defaultTotp,
      mailer,
      defaultCrypto,
    );

    const result = await service.adminCreateUser({
      email: 'guru.baru@kabiru.id',
      fullName: 'Guru Baru',
      role: 'teacher',
    });

    assert.equal(result.isActive, false);
    assert.equal(result.activationRequired, true);
    assert.equal(createdUserData?.passwordHash, null);
    assert.equal(createdUserData?.isActive, false);
    assert.ok(sentActivationUrl?.includes('/activate?token='));
    assert.ok(storedTokenHash && storedTokenHash.length === 64);
  });

  it('mencabut seluruh token saat role pengguna diperbarui', async () => {
    let revokedUserId: string | undefined;
    const prisma = {
      appUser: {
        findFirst: async () => ({
          id: 'user-1',
          deletedAt: null,
        }),
        update: async () => ({
          id: 'user-1',
          email: 'siswa@kabiru.id',
          fullName: 'Siswa',
          role: PrismaUserRole.STUDENT,
          updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        }),
      },
      $transaction: async (
        operation: (tx: {
          appUser: {
            update: (args: {
              where: { id: string };
              data: { role: PrismaUserRole };
            }) => Promise<{
              id: string;
              email: string;
              fullName: string;
              role: PrismaUserRole;
              updatedAt: Date;
            }>;
          };
        }) => Promise<unknown>,
      ) =>
        operation({
          appUser: {
            update: async () => ({
              id: 'user-1',
              email: 'siswa@kabiru.id',
              fullName: 'Siswa',
              role: PrismaUserRole.STUDENT,
              updatedAt: new Date('2026-01-01T00:00:00.000Z'),
            }),
          },
        }),
    } as unknown as PrismaService;
    const tokenService = {
      revokeAllUserTokens: async (userId: string) => {
        revokedUserId = userId;
      },
    } as unknown as TokenService;
    const service = new AuthService(
      prisma,
      tokenService,
      {} as GoogleAuthService,
      defaultTotp,
      noopMailer,
      defaultCrypto,
    );

    const result = await service.updateRole({
      userId: 'user-1',
      role: 'student',
    });

    assert.equal(result.role, 'student');
    assert.equal(revokedUserId, 'user-1');
  });

  it('rejects expired or already-used activation tokens', async () => {
    const prisma = {
      activationToken: {
        findUnique: async () => ({
          id: 'tok-1',
          userId: 'user-1',
          usedAt: null,
          expiresAt: new Date(Date.now() - 60_000),
          user: { email: 'guru@kabiru.id', deletedAt: null },
        }),
      },
    } as unknown as PrismaService;

    const service = new AuthService(
      prisma,
      {} as TokenService,
      {} as GoogleAuthService,
      defaultTotp,
      noopMailer,
      defaultCrypto,
    );

    await assert.rejects(
      () => service.activateAccount({ token: 'expired-token', password: 'newpassword123' }),
      (err: unknown) => {
        const msg = JSON.stringify(err);
        return msg.includes('AUTH_ACTIVATION_TOKEN_EXPIRED');
      },
    );
  });

  it('returns mfaRequired challenge on login when user has MFA enabled', async () => {
    const passwordHash = await bcrypt.hash('password123', 4);
    const prisma = {
      appUser: {
        findFirst: async () => ({
          id: 'admin-1',
          email: 'admin@kabiru.id',
          passwordHash,
          role: PrismaUserRole.ADMIN,
          isActive: true,
          deletedAt: null,
          mfaEnabled: true,
        }),
      },
    } as unknown as PrismaService;

    const tokenService = {
      issueMfaToken: async () => ({ mfaToken: 'signed-mfa-jwt', expiresIn: 300 }),
    } as unknown as TokenService;

    const service = new AuthService(
      prisma,
      tokenService,
      {} as GoogleAuthService,
      defaultTotp,
      noopMailer,
      defaultCrypto,
    );

    const res = await service.login({
      email: 'admin@kabiru.id',
      password: 'password123',
    });

    assert.deepEqual(res, {
      mfaRequired: true,
      mfaToken: 'signed-mfa-jwt',
      expiresIn: 300,
    });
  });

  it('verifies valid TOTP and rejects invalid TOTP on verifyMfaLogin', async () => {
    const secret = defaultTotp.generateSecret();
    const mfaSecretEnc = defaultCrypto.encrypt(secret);
    const validCode = defaultTotp.generateCode(secret);

    const prisma = {
      appUser: {
        findUnique: async () => ({
          id: 'admin-1',
          role: PrismaUserRole.ADMIN,
          isActive: true,
          deletedAt: null,
          mfaEnabled: true,
          mfaSecretEnc,
        }),
      },
    } as unknown as PrismaService;

    const tokenService = {
      verifyMfaToken: async () => ({ userId: 'admin-1', role: 'admin' }),
      issueTokenPair: async () => ({
        userId: 'admin-1',
        role: 'admin',
        accessToken: 'acc-1',
        refreshToken: 'ref-1',
        expiresIn: 900,
      }),
    } as unknown as TokenService;

    const service = new AuthService(
      prisma,
      tokenService,
      {} as GoogleAuthService,
      defaultTotp,
      noopMailer,
      defaultCrypto,
    );

    await assert.rejects(
      () => service.verifyMfaLogin({ mfaToken: 'mfa-jwt', code: '000000' }),
      (err: unknown) => JSON.stringify(err).includes('AUTH_MFA_INVALID_CODE'),
    );

    const tokens = await service.verifyMfaLogin({
      mfaToken: 'mfa-jwt',
      code: validCode,
    });
    assert.equal(tokens.accessToken, 'acc-1');
    assert.equal(tokens.refreshToken, 'ref-1');
  });

  it('onboard updates only allowlisted profile fields and strips mass-assignment attempts', async () => {
    let capturedUpdateData: Record<string, unknown> | undefined;
    const now = new Date('2026-12-17T08:00:00.000Z');

    const prisma = {
      appUser: {
        findUnique: async ({ where }: { where: { id?: string; username?: string } }) => {
          if (where.id === 'student-1') {
            return {
              id: 'student-1',
              username: 'siswa.lama',
              isActive: true,
              deletedAt: null,
            };
          }
          return null;
        },
        update: async ({ data }: { data: Record<string, unknown> }) => {
          capturedUpdateData = data;
          return {
            id: 'student-1',
            fullName: String(data.fullName ?? 'Siswa Baru'),
            username: String(data.username ?? 'siswa.lama'),
            avatarUrl: null,
            schoolName: (data.schoolName as string | null) ?? null,
            educationLevel: (data.educationLevel as string | null) ?? null,
            updatedAt: now,
          };
        },
      },
    } as unknown as PrismaService;

    const service = new AuthService(
      prisma,
      {} as TokenService,
      {} as GoogleAuthService,
      defaultTotp,
      noopMailer,
      defaultCrypto,
    );

    // Simulasi serangan mass assignment (mencoba menyisipkan role, mfaEnabled, emailVerified)
    const maliciousPayload = {
      userId: 'student-1',
      fullName: '  Budi Santoso  ',
      schoolName: 'SMA Negeri 1 Kabiru',
      educationLevel: 'SMA',
      role: 'ADMIN',
      mfaEnabled: false,
      emailVerified: true,
      isActive: false,
    } as unknown as Parameters<AuthService['onboard']>[0];

    const res = await service.onboard(maliciousPayload);

    assert.deepEqual(capturedUpdateData, {
      fullName: 'Budi Santoso',
      schoolName: 'SMA Negeri 1 Kabiru',
      educationLevel: 'SMA',
    });
    assert.equal('role' in (capturedUpdateData ?? {}), false);
    assert.equal('mfaEnabled' in (capturedUpdateData ?? {}), false);
    assert.equal('emailVerified' in (capturedUpdateData ?? {}), false);
    assert.equal(res.userId, 'student-1');
    assert.equal(res.schoolName, 'SMA Negeri 1 Kabiru');
    assert.equal(res.educationLevel, 'SMA');
    assert.equal(res.updatedAt, now.toISOString());

    // Validasi userId kosong & educationLevel tidak valid
    await assert.rejects(
      () => service.onboard({ schoolName: 'SMAN 1' }),
      (err: unknown) => JSON.stringify(err).includes('VALIDATION_ERROR'),
    );
    await assert.rejects(
      () =>
        service.onboard({
          userId: 'student-1',
          educationLevel: 'KULIAH' as unknown as 'SMA',
        }),
      (err: unknown) => JSON.stringify(err).includes('VALIDATION_ERROR'),
    );
  });

  it('getPublicProfiles: hanya mengembalikan profil publik (tanpa PII), menyaring UUID tidak valid, deduplikasi, dan membatasi batch 100 ID', async () => {
    const validId1 = '11111111-1111-4111-8111-111111111111';
    const validId2 = '22222222-2222-4222-8222-222222222222';
    let queriedIds: string[] = [];
    let selectedFields: Record<string, boolean> | undefined;
    let queryCount = 0;

    const prisma = {
      appUser: {
        findMany: async (args: {
          where: { id: { in: string[] }; deletedAt: null };
          select: Record<string, boolean>;
        }) => {
          queryCount += 1;
          queriedIds = args.where.id.in;
          selectedFields = args.select;
          return [
            {
              id: validId1,
              fullName: 'Harmoni Natanael',
              username: 'harmoni',
              avatarUrl: 'https://lh3.googleusercontent.com/a/harmoni',
              educationLevel: 'SMA',
            },
          ];
        },
      },
    } as unknown as PrismaService;

    const service = new AuthService(
      prisma,
      {} as TokenService,
      {} as GoogleAuthService,
      defaultTotp,
      noopMailer,
      defaultCrypto,
    );

    // 1. Short-circuit saat kosong atau semua UUID tidak valid (tidak menyentuh DB)
    assert.deepEqual(await service.getPublicProfiles({ userIds: [] }), []);
    assert.deepEqual(
      await service.getPublicProfiles({ userIds: ['not-a-uuid', '  '] }),
      [],
    );
    assert.equal(queryCount, 0);

    // 2. Deduplikasi + filter UUID valid + verifikasi tidak ada PII di select/output
    const result = await service.getPublicProfiles({
      userIds: [validId1, 'invalid-id', ` ${validId1} `, validId2],
    });

    assert.equal(queryCount, 1);
    assert.deepEqual(queriedIds, [validId1, validId2]);
    assert.deepEqual(selectedFields, {
      id: true,
      fullName: true,
      username: true,
      avatarUrl: true,
      educationLevel: true,
    });
    assert.deepEqual(result, [
      {
        userId: validId1,
        fullName: 'Harmoni Natanael',
        username: 'harmoni',
        avatarUrl: 'https://lh3.googleusercontent.com/a/harmoni',
        educationLevel: 'SMA',
      },
    ]);
    assert.equal('email' in (result[0] as unknown as Record<string, unknown>), false);

    // 3. Batch cap maksimal 100 UUID untuk mencegah unbounded IN query
    const overLimitIds = Array.from(
      { length: 120 },
      (_, idx) =>
        `00000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
    );
    await service.getPublicProfiles({ userIds: overLimitIds });
    assert.equal(queriedIds.length, 100);
  });
});
