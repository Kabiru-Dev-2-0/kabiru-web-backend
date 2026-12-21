import { Injectable, Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import * as bcrypt from 'bcryptjs';
import { UserRole as PrismaUserRole, type Prisma } from '.prisma/auth-client';
import {
  USER_ROLES,
  createServiceError,
  type ActivateAccountRequest,
  type ActivateAccountResponse,
  type AdminCreateUserRequest,
  type AdminCreateUserResponse,
  type AdminResendActivationRequest,
  type AdminResetMfaRequest,
  type AuthSuccessResponse,
  type CheckUsernameAvailabilityRequest,
  type GoogleAuthRequest,
  type GoogleAuthSuccessResponse,
  type ListUsersQueryDto,
  type LoginRequest,
  type LoginResponse,
  type LogoutRequest,
  type MfaDisableRequest,
  type MfaEnableRequest,
  type MfaSetupRequest,
  type MfaSetupResponse,
  type MfaVerifyRequest,
  type PublicProfilesQueryDto,
  type PublicUserProfileDto,
  type RefreshRequest,
  type RegisterRequest,
  type UpdateUserRoleRequest,
  type UserRole,
  type VerifyTokenRequest,
  type VerifyTokenResponse,
  type UsernameAvailabilityResponse,
  type OnboardRequest,
  type OnboardResponse,
} from '@kabiru/contracts';
import { PrismaService } from './prisma/prisma.service';
import { TokenService } from './token/token.service';
import { GoogleAuthService } from './google/google-auth.service';
import { toContractRole, toPrismaRole } from './common/role.util';
import { randomBytes } from 'node:crypto';
import { TotpService } from './mfa/totp.service';
import { MailerService } from './mail/mailer.service';
import { TokenCryptoService } from './crypto/token-crypto.service';

const ACTIVATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam
const MFA_ISSUER = 'Kabiru Dashboard';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BCRYPT_ROUNDS = 10;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokenService: TokenService,
    private readonly googleAuthService: GoogleAuthService,
    private readonly totp: TotpService,
    private readonly mailer: MailerService,
    private readonly crypto: TokenCryptoService,
  ) {}

  async register(
    payload: Partial<RegisterRequest>,
  ): Promise<AuthSuccessResponse> {
    const email = payload.email?.trim().toLowerCase();
    const password = payload.password;
    const username = payload.username?.trim().toLowerCase();
    const avatarUrl = payload.avatarUrl?.trim() || null;

    if (!email || !password || !username) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Data pendaftaran tidak valid.',
          details: [
            { field: 'body', reason: 'email, password, dan username wajib diisi.' },
          ],
        }),
      );
    }

    if (username.length > 100) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Username terlalu panjang.',
          details: [{ field: 'username', reason: 'maksimal 100 karakter' }],
        }),
      );
    }

    if (!EMAIL_REGEX.test(email)) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Format email tidak valid.',
          details: [{ field: 'email', reason: 'format tidak valid' }],
        }),
      );
    }

    if (password.length < 8) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Password terlalu pendek.',
          details: [{ field: 'password', reason: 'minimal 8 karakter' }],
        }),
      );
    }

    const existing = await this.prisma.appUser.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_EMAIL_TAKEN',
          httpStatus: 409,
          message: 'Email sudah terdaftar.',
        }),
      );
    }

    const existingUsername = await this.prisma.appUser.findUnique({
      where: { username },
      select: { id: true },
    });

    if (existingUsername) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_USERNAME_TAKEN',
          httpStatus: 409,
          message: 'Username sudah digunakan.',
        }),
      );
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    // Kebijakan Keamanan (OWASP A01): registrasi publik selalu role STUDENT
    const { user, tokens } = await this.prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        const created = await tx.appUser.create({
          data: {
            email,
            username,
            fullName: username,
            avatarUrl,
            schoolName: payload.schoolName ?? null,
            educationLevel: payload.educationLevel ?? null,
            passwordHash,
            role: PrismaUserRole.STUDENT,
            emailVerified: false,
            isActive: true,
          },
        });

        const pair = await this.tokenService.issueTokenPair(
          { id: created.id, role: toContractRole(created.role) },
          { tx },
        );

        return { user: created, tokens: pair };
      },
    );

    this.logger.debug(`register userId=${user.id} role=${tokens.role}`);

    return {
      userId: user.id,
      role: tokens.role,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
    };
  }

  async checkUsernameAvailability(
    payload: Partial<CheckUsernameAvailabilityRequest>,
  ): Promise<UsernameAvailabilityResponse> {
    const username = payload.username?.trim().toLowerCase();

    if (!username || username.length > 100) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Username tidak valid.',
          details: [
            {
              field: 'username',
              reason: username ? 'maksimal 100 karakter' : 'wajib diisi',
            },
          ],
        }),
      );
    }

    const existing = await this.prisma.appUser.findUnique({
      where: { username },
      select: { id: true },
    });

    return { username, available: !existing };
  }

  async login(payload: Partial<LoginRequest>): Promise<LoginResponse> {
    const identifier = payload.email?.trim().toLowerCase();
    const password = payload.password;

    if (!identifier || !password) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Email dan password wajib diisi.',
        }),
      );
    }

    // Mendukung login menggunakan email maupun username (sesuai ERD app_user)
    const user = await this.prisma.appUser.findFirst({
      where: {
        OR: [{ email: identifier }, { username: identifier }],
      },
    });

    if (!user || !user.passwordHash) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_CREDENTIALS',
          httpStatus: 401,
          message: 'Email atau password tidak valid.',
        }),
      );
    }

    if (!user.isActive || user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_ACCOUNT_INACTIVE',
          httpStatus: 403,
          message: 'Akun tidak aktif atau telah dinonaktifkan.',
        }),
      );
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_CREDENTIALS',
          httpStatus: 401,
          message: 'Email atau password tidak valid.',
        }),
      );
    }

    const role = toContractRole(user.role);

    if (user.mfaEnabled) {
      const challenge = await this.tokenService.issueMfaToken({
        id: user.id,
        role,
      });

      this.logger.debug(`login mfaRequired userId=${user.id} role=${role}`);

      return {
        mfaRequired: true,
        mfaToken: challenge.mfaToken,
        expiresIn: challenge.expiresIn,
      };
    }

    const tokens = await this.tokenService.issueTokenPair({
      id: user.id,
      role,
    });

    this.logger.debug(`login userId=${user.id} role=${role}`);

    return {
      userId: user.id,
      role,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
    };
  }

  async googleAuth(
    payload: Partial<GoogleAuthRequest>,
  ): Promise<GoogleAuthSuccessResponse> {
    return this.googleAuthService.authenticateWithCode(payload);
  }

  async refresh(
    payload: Partial<RefreshRequest>,
  ): Promise<AuthSuccessResponse> {
    return this.tokenService.rotateRefreshToken(payload.refreshToken);
  }

  async logout(
    payload: Partial<LogoutRequest>,
  ): Promise<{ loggedOut: true }> {
    return this.tokenService.revokeRefreshToken(payload.refreshToken);
  }

  async verify(
    payload: Partial<VerifyTokenRequest>,
  ): Promise<VerifyTokenResponse> {
    return this.tokenService.verifyAccessToken(payload.accessToken);
  }

  async updateRole(payload: Partial<UpdateUserRoleRequest>) {
    const userId = payload.userId?.trim();
    const role = payload.role;

    if (!userId || !role) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'userId dan role wajib diisi.',
          details: [{ field: 'body', reason: 'userId dan role harus disediakan.' }],
        }),
      );
    }

    if (!USER_ROLES.includes(role)) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: `Role '${role}' tidak valid. Pilihan role: ${USER_ROLES.join(', ')}.`,
          details: [{ field: 'role', reason: 'role tidak dikenal' }],
        }),
      );
    }

    const existing = await this.prisma.appUser.findFirst({
      where: { id: userId, deletedAt: null },
    });

    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'User tidak ditemukan.',
        }),
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const updatedUser = await tx.appUser.update({
        where: { id: userId },
        data: { role: toPrismaRole(role) },
      });
      await this.tokenService.revokeAllUserTokens(userId, tx);
      return updatedUser;
    });

    this.logger.log(`updateRole userId=${userId} newRole=${role}`);

    return {
      userId: updated.id,
      email: updated.email,
      fullName: updated.fullName,
      role: toContractRole(updated.role),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async listUsers(payload: Partial<ListUsersQueryDto>) {
    const filterRole = payload.role;
    const filterSearch = payload.search?.trim();

    const where: Prisma.AppUserWhereInput = {
      deletedAt: null,
      ...(filterRole && USER_ROLES.includes(filterRole)
        ? { role: toPrismaRole(filterRole) }
        : {}),
      ...(filterSearch
        ? {
            OR: [
              { email: { contains: filterSearch, mode: 'insensitive' } },
              { username: { contains: filterSearch, mode: 'insensitive' } },
              { fullName: { contains: filterSearch, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.appUser.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((u) => ({
      userId: u.id,
      email: u.email,
      username: u.username,
      fullName: u.fullName,
      role: toContractRole(u.role),
      isActive: u.isActive,
      createdAt: u.createdAt.toISOString(),
      updatedAt: u.updatedAt.toISOString(),
    }));
  }

  /**
   * Internal Service-to-Service: ambil profil publik minimal (tanpa email/PII)
   * berdasarkan daftar userIds untuk memperkaya leaderboard & profil siswa saat user-service in-memory kosong.
   */
  async getPublicProfiles(
    payload: Partial<PublicProfilesQueryDto>,
  ): Promise<PublicUserProfileDto[]> {
    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const rawIds = Array.isArray(payload?.userIds) ? payload.userIds : [];
    const uniqueIds = Array.from(
      new Set(
        rawIds
          .map((id) => (typeof id === 'string' ? id.trim() : ''))
          .filter((id) => uuidPattern.test(id)),
      ),
    ).slice(0, 100);

    if (uniqueIds.length === 0) {
      return [];
    }

    const rows = await this.prisma.appUser.findMany({
      where: {
        id: { in: uniqueIds },
        deletedAt: null,
      },
      select: {
        id: true,
        fullName: true,
        username: true,
        avatarUrl: true,
        educationLevel: true,
      },
    });

    return rows.map((u) => ({
      userId: u.id,
      fullName: u.fullName,
      username: u.username,
      avatarUrl: u.avatarUrl,
      educationLevel: u.educationLevel,
    }));
  }

  private buildActivationUrl(rawToken: string): string {
    const base = (process.env.DASHBOARD_BASE_URL ?? 'http://localhost:3002')
      .trim()
      .replace(/\/+$/, '');
    return `${base}/activate?token=${encodeURIComponent(rawToken)}`;
  }

  private async issueActivationToken(user: {
    id: string;
    email: string;
    fullName: string;
    role: UserRole;
  }): Promise<Date> {
    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.crypto.sha256(rawToken);
    const expiresAt = new Date(Date.now() + ACTIVATION_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      // Hanguskan token lama yang belum terpakai agar hanya link terbaru yang valid
      await tx.activationToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });

      await tx.activationToken.create({
        data: { userId: user.id, tokenHash, expiresAt },
      });
    });

    await this.mailer.sendActivationEmail({
      to: user.email,
      fullName: user.fullName,
      role: user.role,
      activationUrl: this.buildActivationUrl(rawToken),
      expiresAt,
    });

    return expiresAt;
  }

  async adminCreateUser(
    payload: Partial<AdminCreateUserRequest>,
  ): Promise<AdminCreateUserResponse> {
    const email = payload.email?.trim().toLowerCase();
    const password = payload.password;
    const fullName = payload.fullName?.trim();
    const role = payload.role;

    if (!email || !fullName || !role) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'email, fullName, dan role wajib diisi.',
          details: [{ field: 'body', reason: 'email, fullName, dan role wajib diisi' }],
        }),
      );
    }

    if (!USER_ROLES.includes(role)) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: `Role '${role}' tidak valid. Pilihan role: ${USER_ROLES.join(', ')}.`,
          details: [{ field: 'role', reason: 'role tidak dikenal' }],
        }),
      );
    }

    if (!EMAIL_REGEX.test(email)) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Format email tidak valid.',
          details: [{ field: 'email', reason: 'format tidak valid' }],
        }),
      );
    }

    if (password !== undefined && password.length < 8) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Password terlalu pendek (minimal 8 karakter).',
          details: [{ field: 'password', reason: 'minimal 8 karakter' }],
        }),
      );
    }

    const existing = await this.prisma.appUser.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_EMAIL_TAKEN',
          httpStatus: 409,
          message: 'Email sudah terdaftar.',
        }),
      );
    }

    const activationRequired = !password;
    const passwordHash = password
      ? await bcrypt.hash(password, BCRYPT_ROUNDS)
      : null;

    const created = await this.prisma.appUser.create({
      data: {
        email,
        fullName,
        role: toPrismaRole(role),
        passwordHash,
        emailVerified: !activationRequired,
        isActive: !activationRequired,
        mustChangePassword: activationRequired || role !== 'student',
      },
    });

    let activationExpiresAt: string | undefined;
    if (activationRequired) {
      const expiresAt = await this.issueActivationToken({
        id: created.id,
        email: created.email,
        fullName: created.fullName,
        role,
      });
      activationExpiresAt = expiresAt.toISOString();
    }

    this.logger.log(
      `adminCreateUser userId=${created.id} role=${role} activationRequired=${activationRequired}`,
    );

    return {
      userId: created.id,
      email: created.email,
      fullName: created.fullName,
      role: toContractRole(created.role),
      isActive: created.isActive,
      activationRequired,
      activationExpiresAt,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  async adminResendActivation(payload: Partial<AdminResendActivationRequest>) {
    const userId = payload.userId?.trim();
    if (!userId) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'userId wajib diisi.',
        }),
      );
    }

    const user = await this.prisma.appUser.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Pengguna tidak ditemukan.',
        }),
      );
    }

    if (user.isActive && user.passwordHash) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_ALREADY_ACTIVE',
          httpStatus: 409,
          message: 'Akun pengguna sudah aktif.',
        }),
      );
    }

    const expiresAt = await this.issueActivationToken({
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: toContractRole(user.role),
    });

    this.logger.log(`adminResendActivation userId=${user.id}`);

    return {
      userId: user.id,
      email: user.email,
      activationExpiresAt: expiresAt.toISOString(),
    };
  }

  async activateAccount(
    payload: Partial<ActivateAccountRequest>,
  ): Promise<ActivateAccountResponse> {
    const rawToken = payload.token?.trim();
    const password = payload.password;

    if (!rawToken || !password) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'token dan password wajib diisi.',
        }),
      );
    }

    if (password.length < 8) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Password minimal 8 karakter.',
          details: [{ field: 'password', reason: 'minimal 8 karakter' }],
        }),
      );
    }

    const tokenHash = this.crypto.sha256(rawToken);
    const record = await this.prisma.activationToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!record || record.usedAt || record.user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_ACTIVATION_TOKEN_INVALID',
          httpStatus: 400,
          message: 'Token aktivasi tidak valid atau sudah digunakan.',
        }),
      );
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_ACTIVATION_TOKEN_EXPIRED',
          httpStatus: 400,
          message: 'Token aktivasi telah kedaluwarsa. Minta Admin mengirim ulang link.',
        }),
      );
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.activationToken.update({
        where: { id: record.id },
        data: { usedAt: now },
      });

      await tx.appUser.update({
        where: { id: record.userId },
        data: {
          passwordHash,
          isActive: true,
          emailVerified: true,
          mustChangePassword: false,
        },
      });

      await this.tokenService.revokeAllUserTokens(record.userId, tx);
    });

    this.logger.log(`activateAccount userId=${record.userId}`);

    return {
      userId: record.userId,
      email: record.user.email,
      activated: true,
    };
  }

  async setupMfa(payload: Partial<MfaSetupRequest>): Promise<MfaSetupResponse> {
    const userId = payload.userId?.trim();
    if (!userId) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'userId wajib diisi.',
        }),
      );
    }

    const user = await this.prisma.appUser.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Pengguna tidak ditemukan atau tidak aktif.',
        }),
      );
    }

    if (user.mfaEnabled) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_MFA_ALREADY_ENABLED',
          httpStatus: 409,
          message: 'MFA sudah aktif pada akun ini.',
        }),
      );
    }

    const secret = this.totp.generateSecret();
    const mfaSecretEnc = this.crypto.encrypt(secret);

    await this.prisma.appUser.update({
      where: { id: user.id },
      data: { mfaSecretEnc, mfaEnabled: false },
    });

    return {
      secret,
      otpauthUrl: this.totp.buildOtpAuthUrl({
        issuer: MFA_ISSUER,
        accountName: user.email,
        secret,
      }),
    };
  }

  async enableMfa(payload: Partial<MfaEnableRequest>) {
    const userId = payload.userId?.trim();
    const code = payload.code?.trim();

    if (!userId || !code) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'userId dan code OTP wajib diisi.',
        }),
      );
    }

    const user = await this.prisma.appUser.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Pengguna tidak ditemukan.',
        }),
      );
    }

    if (user.mfaEnabled) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_MFA_ALREADY_ENABLED',
          httpStatus: 409,
          message: 'MFA sudah aktif.',
        }),
      );
    }

    if (!user.mfaSecretEnc) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_MFA_NOT_SETUP',
          httpStatus: 400,
          message: 'Lakukan setup MFA terlebih dahulu.',
        }),
      );
    }

    const secret = this.crypto.decrypt(user.mfaSecretEnc);
    if (!this.totp.verifyCode(secret, code)) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_MFA_INVALID_CODE',
          httpStatus: 401,
          message: 'Kode OTP tidak valid.',
        }),
      );
    }

    await this.prisma.appUser.update({
      where: { id: user.id },
      data: { mfaEnabled: true },
    });

    this.logger.log(`enableMfa userId=${user.id}`);

    return { mfaEnabled: true };
  }

  async verifyMfaLogin(
    payload: Partial<MfaVerifyRequest>,
  ): Promise<AuthSuccessResponse> {
    const mfaToken = payload.mfaToken?.trim();
    const code = payload.code?.trim();

    if (!mfaToken || !code) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'mfaToken dan code OTP wajib diisi.',
        }),
      );
    }

    const claims = await this.tokenService.verifyMfaToken(mfaToken);
    const user = await this.prisma.appUser.findUnique({
      where: { id: claims.userId },
    });

    if (!user || !user.isActive || user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_ACCOUNT_INACTIVE',
          httpStatus: 403,
          message: 'Akun tidak aktif.',
        }),
      );
    }

    if (!user.mfaEnabled || !user.mfaSecretEnc) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_MFA_NOT_ENABLED',
          httpStatus: 400,
          message: 'MFA tidak aktif pada akun ini.',
        }),
      );
    }

    const secret = this.crypto.decrypt(user.mfaSecretEnc);
    if (!this.totp.verifyCode(secret, code)) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_MFA_INVALID_CODE',
          httpStatus: 401,
          message: 'Kode OTP tidak valid.',
        }),
      );
    }

    const role = toContractRole(user.role);
    const tokens = await this.tokenService.issueTokenPair({
      id: user.id,
      role,
    });

    this.logger.debug(`verifyMfaLogin userId=${user.id} role=${role}`);

    return {
      userId: user.id,
      role,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
    };
  }

  async disableMfa(payload: Partial<MfaDisableRequest>) {
    const userId = payload.userId?.trim();
    const password = payload.password;
    const code = payload.code?.trim();

    if (!userId || !password || !code) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'password dan code OTP wajib diisi untuk menonaktifkan MFA.',
        }),
      );
    }

    const user = await this.prisma.appUser.findUnique({ where: { id: userId } });
    if (!user || !user.passwordHash || user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_CREDENTIALS',
          httpStatus: 401,
          message: 'Kredensial tidak valid.',
        }),
      );
    }

    if (!user.mfaEnabled || !user.mfaSecretEnc) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_MFA_NOT_ENABLED',
          httpStatus: 400,
          message: 'MFA belum aktif pada akun ini.',
        }),
      );
    }

    const passwordMatch = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatch) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_INVALID_CREDENTIALS',
          httpStatus: 401,
          message: 'Password tidak valid.',
        }),
      );
    }

    const secret = this.crypto.decrypt(user.mfaSecretEnc);
    if (!this.totp.verifyCode(secret, code)) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_MFA_INVALID_CODE',
          httpStatus: 401,
          message: 'Kode OTP tidak valid.',
        }),
      );
    }

    await this.prisma.appUser.update({
      where: { id: user.id },
      data: { mfaEnabled: false, mfaSecretEnc: null },
    });

    this.logger.log(`disableMfa userId=${user.id}`);

    return { mfaEnabled: false };
  }

  async adminResetMfa(payload: Partial<AdminResetMfaRequest>) {
    const userId = payload.userId?.trim();
    if (!userId) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'userId wajib diisi.',
        }),
      );
    }

    const user = await this.prisma.appUser.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Pengguna tidak ditemukan.',
        }),
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.appUser.update({
        where: { id: user.id },
        data: { mfaEnabled: false, mfaSecretEnc: null },
      });
      await this.tokenService.revokeAllUserTokens(user.id, tx);
    });

    this.logger.log(`adminResetMfa userId=${user.id}`);
    
    return { userId: user.id, mfaEnabled: false };
  }

  async onboard(payload: Partial<OnboardRequest>): Promise<OnboardResponse> {
    const userId = payload.userId?.trim();
    if (!userId) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'userId wajib diisi.',
          details: [{ field: 'userId', reason: 'wajib diisi' }],
        }),
      );
    }

    const user = await this.prisma.appUser.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || user.deletedAt) {
      throw new RpcException(
        createServiceError({
          code: 'AUTH_ACCOUNT_INACTIVE',
          httpStatus: 403,
          message: 'Akun tidak aktif.',
        }),
      );
    }

    // Explicit allowlist — mencegah Mass Assignment (role, isActive, mfaEnabled, dll. tidak mungkin tertimpa)
    const updateData: Prisma.AppUserUpdateInput = {};

    if (payload.fullName !== undefined) {
      const fullName = payload.fullName.trim();
      if (fullName.length < 2 || fullName.length > 150) {
        throw new RpcException(
          createServiceError({
            code: 'VALIDATION_ERROR',
            httpStatus: 400,
            message: 'fullName harus 2–150 karakter.',
            details: [{ field: 'fullName', reason: 'panjang 2–150 karakter' }],
          }),
        );
      }
      updateData.fullName = fullName;
    }

    if (payload.username !== undefined) {
      const username = payload.username.trim().toLowerCase();
      if (!username || username.length > 100) {
        throw new RpcException(
          createServiceError({
            code: 'VALIDATION_ERROR',
            httpStatus: 400,
            message: 'Username tidak valid (maksimal 100 karakter).',
            details: [{ field: 'username', reason: 'maksimal 100 karakter' }],
          }),
        );
      }
      if (username !== user.username) {
        const taken = await this.prisma.appUser.findUnique({
          where: { username },
          select: { id: true },
        });
        if (taken && taken.id !== userId) {
          throw new RpcException(
            createServiceError({
              code: 'AUTH_USERNAME_TAKEN',
              httpStatus: 409,
              message: 'Username sudah digunakan.',
            }),
          );
        }
      }
      updateData.username = username;
    }

    if (payload.avatarUrl !== undefined) {
      updateData.avatarUrl = payload.avatarUrl ? payload.avatarUrl.trim() : null;
    }

    if (payload.schoolName !== undefined) {
      updateData.schoolName = payload.schoolName ? payload.schoolName.trim() : null;
    }

    if (payload.educationLevel !== undefined) {
      const allowedLevels = ['SD', 'SMP', 'SMA'] as const;
      if (
        payload.educationLevel !== null &&
        !allowedLevels.includes(payload.educationLevel)
      ) {
        throw new RpcException(
          createServiceError({
            code: 'VALIDATION_ERROR',
            httpStatus: 400,
            message: 'educationLevel harus SD, SMP, atau SMA.',
            details: [{ field: 'educationLevel', reason: 'nilai tidak valid' }],
          }),
        );
      }
      updateData.educationLevel = payload.educationLevel;
    }

    if (Object.keys(updateData).length === 0) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Minimal satu field onboarding harus diisi.',
        }),
      );
    }

    const updated = await this.prisma.appUser.update({
      where: { id: userId },
      data: updateData,
      select: {
        id: true,
        fullName: true,
        username: true,
        avatarUrl: true,
        schoolName: true,
        educationLevel: true,
        updatedAt: true,
      },
    });

    this.logger.log(`onboard updated userId=${updated.id}`);

    return {
      userId: updated.id,
      fullName: updated.fullName,
      username: updated.username,
      avatarUrl: updated.avatarUrl,
      schoolName: updated.schoolName,
      educationLevel: updated.educationLevel,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }
}
