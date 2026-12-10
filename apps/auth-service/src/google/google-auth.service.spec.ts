import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { RpcException } from '@nestjs/microservices';
import { OAuthProvider, UserRole as PrismaUserRole } from '.prisma/auth-client';
import { TokenCryptoService } from '../crypto/token-crypto.service';
import {
  GoogleAuthService,
  type GoogleOAuthClientLike,
} from './google-auth.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { TokenService } from '../token/token.service';

interface MockUserRow {
  id: string;
  email: string;
  username: string | null;
  passwordHash: string | null;
  fullName: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  role: PrismaUserRole;
  isActive: boolean;
  deletedAt: Date | null;
}

interface MockOAuthRow {
  id: string;
  userId: string;
  provider: OAuthProvider;
  providerAccountId: string;
  accessTokenEnc: string | null;
  refreshTokenEnc: string | null;
  tokenType: string | null;
  scope: string | null;
  tokenExpiresAt: Date | null;
}

function createInMemoryPrismaMock(initial?: {
  users?: MockUserRow[];
  oauthAccounts?: MockOAuthRow[];
}) {
  const users: MockUserRow[] = [...(initial?.users ?? [])];
  const oauthAccounts: MockOAuthRow[] = [...(initial?.oauthAccounts ?? [])];

  const tx = {
    oAuthAccount: {
      findUnique: async ({
        where,
      }: {
        where: {
          provider_providerAccountId: {
            provider: OAuthProvider;
            providerAccountId: string;
          };
        };
      }) => {
        const key = where.provider_providerAccountId;
        const acc = oauthAccounts.find(
          (a) =>
            a.provider === key.provider &&
            a.providerAccountId === key.providerAccountId,
        );
        if (!acc) return null;
        const user = users.find((u) => u.id === acc.userId) ?? null;
        return { ...acc, user };
      },
      create: async ({ data }: { data: Omit<MockOAuthRow, 'id'> }) => {
        const row: MockOAuthRow = {
          id: `oauth-${oauthAccounts.length + 1}`,
          ...data,
        };
        oauthAccounts.push(row);
        return row;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<MockOAuthRow>;
      }) => {
        const idx = oauthAccounts.findIndex((a) => a.id === where.id);
        oauthAccounts[idx] = { ...oauthAccounts[idx], ...data };
        return oauthAccounts[idx];
      },
    },
    appUser: {
      findUnique: async ({
        where,
      }: {
        where: { email?: string; id?: string };
      }) => {
        return (
          users.find(
            (u) =>
              (where.email && u.email === where.email) ||
              (where.id && u.id === where.id),
          ) ?? null
        );
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const user: MockUserRow = {
          id: `user-${users.length + 1}`,
          email: data.email as string,
          username: (data.username as string | null) ?? null,
          passwordHash: (data.passwordHash as string | null) ?? null,
          fullName: data.fullName as string,
          avatarUrl: (data.avatarUrl as string | null) ?? null,
          emailVerified: Boolean(data.emailVerified),
          role: data.role as PrismaUserRole,
          isActive: data.isActive !== undefined ? Boolean(data.isActive) : true,
          deletedAt: null,
        };
        users.push(user);

        const nestedOAuth = (
          data.oauthAccounts as
            | { create?: Omit<MockOAuthRow, 'id' | 'userId'> }
            | undefined
        )?.create;
        if (nestedOAuth) {
          oauthAccounts.push({
            id: `oauth-${oauthAccounts.length + 1}`,
            userId: user.id,
            ...nestedOAuth,
          });
        }
        return user;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<MockUserRow>;
      }) => {
        const idx = users.findIndex((u) => u.id === where.id);
        users[idx] = { ...users[idx], ...data };
        return users[idx];
      },
    },
  };

  const prisma = {
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>): Promise<T> =>
      fn(tx),
  } as unknown as PrismaService;

  return { prisma, users, oauthAccounts };
}

function createTokenServiceMock(): TokenService {
  return {
    issueTokenPair: async (user: { id: string; role: string }) => ({
      tokenId: 'tok-1',
      userId: user.id,
      role: user.role,
      accessToken: `access-for-${user.id}`,
      refreshToken: `refresh-for-${user.id}`,
      expiresIn: 900,
    }),
  } as unknown as TokenService;
}

