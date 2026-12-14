import { Injectable, Logger } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import * as bcrypt from 'bcryptjs';
import { UserRole as PrismaUserRole, type Prisma } from '.prisma/auth-client';
import {
  USER_ROLES,
  createServiceError,
  type AdminCreateUserRequest,
  type AuthSuccessResponse,
  type CheckUsernameAvailabilityRequest,
  type GoogleAuthRequest,
  type GoogleAuthSuccessResponse,
  type ListUsersQueryDto,
  type LoginRequest,
  type LogoutRequest,
  type RefreshRequest,
  type RegisterRequest,
  type UpdateUserRoleRequest,
  type VerifyTokenRequest,
  type VerifyTokenResponse,
  type UsernameAvailabilityResponse,
} from '@kabiru/contracts';
import { PrismaService } from './prisma/prisma.service';
import { TokenService } from './token/token.service';
import { GoogleAuthService } from './google/google-auth.service';
import { toContractRole, toPrismaRole } from './common/role.util';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BCRYPT_ROUNDS = 10;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokenService: TokenService,
    private readonly googleAuthService: GoogleAuthService,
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

  async login(payload: Partial<LoginRequest>): Promise<AuthSuccessResponse> {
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

    const updated = await this.prisma.appUser.update({
      where: { id: userId },
      data: { role: toPrismaRole(role) },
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

  async adminCreateUser(payload: Partial<AdminCreateUserRequest>) {
    const email = payload.email?.trim().toLowerCase();
    const password = payload.password;
    const fullName = payload.fullName?.trim();
    const role = payload.role;

    if (!email || !password || !fullName || !role) {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'email, password, fullName, dan role wajib diisi.',
          details: [{ field: 'body', reason: 'semua field wajib diisi' }],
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

    if (password.length < 8) {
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

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const created = await this.prisma.appUser.create({
      data: {
        email,
        fullName,
        role: toPrismaRole(role),
        passwordHash,
        emailVerified: true,
        isActive: true,
        mustChangePassword: role !== 'student',
      },
    });

    this.logger.log(`adminCreateUser userId=${created.id} role=${role}`);

    return {
      userId: created.id,
      email: created.email,
      fullName: created.fullName,
      role: toContractRole(created.role),
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }
}
