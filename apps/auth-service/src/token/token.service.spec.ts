import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JwtService } from '@nestjs/jwt';
import { UserRole as PrismaUserRole } from '.prisma/auth-client';
import type { PrismaService } from '../prisma/prisma.service';
import { TokenCryptoService } from '../crypto/token-crypto.service';
import { TokenService } from './token.service';

describe('TokenService', () => {
  it('menggunakan role aktif dari database saat memverifikasi access token', async () => {
    const jwtService = {
      verifyAsync: async () => ({
        sub: 'user-1',
        userId: 'user-1',
        role: 'admin',
        type: 'access',
      }),
    } as unknown as JwtService;
    const prisma = {
      appUser: {
        findUnique: async () => ({
          id: 'user-1',
          role: PrismaUserRole.STUDENT,
          isActive: true,
          deletedAt: null,
        }),
      },
    } as unknown as PrismaService;
    const service = new TokenService(
      jwtService,
      prisma,
      new TokenCryptoService(),
    );

    const result = await service.verifyAccessToken('access-token');

    assert.equal(result.role, 'student');
  });

  it('menolak access token milik akun nonaktif', async () => {
    const jwtService = {
      verifyAsync: async () => ({
        sub: 'user-1',
        userId: 'user-1',
        role: 'admin',
        type: 'access',
      }),
    } as unknown as JwtService;
    const prisma = {
      appUser: {
        findUnique: async () => ({
          id: 'user-1',
          role: PrismaUserRole.ADMIN,
          isActive: false,
          deletedAt: null,
        }),
      },
    } as unknown as PrismaService;
    const service = new TokenService(
      jwtService,
      prisma,
      new TokenCryptoService(),
    );

    await assert.rejects(
      () => service.verifyAccessToken('access-token'),
      (error: unknown) => JSON.stringify(error).includes('AUTH_ACCOUNT_INACTIVE'),
    );
  });
});