describe('GoogleAuthService', () => {
  const prevEnv = {
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI,
  };

  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_REDIRECT_URI = 'postmessage';
  });

  afterEach(() => {
    process.env.GOOGLE_CLIENT_ID = prevEnv.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_SECRET = prevEnv.GOOGLE_CLIENT_SECRET;
    process.env.GOOGLE_REDIRECT_URI = prevEnv.GOOGLE_REDIRECT_URI;
  });

  it('menolak request jika authorization code kosong', async () => {
    const { prisma } = createInMemoryPrismaMock();
    const crypto = new TokenCryptoService(randomBytes(32).toString('hex'));
    const service = new GoogleAuthService(prisma, crypto, createTokenServiceMock());

    await assert.rejects(
      () => service.authenticateWithCode({ code: '   ' }),
      (err: unknown) => {
        assert.ok(err instanceof RpcException);
        const body = err.getError() as { code: string; httpStatus: number };
        assert.equal(body.code, 'VALIDATION_ERROR');
        assert.equal(body.httpStatus, 400);
        return true;
      },
    );
  });

  it('menolak redirectUri di luar whitelist (cegah redirect_uri injection)', async () => {
    const { prisma } = createInMemoryPrismaMock();
    const crypto = new TokenCryptoService(randomBytes(32).toString('hex'));
    const service = new GoogleAuthService(prisma, crypto, createTokenServiceMock());

    await assert.rejects(
      () =>
        service.authenticateWithCode({
          code: 'valid-code',
          redirectUri: 'https://evil.example/steal',
        }),
      (err: unknown) => {
        assert.ok(err instanceof RpcException);
        const body = err.getError() as { code: string; httpStatus: number };
        assert.equal(body.code, 'VALIDATION_ERROR');
        assert.equal(body.httpStatus, 400);
        return true;
      },
    );
  });

  it('menolak login jika email Google belum terverifikasi (OWASP A07)', async () => {
    const { prisma } = createInMemoryPrismaMock();
    const crypto = new TokenCryptoService(randomBytes(32).toString('hex'));
    const fakeGoogleClient: GoogleOAuthClientLike = {
      getToken: async () => ({
        tokens: { id_token: 'mock-id-token', access_token: 'mock-access' },
      }),
      verifyIdToken: async () => ({
        getPayload: () => ({
          iss: 'https://accounts.google.com',
          aud: 'test-client-id.apps.googleusercontent.com',
          iat: 1000,
          exp: 2000,
          sub: 'google-sub-unverified',
          email: 'unverified@example.com',
          email_verified: false,
        }),
      }),
    };

    const service = new GoogleAuthService(
      prisma,
      crypto,
      createTokenServiceMock(),
      fakeGoogleClient,
    );

    await assert.rejects(
      () => service.authenticateWithCode({ code: 'auth-code-123' }),
      (err: unknown) => {
        assert.ok(err instanceof RpcException);
        const body = err.getError() as { code: string; httpStatus: number };
        assert.equal(body.code, 'AUTH_EMAIL_NOT_VERIFIED');
        assert.equal(body.httpStatus, 403);
        return true;
      },
    );
  });

  it('membuat siswa baru + menyimpan token Google terenkripsi di DB', async () => {
    const { prisma, users, oauthAccounts } = createInMemoryPrismaMock();
    const crypto = new TokenCryptoService(randomBytes(32).toString('hex'));
    const fakeGoogleClient: GoogleOAuthClientLike = {
      getToken: async () => ({
        tokens: {
          id_token: 'mock-id-token',
          access_token: 'ya29.google-access-secret',
          refresh_token: '1//google-refresh-secret',
          token_type: 'Bearer',
          scope: 'openid email profile',
          expiry_date: Date.now() + 3600_000,
        },
      }),
      verifyIdToken: async () => ({
        getPayload: () => ({
          iss: 'https://accounts.google.com',
          aud: 'test-client-id.apps.googleusercontent.com',
          iat: 1000,
          exp: 2000,
          sub: 'google-sub-001',
          email: 'Siswa.Baru@Gmail.com',
          email_verified: true,
          name: 'Siswa Baru',
          picture: 'https://lh3.googleusercontent.com/avatar.png',
        }),
      }),
    };

    const service = new GoogleAuthService(
      prisma,
      crypto,
      createTokenServiceMock(),
      fakeGoogleClient,
    );

    const result = await service.authenticateWithCode({ code: 'auth-code-new' });

    assert.equal(result.isNewUser, true);
    assert.equal(result.email, 'siswa.baru@gmail.com');
    assert.equal(result.role, 'student');
    assert.equal(users.length, 1);
    assert.equal(oauthAccounts.length, 1);

    // Pastikan token Google tersimpan dalam bentuk terenkripsi (bukan plaintext)
    assert.ok(oauthAccounts[0].accessTokenEnc?.startsWith('v1:'));
    assert.ok(oauthAccounts[0].refreshTokenEnc?.startsWith('v1:'));
    assert.equal(
      crypto.decrypt(oauthAccounts[0].accessTokenEnc!),
      'ya29.google-access-secret',
    );
    assert.equal(
      crypto.decrypt(oauthAccounts[0].refreshTokenEnc!),
      '1//google-refresh-secret',
    );
  });

  it('menautkan (account linking) siswa email/password lama dan mempertahankan refresh token Google saat login ulang', async () => {
    const crypto = new TokenCryptoService(randomBytes(32).toString('hex'));
    const existingRefreshEnc = crypto.encrypt('1//old-google-refresh-token');

    const { prisma, users, oauthAccounts } = createInMemoryPrismaMock({
      users: [
        {
          id: 'existing-student-1',
          email: 'siswa@kabiru.id',
          username: 'siswa.lama',
          passwordHash: 'bcrypt-hash',
          fullName: 'Siswa Lama',
          avatarUrl: null,
          emailVerified: false,
          role: PrismaUserRole.STUDENT,
          isActive: true,
          deletedAt: null,
        },
      ],
    });

    const firstGoogleClient: GoogleOAuthClientLike = {
      getToken: async () => ({
        tokens: {
          id_token: 'mock-id-token',
          access_token: 'ya29.access-1',
          refresh_token: '1//old-google-refresh-token',
        },
      }),
      verifyIdToken: async () => ({
        getPayload: () => ({
          iss: 'https://accounts.google.com',
          aud: 'test-client-id.apps.googleusercontent.com',
          iat: 1000,
          exp: 2000,
          sub: 'google-sub-siswa',
          email: 'siswa@kabiru.id',
          email_verified: true,
          name: 'Siswa Lama',
          picture: 'https://lh3.googleusercontent.com/siswa.png',
        }),
      }),
    };

    const service1 = new GoogleAuthService(
      prisma,
      crypto,
      createTokenServiceMock(),
      firstGoogleClient,
    );
    const linked = await service1.authenticateWithCode({ code: 'code-1' });

    assert.equal(linked.isNewUser, false);
    assert.equal(linked.userId, 'existing-student-1');
    assert.equal(linked.role, 'student');
    assert.equal(users.length, 1);
    assert.equal(oauthAccounts.length, 1);

    // Simulasi login ulang di mana Google tidak mengirim refresh_token baru
    oauthAccounts[0].refreshTokenEnc = existingRefreshEnc;
    const secondGoogleClient: GoogleOAuthClientLike = {
      getToken: async () => ({
        tokens: {
          id_token: 'mock-id-token',
          access_token: 'ya29.access-2',
        },
      }),
      verifyIdToken: firstGoogleClient.verifyIdToken,
    };

    const service2 = new GoogleAuthService(
      prisma,
      crypto,
      createTokenServiceMock(),
      secondGoogleClient,
    );
    await service2.authenticateWithCode({ code: 'code-2' });

    assert.equal(oauthAccounts[0].refreshTokenEnc, existingRefreshEnc);
    assert.equal(crypto.decrypt(oauthAccounts[0].accessTokenEnc!), 'ya29.access-2');
  });

  it('menolak login Google OAuth untuk akun dashboard (teacher/developer/admin)', async () => {
    const crypto = new TokenCryptoService(randomBytes(32).toString('hex'));
    const { prisma } = createInMemoryPrismaMock({
      users: [
        {
          id: 'teacher-1',
          email: 'guru@kabiru.id',
          username: 'guru.penguji',
          passwordHash: 'bcrypt-hash',
          fullName: 'Guru Penguji',
          avatarUrl: null,
          emailVerified: true,
          role: PrismaUserRole.TEACHER,
          isActive: true,
          deletedAt: null,
        },
      ],
    });

    const fakeGoogleClient: GoogleOAuthClientLike = {
      getToken: async () => ({
        tokens: { id_token: 'mock-id-token', access_token: 'ya29.teacher' },
      }),
      verifyIdToken: async () => ({
        getPayload: () => ({
          iss: 'https://accounts.google.com',
          aud: 'test-client-id.apps.googleusercontent.com',
          iat: 1000,
          exp: 2000,
          sub: 'google-sub-teacher',
          email: 'guru@kabiru.id',
          email_verified: true,
        }),
      }),
    };

    const service = new GoogleAuthService(
      prisma,
      crypto,
      createTokenServiceMock(),
      fakeGoogleClient,
    );

    await assert.rejects(
      () => service.authenticateWithCode({ code: 'code-teacher' }),
      (err: unknown) => {
        assert.ok(err instanceof RpcException);
        const body = err.getError() as { code: string; httpStatus: number };
        assert.equal(body.code, 'AUTH_GOOGLE_NOT_ALLOWED_FOR_ROLE');
        assert.equal(body.httpStatus, 403);
        return true;
      },
    );
  });
});
