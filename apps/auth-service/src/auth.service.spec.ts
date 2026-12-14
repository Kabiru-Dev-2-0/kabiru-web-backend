import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UserRole as PrismaUserRole } from '.prisma/auth-client';
import { AuthService } from './auth.service';
import type { GoogleAuthService } from './google/google-auth.service';
import type { PrismaService } from './prisma/prisma.service';
import type { TokenService } from './token/token.service';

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
});
