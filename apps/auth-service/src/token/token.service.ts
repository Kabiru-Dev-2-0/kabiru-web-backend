import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { RpcException } from '@nestjs/microservices';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '.prisma/auth-client';
import {
  createServiceError,
  type AuthSuccessResponse,
  type AuthTokenPayload,
  type UserRole,
  type VerifyTokenResponse,
} from '@kabiru/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { TokenCryptoService } from '../crypto/token-crypto.service';
import { toContractRole } from '../common/role.util';

const ACCESS_EXPIRES_IN_SECONDS = 15 * 60; // 15 menit
const REFRESH_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60; // 7 hari
const MFA_EXPIRES_IN_SECONDS = 5 * 60; // 5 menit

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly crypto: TokenCryptoService,
  ) {}

  private getAccessSecret(): string {
    const secret =
      process.env.JWT_ACCESS_SECRET?.trim() || process.env.JWT_SECRET?.trim();
    if (secret) return secret;

    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_ACCESS_SECRET wajib diisi pada production.');
    }
    return 'dev-access-secret-change-me';
  }

  private getRefreshSecret(): string {
    const secret = process.env.JWT_REFRESH_SECRET?.trim();
    if (secret) return secret;

    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_REFRESH_SECRET wajib diisi pada production.');
    }
    // Di dev, bedakan dari access secret agar access token tidak bisa disalahgunakan sebagai refresh token
    return `${this.getAccessSecret()}::refresh`;
  }

  private getMfaSecret(): string {
    const secret = process.env.JWT_MFA_SECRET?.trim();
    if (secret) return secret;

    if (process.env.NODE_ENV === 'production') {
      throw new Error('JWT_MFA_SECRET wajib diisi pada production.');
    }
    return `${this.getAccessSecret()}::mfa`;
  }

    async issueMfaToken(user: {
    id: string;
    role: UserRole;
  }): Promise<{ mfaToken: string; expiresIn: number }> {
    const payload: AuthTokenPayload = {
      sub: user.id,
      userId: user.id,
      role: user.role,
      type: 'mfa',
    };

    const mfaToken = await this.jwtService.signAsync(payload, {
      secret: this.getMfaSecret(),
      expiresIn: MFA_EXPIRES_IN_SECONDS,
    });

    return { mfaToken, expiresIn: MFA_EXPIRES_IN_SECONDS };
  }

  async verifyMfaToken(
    mfaToken?: string,
  ): Promise<{ userId: string; role: UserRole }> {
    if (!mfaToken) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'MFA token tidak ada.',
        }),
      );
    }

    try {
      const decoded = await this.jwtService.verifyAsync<AuthTokenPayload>(
        mfaToken,
        { secret: this.getMfaSecret() },
      );

      if (decoded.type !== 'mfa' || !decoded.userId || !decoded.role) {
        throw new Error('Invalid token type');
      }

      return { userId: decoded.userId, role: decoded.role };
    } catch {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'MFA token tidak valid atau telah kedaluwarsa.',
        }),
      );
    }
  }

  async revokeAllUserTokens(
    userId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    await db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async issueTokenPair(
    user: { id: string; role: UserRole },
    options?: {
      familyId?: string;
      tx?: Prisma.TransactionClient;
    },
  ): Promise<AuthSuccessResponse & { tokenId: string }> {
    const db = options?.tx ?? this.prisma;
    const tokenId = randomUUID();
    const familyId = options?.familyId ?? randomUUID();

    const accessPayload: AuthTokenPayload = {
      sub: user.id,
      userId: user.id,
      role: user.role,
      type: 'access',
    };

    const refreshPayload: AuthTokenPayload = {
      sub: user.id,
      userId: user.id,
      role: user.role,
      type: 'refresh',
      jti: tokenId,
    };

    const accessToken = await this.jwtService.signAsync(accessPayload, {
      secret: this.getAccessSecret(),
      expiresIn: ACCESS_EXPIRES_IN_SECONDS,
    });

    const refreshToken = await this.jwtService.signAsync(refreshPayload, {
      secret: this.getRefreshSecret(),
      expiresIn: REFRESH_EXPIRES_IN_SECONDS,
    });

    const tokenHash = this.crypto.sha256(refreshToken);
    const expiresAt = new Date(Date.now() + REFRESH_EXPIRES_IN_SECONDS * 1000);

    await db.refreshToken.create({
      data: {
        id: tokenId,
        userId: user.id,
        familyId,
        tokenHash,
        expiresAt,
      },
    });

    return {
      tokenId,
      userId: user.id,
      role: user.role,
      accessToken,
      refreshToken,
      expiresIn: ACCESS_EXPIRES_IN_SECONDS,
    };
  }

  async verifyAccessToken(accessToken?: string): Promise<VerifyTokenResponse> {
    if (!accessToken) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Token tidak ada.',
        }),
      );
    }

    try {
      const decoded = await this.jwtService.verifyAsync<AuthTokenPayload>(
        accessToken,
        { secret: this.getAccessSecret() },
      );

      if (decoded.type !== 'access' || !decoded.userId) {
        throw new RpcException(
          createServiceError({
            code: 'AUTH_INVALID_TOKEN',
            httpStatus: 401,
            message: 'Token tidak valid.',
          }),
        );
      }

      const user = await this.prisma.appUser.findUnique({
        where: { id: decoded.userId },
        select: {
          id: true,
          role: true,
          isActive: true,
          deletedAt: true,
        },
      });

      if (!user || !user.isActive || user.deletedAt) {
        throw new RpcException(
          createServiceError({
            code: 'AUTH_ACCOUNT_INACTIVE',
            httpStatus: 403,
            message: 'Akun tidak aktif atau telah dinonaktifkan.',
          }),
        );
      }

      return {
        valid: true,
        userId: user.id,
        role: toContractRole(user.role),
      };
    } catch (error) {
      if (error instanceof RpcException) {
        throw error;
      }
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Token tidak valid atau kedaluwarsa.',
        }),
      );
    }
  }

  /**
   * Refresh Token Rotation + Reuse Detection:
   * - Setiap refresh token hanya berlaku sekali pakai.
   * - Jika refresh token yang sudah di-revoke dipakai ulang, seluruh token pada familyId tersebut
   *   langsung dicabut untuk mencegah session hijacking.
   */
  async rotateRefreshToken(
    rawRefreshToken?: string,
  ): Promise<AuthSuccessResponse> {
    if (!rawRefreshToken) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Refresh token wajib diisi.',
        }),
      );
    }

    let decoded: AuthTokenPayload;
    try {
      decoded = await this.jwtService.verifyAsync<AuthTokenPayload>(
        rawRefreshToken,
        { secret: this.getRefreshSecret() },
      );
    } catch {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Refresh token tidak valid atau kedaluwarsa.',
        }),
      );
    }

    if (decoded.type !== 'refresh' || !decoded.userId) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Token tidak valid untuk refresh.',
        }),
      );
    }

    const tokenHash = this.crypto.sha256(rawRefreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!stored || !stored.user) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Refresh token tidak ditemukan.',
        }),
      );
    }

    if (!stored.user.isActive || stored.user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_ACCOUNT_INACTIVE',
          httpStatus: 403,
          message: 'Akun tidak aktif atau telah dinonaktifkan.',
        }),
      );
    }

    // Deteksi token reuse (potensi pencurian token) -> cabut seluruh family sesi terkait
    if (stored.revokedAt) {
      this.logger.warn(
        `Terdeteksi refresh token reuse untuk userId=${stored.userId} familyId=${stored.familyId}; mencabut seluruh sesi dalam family.`,
      );
      await this.prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Refresh token sudah dicabut. Silakan login kembali.',
        }),
      );
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Refresh token sudah kedaluwarsa.',
        }),
      );
    }

    const currentRole = toContractRole(stored.user.role);

    const rotated = await this.prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const nextPair = await this.issueTokenPair(
          { id: stored.user.id, role: currentRole },
          { familyId: stored.familyId, tx },
        );

        await tx.refreshToken.update({
          where: { id: stored.id },
          data: {
            revokedAt: new Date(),
            replacedByTokenId: nextPair.tokenId,
          },
        });

        return nextPair;
      },
    );

    return {
      userId: rotated.userId,
      role: rotated.role,
      accessToken: rotated.accessToken,
      refreshToken: rotated.refreshToken,
      expiresIn: rotated.expiresIn,
    };
  }

  async revokeRefreshToken(
    rawRefreshToken?: string,
  ): Promise<{ loggedOut: true }> {
    if (!rawRefreshToken) {
      return { loggedOut: true };
    }

    const tokenHash = this.crypto.sha256(rawRefreshToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    return { loggedOut: true };
  }
}
