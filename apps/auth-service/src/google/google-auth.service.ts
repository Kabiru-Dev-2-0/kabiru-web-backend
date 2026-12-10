import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { OAuth2Client, type Credentials, type TokenPayload } from 'google-auth-library';
import { OAuthProvider, UserRole as PrismaUserRole, type Prisma } from '.prisma/auth-client';
import {
  createServiceError,
  type GoogleAuthRequest,
  type GoogleAuthSuccessResponse,
} from '@kabiru/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { TokenCryptoService } from '../crypto/token-crypto.service';
import { TokenService } from '../token/token.service';
import { isDashboardRole, toContractRole } from '../common/role.util';

export const GOOGLE_OAUTH_CLIENT_TOKEN = 'GOOGLE_OAUTH_CLIENT_OVERRIDE';

export interface GoogleOAuthClientLike {
  getToken(options: {
    code: string;
    redirect_uri: string;
  }): Promise<{ tokens: Credentials }>;
  verifyIdToken(options: {
    idToken: string;
    audience: string;
  }): Promise<{ getPayload(): TokenPayload | undefined }>;
}

@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger(GoogleAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: TokenCryptoService,
    private readonly tokenService: TokenService,
    @Optional()
    @Inject(GOOGLE_OAUTH_CLIENT_TOKEN)
    private readonly clientOverride?: GoogleOAuthClientLike,
  ) {}

  private getGoogleConfig() {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? '';
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
    const defaultRedirectUri =
      process.env.GOOGLE_REDIRECT_URI?.trim() || 'postmessage';

    const allowedRedirectUris = new Set<string>(['postmessage', defaultRedirectUri]);
    const extraUris = process.env.GOOGLE_ALLOWED_REDIRECT_URIS?.split(',') ?? [];
    for (const uri of extraUris) {
      const cleaned = uri.trim();
      if (cleaned) allowedRedirectUris.add(cleaned);
    }

    return { clientId, clientSecret, defaultRedirectUri, allowedRedirectUris };
  }

  private createOAuthClient(
    clientId: string,
    clientSecret: string,
    redirectUri: string,
  ): GoogleOAuthClientLike {
    if (this.clientOverride) {
      return this.clientOverride;
    }
    return new OAuth2Client(clientId, clientSecret, redirectUri);
  }

  /**
   * Opsi B (SPA Authorization Code Flow):
   * 1. Tukar authorization `code` dari frontend ke Google Token Endpoint.
   * 2. Verifikasi `id_token` (signature + audience + email_verified).
   * 3. Simpan / update `oauth_account` dengan Google access_token & refresh_token terenkripsi AES-256-GCM.
   * 4. Terbitkan pasangan JWT Kabiru (accessToken + refreshToken tersimpan hash di DB).
   */
  async authenticateWithCode(
    payload: Partial<GoogleAuthRequest>,
  ): Promise<GoogleAuthSuccessResponse> {
    const code = payload.code?.trim();
    if (!code) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Authorization code Google wajib diisi.',
          details: [{ field: 'code', reason: 'wajib diisi' }],
        }),
      );
    }

    const { clientId, clientSecret, defaultRedirectUri, allowedRedirectUris } =
      this.getGoogleConfig();

    if (!clientId || !clientSecret) {
      this.logger.error(
        'GOOGLE_CLIENT_ID atau GOOGLE_CLIENT_SECRET belum dikonfigurasi di environment.',
      );
      throw new RpcException(
        createServiceError({
          code: 'AUTH_GOOGLE_NOT_CONFIGURED',
          httpStatus: 503,
          message: 'Konfigurasi Google OAuth pada server belum lengkap.',
        }),
      );
    }

    const redirectUri = payload.redirectUri?.trim() || defaultRedirectUri;
    if (!allowedRedirectUris.has(redirectUri)) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'redirectUri tidak diizinkan.',
          details: [{ field: 'redirectUri', reason: 'tidak termasuk whitelist' }],
        }),
      );
    }

    const oauthClient = this.createOAuthClient(
      clientId,
      clientSecret,
      redirectUri,
    );

    let tokens: Credentials;
    try {
      const response = await oauthClient.getToken({
        code,
        redirect_uri: redirectUri,
      });
      tokens = response.tokens;
    } catch (error) {
      this.logger.warn(
        `Gagal menukar Google authorization code: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      throw new RpcException(
        createServiceError({
          code: 'AUTH_GOOGLE_EXCHANGE_FAILED',
          httpStatus: 401,
          message:
            'Authorization code Google tidak valid, sudah digunakan, atau kedaluwarsa.',
        }),
      );
    }

    if (!tokens.id_token) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_GOOGLE_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Google tidak mengembalikan id_token. Pastikan scope openid aktif.',
        }),
      );
    }

    let googleProfile: TokenPayload | undefined;
    try {
      const ticket = await oauthClient.verifyIdToken({
        idToken: tokens.id_token,
        audience: clientId,
      });
      googleProfile = ticket.getPayload();
    } catch {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_GOOGLE_INVALID_TOKEN',
          httpStatus: 401,
          message: 'Verifikasi id_token Google gagal.',
        }),
      );
    }

    const providerAccountId = googleProfile?.sub?.trim();
    const email = googleProfile?.email?.trim().toLowerCase();
    const emailVerified = googleProfile?.email_verified === true;

    if (!providerAccountId || !email) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_GOOGLE_INVALID_PROFILE',
          httpStatus: 401,
          message: 'Profil akun Google tidak lengkap (sub/email tidak ditemukan).',
        }),
      );
    }

    // OWASP A07: Jangan pernah auto-link akun dengan email Google yang belum terverifikasi
    if (!emailVerified) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_EMAIL_NOT_VERIFIED',
          httpStatus: 403,
          message: 'Email akun Google belum terverifikasi.',
        }),
      );
    }

    const fullName =
      googleProfile?.name?.trim() || email.split('@')[0] || 'Pengguna Kabiru';
    const avatarUrl = googleProfile?.picture?.trim() || null;

    const accessTokenEnc = tokens.access_token
      ? this.crypto.encrypt(tokens.access_token)
      : null;
    const refreshTokenEnc = tokens.refresh_token
      ? this.crypto.encrypt(tokens.refresh_token)
      : null;
    const tokenExpiresAt = tokens.expiry_date
      ? new Date(tokens.expiry_date)
      : null;

    const { user, isNewUser, tokenPair } = await this.prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const existingOAuth = await tx.oAuthAccount.findUnique({
          where: {
            provider_providerAccountId: {
              provider: OAuthProvider.GOOGLE,
              providerAccountId,
            },
          },
          include: { user: true },
        });

        let resolvedUser = existingOAuth?.user ?? null;
        let createdNew = false;

        if (existingOAuth && resolvedUser) {
          if (!resolvedUser.isActive || resolvedUser.deletedAt) {
            throw new RpcException(
              createServiceError({
                code: 'AUTH_ACCOUNT_INACTIVE',
                httpStatus: 403,
                message: 'Akun tidak aktif atau telah dinonaktifkan.',
              }),
            );
          }

          if (isDashboardRole(resolvedUser.role)) {
            throw new RpcException(
              createServiceError({
                code: 'AUTH_GOOGLE_NOT_ALLOWED_FOR_ROLE',
                httpStatus: 403,
                message:
                  'Akun dashboard (guru/developer/admin) wajib masuk menggunakan email dan password.',
              }),
            );
          }

          // Pertahankan refreshTokenEnc lama jika Google tidak mengirim refresh_token baru pada login ulang
          await tx.oAuthAccount.update({
            where: { id: existingOAuth.id },
            data: {
              accessTokenEnc: accessTokenEnc ?? existingOAuth.accessTokenEnc,
              refreshTokenEnc: refreshTokenEnc ?? existingOAuth.refreshTokenEnc,
              tokenType: tokens.token_type ?? existingOAuth.tokenType,
              scope: tokens.scope ?? existingOAuth.scope,
              tokenExpiresAt: tokenExpiresAt ?? existingOAuth.tokenExpiresAt,
            },
          });

          if (avatarUrl && !resolvedUser.avatarUrl) {
            resolvedUser = await tx.appUser.update({
              where: { id: resolvedUser.id },
              data: { avatarUrl },
            });
          }
        } else {
          // Cek apakah email sudah ada (Account Linking aman karena emailVerified === true)
          const existingByEmail = await tx.appUser.findUnique({
            where: { email },
          });

          if (existingByEmail) {
            if (!existingByEmail.isActive || existingByEmail.deletedAt) {
              throw new RpcException(
                createServiceError({
                  code: 'AUTH_ACCOUNT_INACTIVE',
                  httpStatus: 403,
                  message: 'Akun tidak aktif atau telah dinonaktifkan.',
                }),
              );
            }

            if (isDashboardRole(existingByEmail.role)) {
              throw new RpcException(
                createServiceError({
                  code: 'AUTH_GOOGLE_NOT_ALLOWED_FOR_ROLE',
                  httpStatus: 403,
                  message:
                    'Akun dashboard (guru/developer/admin) tidak diizinkan masuk melalui Google OAuth.',
                }),
              );
            }

            resolvedUser = await tx.appUser.update({
              where: { id: existingByEmail.id },
              data: {
                emailVerified: true,
                avatarUrl: existingByEmail.avatarUrl ?? avatarUrl,
              },
            });

            await tx.oAuthAccount.create({
              data: {
                userId: resolvedUser.id,
                provider: OAuthProvider.GOOGLE,
                providerAccountId,
                accessTokenEnc,
                refreshTokenEnc,
                tokenType: tokens.token_type ?? null,
                scope: tokens.scope ?? null,
                tokenExpiresAt,
              },
            });
          } else {
            // Registrasi publik LMS selalu role STUDENT (OWASP A01)
            resolvedUser = await tx.appUser.create({
              data: {
                email,
                passwordHash: null,
                fullName,
                avatarUrl,
                emailVerified: true,
                role: PrismaUserRole.STUDENT,
                isActive: true,
                oauthAccounts: {
                  create: {
                    provider: OAuthProvider.GOOGLE,
                    providerAccountId,
                    accessTokenEnc,
                    refreshTokenEnc,
                    tokenType: tokens.token_type ?? null,
                    scope: tokens.scope ?? null,
                    tokenExpiresAt,
                  },
                },
              },
            });
            createdNew = true;
          }
        }

        const pair = await this.tokenService.issueTokenPair(
          {
            id: resolvedUser.id,
            role: toContractRole(resolvedUser.role),
          },
          { tx },
        );

        return {
          user: resolvedUser,
          isNewUser: createdNew,
          tokenPair: pair,
        };
      },
    );

    this.logger.debug(
      `googleAuth userId=${user.id} role=${tokenPair.role} isNewUser=${isNewUser} hasGoogleRefresh=${Boolean(refreshTokenEnc)}`,
    );

    return {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      role: tokenPair.role,
      accessToken: tokenPair.accessToken,
      refreshToken: tokenPair.refreshToken,
      expiresIn: tokenPair.expiresIn,
      isNewUser,
    };
  }
}
