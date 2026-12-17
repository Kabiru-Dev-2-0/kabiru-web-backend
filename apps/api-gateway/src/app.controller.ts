import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpException,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Redirect,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'node:crypto';
import { firstValueFrom, timeout as rxTimeout, TimeoutError } from 'rxjs';
import {
  ADMIN_ROLES,
  AUTH_PATTERNS,
  AUTHORING_ROLES,
  DEVELOPER_AND_ADMIN_ROLES,
  GAME_PATTERNS,
  LEARNING_PATTERNS,
  USER_PATTERNS,
  USER_ROLES,
  PROGRESS_PATTERNS,
  type ActorContext,
  type ApiSuccessResponse,
  type InternalRequest,
  type PaginationMeta,
  type UserRole,
  type LeaderboardEntryDto,
  type LeaderboardResultDto,
  type GoogleOAuthExchangeResponse,
} from '@kabiru/contracts';

type GatewayHeaders = Record<string, string | undefined>;
type JsonBody = Record<string, unknown>;
type QueryParams = Record<string, string | undefined>;

// Pattern ai-service belum dipindah ke @kabiru/contracts; dikumpulkan di sini agar tidak ada magic string tersebar.
const AI_PATTERNS = {
  HEALTH_CHECK: 'ai.health.check',
  OLLAMA_STATUS: 'ai.ollama.status',
  GENERATE: 'ai.generate',
  SUBMIT: 'ai.submit',
  HINT_GENERATE: 'ai.hint.generate',
} as const;

const RPC_TIMEOUTS = {
  auth: 3000,
  user: 3000,
  learningRead: 4000,
  learningWrite: 8000,
  progressRead: 4000,
  progressTransaction: 8000,
  aiHint: 20000,
  aiAgent: 25000,
} as const;

/**
 * Simulasi role via header (x-dev-role / Bearer <role>) hanya aktif jika:
 * 1) NODE_ENV bukan 'production', DAN
 * 2) ENABLE_DEV_ACTOR_HEADERS=true diset eksplisit.
 * Opt-in ganda ini mencegah fallback ikut aktif di production hanya karena NODE_ENV lupa diset.
 */
function isDevActorHeadersEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.ENABLE_DEV_ACTOR_HEADERS === 'true';
}

const DEV_FALLBACK_USER_ID = '00000000-0000-4000-8000-000000000001';

const ROLE_ALIASES: Readonly<Record<string, UserRole>> = {
  student: 'student',
  siswa: 'student',
  teacher: 'teacher',
  guru: 'teacher',
  admin: 'admin',
  developer: 'developer',
  dev: 'developer',
};

interface PaginatedPayload {
  items: unknown[];
  pagination: PaginationMeta;
}

interface ForwardOptions {
  /** true = actor opsional (endpoint publik), false = wajib login. */
  allowAnonymous?: boolean;
  timeoutMs?: number;
  /** Actor yang sudah di-resolve sebelumnya, agar tidak verifikasi token dua kali dalam satu request. */
  actor?: ActorContext | null;
  /** Role yang diizinkan untuk memanggil endpoint ini. Jika actor.role tidak ada di allowedRoles, return 403 Forbidden. */
  allowedRoles?: readonly UserRole[];
}

function requireRoles(actor: ActorContext | null, allowedRoles: readonly UserRole[], requestId: string): ActorContext {
  if (!actor) {
    throw new UnauthorizedException({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Autentikasi diperlukan untuk mengakses resource ini.',
      },
      meta: { requestId },
    });
  }
  if (!allowedRoles.includes(actor.role)) {
    throw new HttpException(
      {
        error: {
          code: 'FORBIDDEN',
          message: 'Role tidak diizinkan melakukan operasi ini.',
        },
        meta: { requestId },
      },
      HttpStatus.FORBIDDEN,
    );
  }
  return actor;
}

function normalizeRequestId(input?: string) {
  return input && /^[0-9a-fA-F-]{36}$/.test(input) ? input : randomUUID();
}

function getRequestId(headers: GatewayHeaders) {
  return normalizeRequestId(headers['x-request-id'] ?? headers['X-Request-Id']);
}

function extractBearerToken(headers: GatewayHeaders): string {
  const auth = headers.authorization ?? headers.Authorization;
  if (!auth || !/^Bearer\s+/i.test(auth)) {
    throw new UnauthorizedException({
      error: {
        code: 'UNAUTHENTICATED',
        message: 'Token tidak ada atau tidak valid.',
      },
      meta: { requestId: getRequestId(headers) },
    });
  }
  return auth.replace(/^Bearer\s+/i, '').trim();
}

function isPaginatedPayload(value: unknown): value is PaginatedPayload {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    Array.isArray(candidate.items) &&
    typeof candidate.pagination === 'object' &&
    candidate.pagination !== null
  );
}

/** Samakan bentuk response dengan dev-http-bridge: list paginated diratakan ke `data` + `meta.pagination`. */
function formatSuccessResponse(requestId: string, result: unknown): ApiSuccessResponse<unknown> {
  if (isPaginatedPayload(result)) {
    return { data: result.items, meta: { requestId, pagination: result.pagination } };
  }
  return { data: result, meta: { requestId } };
}

function normalizeErrorResponse(error: unknown, requestId: string): never {
  // HttpException yang sudah dibentuk di gateway (mis. 401 dari verifyActor) diteruskan apa adanya.
  // Tanpa guard ini, exception tersebut jatuh ke cabang terakhir dan berubah jadi 500.
  if (error instanceof HttpException) {
    throw error;
  }

  if (error instanceof TimeoutError) {
    throw new HttpException(
      {
        error: {
          code: 'UPSTREAM_TIMEOUT',
          message: 'Service tujuan tidak merespons dalam waktu yang ditentukan.',
        },
        meta: { requestId },
      },
      HttpStatus.GATEWAY_TIMEOUT,
    );
  }

  const raw = error as Record<string, unknown> | null | undefined;
  const payload = (raw?.response ?? raw?.error ?? raw) as Record<string, unknown> | undefined;

  if (payload && typeof payload === 'object' && 'code' in payload && 'message' in payload) {
    const httpStatus = Number(payload.httpStatus ?? HttpStatus.INTERNAL_SERVER_ERROR);

    throw new HttpException(
      {
        error: {
          code: payload.code ?? 'INTERNAL_ERROR',
          message: payload.message ?? 'Request gagal.',
          details: payload.details ?? undefined,
        },
        meta: { requestId },
      },
      Number.isFinite(httpStatus) ? httpStatus : HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  throw new HttpException(
    {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Terjadi kesalahan internal pada gateway.',
      },
      meta: { requestId },
    },
    HttpStatus.INTERNAL_SERVER_ERROR,
  );
}

function resolveDevActor(headers: GatewayHeaders): ActorContext | null {
  if (!isDevActorHeadersEnabled()) return null;

  const auth = headers.authorization ?? headers.Authorization;
  const bearerValue = auth && /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : undefined;

  const roleCandidate = (
    headers['x-dev-role'] ??
    headers['x-actor-role'] ??
    headers['x-role'] ??
    bearerValue
  )
    ?.trim()
    .toLowerCase();

  if (!roleCandidate) return null;

  const role =
    ROLE_ALIASES[roleCandidate] ??
    ((USER_ROLES as readonly string[]).includes(roleCandidate) ? (roleCandidate as UserRole) : null);

  // Bearer berisi JWT asli tidak akan cocok dengan alias role, sehingga tetap diverifikasi via auth-service.
  if (!role) return null;

  return {
    userId: headers['x-dev-user-id']?.trim() || headers['x-actor-id']?.trim() || DEV_FALLBACK_USER_ID,
    role,
    educationLevelCode: 'SMA',
  };
}

async function verifyActor(authClient: ClientProxy, headers: GatewayHeaders): Promise<ActorContext> {
  const requestId = getRequestId(headers);
  const token = extractBearerToken(headers);

  try {
    const verified = await firstValueFrom(
      authClient
        .send<{ valid?: boolean; userId?: string; role?: string }>(AUTH_PATTERNS.VERIFY, {
          accessToken: token,
        })
        .pipe(rxTimeout(RPC_TIMEOUTS.auth)),
    );

    if (!verified?.valid || !verified.userId) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Token tidak valid atau kedaluwarsa.' },
        meta: { requestId },
      });
    }

    return {
      userId: verified.userId,
      role: verified.role as UserRole,
    };
  } catch (error) {
    normalizeErrorResponse(error, requestId);
  }
}

async function sendTo<T>(
  client: ClientProxy,
  pattern: string,
  data: unknown,
  meta: InternalRequest['meta'],
  timeoutMs: number,
): Promise<T> {
  try {
    return await firstValueFrom(client.send<T>(pattern, { meta, data }).pipe(rxTimeout(timeoutMs)));
  } catch (error) {
    normalizeErrorResponse(error, meta.requestId);
  }
}

@Controller()
export class AppController {
  constructor(
    @Inject('AUTH_CLIENT') private readonly authClient: ClientProxy,
    @Inject('USER_CLIENT') private readonly userClient: ClientProxy,
    @Inject('LEARNING_CLIENT') private readonly learningClient: ClientProxy,
    @Inject('PROGRESS_CLIENT') private readonly progressClient: ClientProxy,
    @Inject('AI_CLIENT') private readonly aiClient: ClientProxy,
  ) {}

  // ==========================================
  // SHARED HELPERS
  // ==========================================

  private buildMeta(headers: GatewayHeaders, actor: ActorContext | null = null): InternalRequest['meta'] {
    return {
      requestId: getRequestId(headers),
      actor,
      callerService: 'api-gateway',
    };
  }

  private async resolveActor(headers: GatewayHeaders, allowAnonymous: boolean): Promise<ActorContext | null> {
    const devActor = resolveDevActor(headers);
    if (devActor) return devActor;

    return allowAnonymous
      ? verifyActor(this.authClient, headers).catch(() => null)
      : verifyActor(this.authClient, headers);
  }

  /** Satu jalur forwarding untuk semua service: resolve actor -> verifikasi role -> kirim TCP -> format response. */
  private async forward(
    client: ClientProxy,
    headers: GatewayHeaders,
    pattern: string,
    data: unknown,
    {
      allowAnonymous = false,
      timeoutMs = RPC_TIMEOUTS.learningRead,
      actor: preResolved,
      allowedRoles,
    }: ForwardOptions = {},
  ): Promise<ApiSuccessResponse<unknown>> {
    const requestId = getRequestId(headers);
    const actor = preResolved !== undefined ? preResolved : await this.resolveActor(headers, allowAnonymous);

    if (allowedRoles && allowedRoles.length > 0) {
      requireRoles(actor, allowedRoles, requestId);
    }

    const result = await sendTo<unknown>(client, pattern, data, this.buildMeta(headers, actor), timeoutMs);
    return formatSuccessResponse(requestId, result);
  }

  /** Forwarding tanpa resolve actor (endpoint auth publik: register/login/refresh). */
  private async forwardPublic(
    client: ClientProxy,
    headers: GatewayHeaders,
    pattern: string,
    data: unknown,
    timeoutMs: number,
  ): Promise<ApiSuccessResponse<unknown>> {
    const requestId = getRequestId(headers);
    const result = await sendTo<unknown>(client, pattern, data, this.buildMeta(headers), timeoutMs);
    return formatSuccessResponse(requestId, result);
  }

  private learningRead(
    headers: GatewayHeaders,
    pattern: string,
    data: unknown,
    allowAnonymous = true,
    allowedRoles?: readonly UserRole[],
  ) {
    return this.forward(this.learningClient, headers, pattern, data, {
      allowAnonymous,
      timeoutMs: RPC_TIMEOUTS.learningRead,
      allowedRoles,
    });
  }

  private learningWrite(
    headers: GatewayHeaders,
    pattern: string,
    data: unknown,
    allowedRoles: readonly UserRole[] = AUTHORING_ROLES,
  ) {
    return this.forward(this.learningClient, headers, pattern, data, {
      allowAnonymous: false,
      timeoutMs: RPC_TIMEOUTS.learningWrite,
      allowedRoles,
    });
  }

  // ==========================================
  // HEALTH
  // ==========================================

  @Get('health')
  health(@Headers() headers: GatewayHeaders) {
    return this.forwardPublic(
      this.learningClient,
      headers,
      LEARNING_PATTERNS.HEALTH_CHECK,
      {},
      RPC_TIMEOUTS.learningRead,
    );
  }

  // ==========================================
  // AUTH
  // ==========================================

  /**
   * GET /v1/auth/google?intent=login|register&redirectOrigin=http://localhost:3001
   * Redirect browser ke Google consent screen.
   */
  @Get('auth/google')
  googleOAuthInit(
    @Query('intent') intent: string,
    @Query('redirectOrigin') redirectOrigin: string,
    @Res() res: Response,
  ) {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      res.status(500).json({ error: 'Google OAuth belum dikonfigurasi.' });
      return;
    }

    const origin = redirectOrigin || 'http://localhost:3001';
    const redirectUri = `${process.env.GATEWAY_PUBLIC_URL ?? 'http://localhost:3000'}/v1/auth/google/callback`;

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'offline',
      prompt: 'select_account',
      state: Buffer.from(JSON.stringify({ intent: intent || 'login', redirectOrigin: origin })).toString('base64'),
    });

    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  }

  /**
   * GET /v1/auth/google/callback
   * Google redirect ke sini setelah user menyetujui consent.
   * Menukar code dengan token lalu redirect ke frontend dengan token di query.
   */
  @Get('auth/google/callback')
  async googleOAuthCallback(
    @Query('code') code: string,
    @Query('error') oauthError: string,
    @Query('state') state: string,
    @Res() res: Response,
  ) {
    let redirectOrigin = 'http://localhost:3001';
    let intent = 'login';

    try {
      const parsed = JSON.parse(Buffer.from(state ?? '', 'base64').toString('utf-8')) as {
        intent?: string;
        redirectOrigin?: string;
      };
      redirectOrigin = parsed.redirectOrigin || redirectOrigin;
      intent = parsed.intent || intent;
    } catch {
      // state parse gagal, gunakan default
    }

    const frontendCallbackUrl = `${redirectOrigin}/auth/callback`;

    if (oauthError || !code) {
      res.redirect(`${frontendCallbackUrl}?error=google_auth_failed`);
      return;
    }

    const redirectUri = `${process.env.GATEWAY_PUBLIC_URL ?? 'http://localhost:3000'}/v1/auth/google/callback`;

    try {
      const result = await sendTo<GoogleOAuthExchangeResponse>(
        this.authClient,
        AUTH_PATTERNS.GOOGLE_OAUTH_EXCHANGE,
        { code, redirectUri },
        { requestId: randomUUID(), actor: null, callerService: 'api-gateway' },
        RPC_TIMEOUTS.auth,
      );

      // Sinkronisasi profil di user-service
      try {
        await sendTo<unknown>(
          this.userClient,
          USER_PATTERNS.PROFILE_CREATE,
          {
            userId: result.userId,
            fullName: result.fullName,
            role: result.role,
            avatarUrl: result.avatarUrl,
          },
          { requestId: randomUUID(), actor: { userId: result.userId, role: result.role }, callerService: 'api-gateway' },
          RPC_TIMEOUTS.user,
        );
      } catch {
        // non-blocking
      }

      const params = new URLSearchParams({
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        userId: result.userId,
        role: result.role,
        isNewUser: String(result.isNewUser),
      });

      res.redirect(`${frontendCallbackUrl}?${params.toString()}`);
    } catch {
      res.redirect(`${frontendCallbackUrl}?error=google_auth_failed`);
    }
  }

  @Post('auth/register')
  async register(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const authResult = await sendTo<{
      userId: string;
      role: UserRole;
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
    }>(
      this.authClient,
      AUTH_PATTERNS.REGISTER,
      body,
      this.buildMeta(headers),
      RPC_TIMEOUTS.auth,
    );

    // Orkestrasi profil user di user-service secara otomatis dan idempotent
    try {
      await sendTo<unknown>(
        this.userClient,
        USER_PATTERNS.PROFILE_CREATE,
        {
          userId: authResult.userId,
          fullName: body.fullName,
          role: authResult.role,
        },
        this.buildMeta(headers, { userId: authResult.userId, role: authResult.role }),
        RPC_TIMEOUTS.user,
      );
    } catch (err) {
      // Non-blocking fallback jika user-service gagal atau lambat, log warning
      console.warn('[Gateway] Gagal sinkronisasi profil user baru:', err);
    }

    return formatSuccessResponse(requestId, authResult);
  }

  @Post('auth/login')
  login(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.forwardPublic(this.authClient, headers, AUTH_PATTERNS.LOGIN, body, RPC_TIMEOUTS.auth);
  }

  @Post('auth/refresh')
  refresh(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.forwardPublic(this.authClient, headers, AUTH_PATTERNS.REFRESH, body, RPC_TIMEOUTS.auth);
  }

  // ==========================================
  // USERS & ROLE MANAGEMENT
  // ==========================================

  @Get('users/me')
  async me(@Headers() headers: GatewayHeaders) {
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.userClient,
      headers,
      USER_PATTERNS.PROFILE_GET,
      { userId: actor?.userId },
      { timeoutMs: RPC_TIMEOUTS.user, actor },
    );
  }

  @Patch('users/me/profile')
  async updateProfile(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    // Semua role valid boleh update profil sendiri; userId selalu diambil dari token, bukan dari body.
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.userClient,
      headers,
      USER_PATTERNS.PROFILE_UPDATE,
      {
        userId: actor?.userId,
        fullName: body.fullName,
        phone: body.phone,
        avatarUrl: body.avatarUrl,
        schoolName: body.schoolName,
        educationLevel: body.educationLevel,
      },
      { timeoutMs: RPC_TIMEOUTS.user, actor },
    );
  }

  /**
   * PATCH /v1/users/me/onboarding
   * Menyimpan progress onboarding langkah demi langkah (schoolName, grade, username, avatar).
   */
  @Patch('users/me/onboarding')
  async updateOnboarding(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.userClient,
      headers,
      USER_PATTERNS.ONBOARDING_UPDATE,
      {
        userId: actor?.userId,
        step: body.step,
        activeStep: body.activeStep,
        schoolName: body.schoolName,
        grade: body.grade,
        username: body.username,
        avatarUrl: body.avatarUrl,
        complete: body.complete,
      },
      { timeoutMs: RPC_TIMEOUTS.user, actor },
    );
  }

  /**
   * GET /v1/users/username-availability?username=x
   * Cek apakah username tersedia (dipanggil saat onboarding step 3).
   */
  @Get('users/username-availability')
  async checkUsernameAvailability(
    @Query('username') username: string,
    @Headers() headers: GatewayHeaders,
  ) {
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.userClient,
      headers,
      USER_PATTERNS.USERNAME_CHECK,
      { userId: actor?.userId, username },
      { timeoutMs: RPC_TIMEOUTS.user, actor },
    );
  }

  /**
   * GET /v1/users (Khusus Admin)
   * Mengambil daftar seluruh pengguna dan profilnya untuk manajemen akses & administrasi sekolah.
   */
  @Get('users')
  async listUsers(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    requireRoles(actor, ADMIN_ROLES, requestId);

    const [authUsers, userProfiles] = await Promise.all([
      sendTo<Array<{ userId: string; email: string; fullName: string; role: UserRole; createdAt: string; updatedAt: string }>>(
        this.authClient,
        AUTH_PATTERNS.LIST_USERS,
        query,
        this.buildMeta(headers, actor),
        RPC_TIMEOUTS.auth,
      ),
      sendTo<Array<{ userId: string; fullName: string; role: UserRole; schoolName?: string | null; educationLevel?: string | null; phone?: string | null; avatarUrl?: string | null }>>(
        this.userClient,
        USER_PATTERNS.PROFILE_LIST,
        query,
        this.buildMeta(headers, actor),
        RPC_TIMEOUTS.user,
      ).catch(() => []),
    ]);

    const profileMap = new Map((userProfiles ?? []).map((p) => [p.userId, p]));

    const merged = (authUsers ?? []).map((u) => {
      const prof = profileMap.get(u.userId);
      return {
        id: u.userId,
        userId: u.userId,
        email: u.email,
        fullName: prof?.fullName || u.fullName,
        role: u.role,
        schoolName: prof?.schoolName ?? null,
        educationLevel: prof?.educationLevel ?? null,
        phone: prof?.phone ?? null,
        avatarUrl: prof?.avatarUrl ?? null,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      };
    });

    return formatSuccessResponse(requestId, merged);
  }

  /**
   * GET /v1/users/:userId
   * Mengambil detail profil user tertentu. Hanya boleh diakses oleh Admin atau user pemilik akun itu sendiri.
   */
  @Get('users/:userId')
  async getUserDetail(@Param('userId') userId: string, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    if (!actor || (actor.role !== 'admin' && actor.userId !== userId)) {
      throw new HttpException(
        {
          error: {
            code: 'FORBIDDEN',
            message: 'Hanya Admin atau pemilik akun yang dapat melihat detail user ini.',
          },
          meta: { requestId },
        },
        HttpStatus.FORBIDDEN,
      );
    }

    return this.forward(
      this.userClient,
      headers,
      USER_PATTERNS.PROFILE_GET,
      { userId },
      { timeoutMs: RPC_TIMEOUTS.user, actor },
    );
  }

  /**
   * PATCH /v1/users/:userId/role (Khusus Admin)
   * Mengubah hak akses role pengguna (student, teacher, developer, admin).
   * Menyelaraskan role di auth-service dan user-service secara sinkron.
   */
  @Patch('users/:userId/role')
  async updateUserRole(
    @Param('userId') userId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    requireRoles(actor, ADMIN_ROLES, requestId);

    const newRole = body?.role as UserRole;
    if (!newRole || !USER_ROLES.includes(newRole)) {
      throw new HttpException(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: `Role tidak valid. Pilihan role: ${USER_ROLES.join(', ')}.`,
          },
          meta: { requestId },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    // 1. Update di auth-service
    const authResult = await sendTo<{ userId: string; role: UserRole; email: string }>(
      this.authClient,
      AUTH_PATTERNS.UPDATE_ROLE,
      { userId, role: newRole },
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.auth,
    );

    // 2. Update di user-service
    await sendTo<unknown>(
      this.userClient,
      USER_PATTERNS.PROFILE_UPDATE,
      { userId, role: newRole },
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.user,
    ).catch((err) => {
      console.warn('[Gateway] Gagal sinkronisasi update role di user-service:', err);
    });

    return formatSuccessResponse(requestId, {
      userId: authResult.userId,
      email: authResult.email,
      role: authResult.role,
      message: `Role pengguna berhasil diperbarui menjadi '${authResult.role}'.`,
    });
  }

  /**
   * POST /v1/users (Khusus Admin)
   * Menambahkan pengguna baru secara administratif dengan penentuan role eksplisit.
   */
  @Post('users')
  async adminCreateUser(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    requireRoles(actor, ADMIN_ROLES, requestId);

    const authResult = await sendTo<{
      userId: string;
      email: string;
      fullName: string;
      role: UserRole;
    }>(
      this.authClient,
      AUTH_PATTERNS.ADMIN_CREATE_USER,
      body,
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.auth,
    );

    try {
      await sendTo<unknown>(
        this.userClient,
        USER_PATTERNS.PROFILE_CREATE,
        {
          userId: authResult.userId,
          fullName: authResult.fullName,
          role: authResult.role,
          phone: body.phone,
          avatarUrl: body.avatarUrl,
          schoolName: body.schoolName,
          educationLevel: body.educationLevel,
        },
        this.buildMeta(headers, actor),
        RPC_TIMEOUTS.user,
      );
    } catch (err) {
      console.warn('[Gateway] Gagal sinkronisasi profil user administratif baru:', err);
    }

    return formatSuccessResponse(requestId, authResult);
  }

  // ==========================================
  // LEARNING: READ (Siswa, Guru, Publik)
  // ==========================================

  @Get('learning/education-levels')
  educationLevels(@Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.EDUCATION_LEVEL_LIST, {});
  }

  @Get('learning/subjects')
  subjects(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.SUBJECT_LIST, query);
  }

  /**
   * @deprecated Alias lama. Sebelumnya mengirim pattern 'learning.curriculum.list' yang tidak punya handler
   * (selalu 504). Sekarang diarahkan ke SUBJECT_LIST. Frontend baru gunakan GET /learning/subjects.
   */
  @Get('learning/curricula')
  curricula(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.SUBJECT_LIST, query);
  }

  @Get('learning/topics')
  topics(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.TOPIC_LIST, query);
  }

  @Get('learning/materials')
  materials(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.MATERIAL_LIST, query);
  }

  // Route statis '/authoring' dideklarasikan sebelum ':materialId' agar urutan matching eksplisit.
  @Get('learning/materials/:materialId/authoring')
  materialAuthoringDetail(@Param('materialId') materialId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.MATERIAL_GET_AUTHORING, { materialId }, false, AUTHORING_ROLES);
  }

  @Get('learning/materials/:materialId')
  materialDetail(@Param('materialId') materialId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.MATERIAL_GET_DETAIL, { materialId });
  }

  // 6. SMA - Practice Studi Kasus per Materi
  @Get('learning/materials/:materialId/practices')
  materialPractices(@Param('materialId') materialId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.PRACTICE_LIST_BY_MATERIAL, { materialId });
  }

  // 7. SMA - Quiz per Materi (Berelasi dengan GameModuleVersion)
  @Get('learning/materials/:materialId/quizzes')
  materialQuizzes(@Param('materialId') materialId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.QUIZ_LIST_BY_MATERIAL, { materialId });
  }

  // Buka Hint Bertingkat (Level 1: pseudocode, Level 2: cloze_code, Level 3: full_code)
  @Get('learning/tests/:testId/hints/:level')
  testHintByLevel(
    @Param('testId') testId: string,
    @Param('level') level: string,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningRead(headers, LEARNING_PATTERNS.TEST_GET_HINT_BY_LEVEL, { testId, level });
  }

  @Get('learning/tests/:testId')
  testDetail(@Param('testId') testId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.TEST_GET_DETAIL, { testId });
  }

  @Get('learning/challenges')
  challenges(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.CHALLENGE_LIST, query);
  }

  @Get('learning/badges')
  badges(@Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.BADGE_LIST, {});
  }

  // ==========================================
  // LEARNING: AUTHORING CRUD (Guru, Admin, Developer)
  // ==========================================

  @Post('learning/subjects')
  createSubject(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.SUBJECT_CREATE, body);
  }

  @Patch('learning/subjects/:subjectId')
  updateSubject(
    @Param('subjectId') subjectId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, LEARNING_PATTERNS.SUBJECT_UPDATE, { ...body, subjectId });
  }

  @Delete('learning/subjects/:subjectId')
  deleteSubject(@Param('subjectId') subjectId: string, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.SUBJECT_DELETE, { subjectId });
  }

  @Post('learning/topics')
  createTopic(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.TOPIC_CREATE, body);
  }

  @Patch('learning/topics/:topicId')
  updateTopic(@Param('topicId') topicId: string, @Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.TOPIC_UPDATE, { ...body, topicId });
  }

  @Delete('learning/topics/:topicId')
  deleteTopic(@Param('topicId') topicId: string, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.TOPIC_DELETE, { topicId });
  }

  @Post('learning/materials')
  createMaterial(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.MATERIAL_CREATE, body);
  }

  @Patch('learning/materials/:materialId')
  updateMaterial(
    @Param('materialId') materialId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, LEARNING_PATTERNS.MATERIAL_UPDATE, { ...body, materialId });
  }

  @Delete('learning/materials/:materialId')
  deleteMaterial(@Param('materialId') materialId: string, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.MATERIAL_DELETE, { materialId });
  }

  @Post('learning/tests')
  createTest(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.TEST_CREATE, body);
  }

  @Patch('learning/tests/:testId')
  updateTest(
    @Param('testId') testId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, LEARNING_PATTERNS.TEST_UPDATE, { ...body, testId });
  }

  @Delete('learning/tests/:testId')
  deleteTest(@Param('testId') testId: string, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.TEST_DELETE, { testId });
  }

  // ==========================================
  // LEARNING: ASSET STORAGE
  // ==========================================

  @Post('learning/assets')
  uploadAsset(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.ASSET_UPLOAD, body);
  }

  @Get('learning/assets/:assetId')
  assetDetail(@Param('assetId') assetId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.ASSET_GET_DETAIL, { assetId });
  }

  // ==========================================
  // GAME MODULE STUDIO: TEMPLATE CATALOG
  // ==========================================

  @Get('game/templates')
  gameTemplates(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, GAME_PATTERNS.TEMPLATE_LIST, query);
  }

  @Get('game/templates/:templateId')
  gameTemplateDetail(@Param('templateId') templateId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, GAME_PATTERNS.TEMPLATE_GET_DETAIL, { templateId });
  }

  // ==========================================
  // GAME MODULE STUDIO: MODULE CRUD
  // ==========================================

  @Get('game/modules')
  gameModules(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, GAME_PATTERNS.MODULE_LIST, query, false, AUTHORING_ROLES);
  }

  @Post('game/modules')
  createGameModule(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const allowedRoles = body?.source === 'custom' ? DEVELOPER_AND_ADMIN_ROLES : AUTHORING_ROLES;
    return this.learningWrite(headers, GAME_PATTERNS.MODULE_CREATE, body, allowedRoles);
  }

  @Get('game/modules/:moduleId')
  gameModuleDetail(@Param('moduleId') moduleId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, GAME_PATTERNS.MODULE_GET_DETAIL, { moduleId }, false, AUTHORING_ROLES);
  }

  @Patch('game/modules/:moduleId')
  updateGameModule(
    @Param('moduleId') moduleId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, GAME_PATTERNS.MODULE_UPDATE, { ...body, moduleId }, AUTHORING_ROLES);
  }

  @Delete('game/modules/:moduleId')
  deleteGameModule(@Param('moduleId') moduleId: string, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, GAME_PATTERNS.MODULE_DELETE, { moduleId }, AUTHORING_ROLES);
  }

  // ==========================================
  // GAME MODULE STUDIO: VERSIONING & AUTHORING
  // ==========================================

  @Post('game/modules/:moduleId/versions')
  createGameVersionDraft(
    @Param('moduleId') moduleId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, GAME_PATTERNS.VERSION_CREATE_DRAFT, { ...body, moduleId }, AUTHORING_ROLES);
  }

  @Get('game/versions/:versionId')
  gameVersionDetail(@Param('versionId') versionId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, GAME_PATTERNS.VERSION_GET_DETAIL, { versionId }, false, AUTHORING_ROLES);
  }

  @Patch('game/versions/:versionId/config')
  updateGameVersionConfig(
    @Param('versionId') versionId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, GAME_PATTERNS.VERSION_UPDATE_CONFIG, { ...body, versionId }, AUTHORING_ROLES);
  }

  @Put('game/versions/:versionId/files')
  saveGameVersionFiles(
    @Param('versionId') versionId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(
      headers,
      GAME_PATTERNS.VERSION_SAVE_CUSTOM_FILES,
      { ...body, versionId },
      DEVELOPER_AND_ADMIN_ROLES,
    );
  }

  @Post('game/versions/:versionId/publish')
  publishGameVersion(
    @Param('versionId') versionId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, GAME_PATTERNS.VERSION_PUBLISH, { ...body, versionId }, AUTHORING_ROLES);
  }

  // ==========================================
  // GAME PLAYER (LMS IFRAME RUNTIME)
  // ==========================================

  @Get('game/player/:versionId')
  gamePlayerPayload(@Param('versionId') versionId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, GAME_PATTERNS.PLAYER_GET_PAYLOAD, { versionId });
  }

  // ==========================================
  // AI SERVICE
  // ==========================================

  @Get('ai/health')
  aiHealth(@Headers() headers: GatewayHeaders) {
    return this.forwardPublic(this.aiClient, headers, AI_PATTERNS.HEALTH_CHECK, {}, RPC_TIMEOUTS.auth);
  }

  @Get('ai/ollama-status')
  aiOllamaStatus(@Headers() headers: GatewayHeaders) {
    return this.forwardPublic(this.aiClient, headers, AI_PATTERNS.OLLAMA_STATUS, {}, RPC_TIMEOUTS.aiHint);
  }

  @Post('ai/generate')
  aiGenerate(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.forward(this.aiClient, headers, AI_PATTERNS.GENERATE, body, {
      allowAnonymous: true,
      timeoutMs: RPC_TIMEOUTS.aiAgent,
    });
  }

  @Post('ai/submit')
  aiSubmit(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.forward(this.aiClient, headers, AI_PATTERNS.SUBMIT, body, {
      allowAnonymous: false,
      timeoutMs: RPC_TIMEOUTS.aiAgent,
    });
  }

  /**
   * POST /v1/ai/hints (Integrasi Quiz -> Learning Service -> AI Hint Service)
   * Otomatis mengambil konteks soal (questionType, prompt, payload/gameConfig) dari learning-service
   * jika Frontend hanya mengirimkan testId, lalu meneruskannya ke ai-service ('ai.hint.generate').
   */
  @Post('ai/hints')
  async aiGenerateHint(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);

    let enrichedPayload: Record<string, unknown> = {
      ...body,
      userId: body.userId ?? actor?.userId,
    };

    if (typeof body.testId === 'string' && (!body.prompt || !body.questionType)) {
      try {
        const ctx = await sendTo<{
          questionType: string;
          prompt: string;
          payload: Record<string, unknown> | null;
        }>(
          this.learningClient,
          LEARNING_PATTERNS.INTERNAL_TEST_GET_HINT_CTX,
          { testId: body.testId },
          this.buildMeta(headers, actor),
          RPC_TIMEOUTS.learningRead,
        );
        enrichedPayload = {
          ...enrichedPayload,
          questionType: body.questionType ?? ctx.questionType,
          prompt: body.prompt ?? ctx.prompt,
          payload: body.payload ?? ctx.payload ?? {},
        };
      } catch {
        // Jika testId tidak ditemukan di DB, tetap teruskan body apa adanya ke ai-service
      }
    }

    const result = await sendTo<unknown>(
      this.aiClient,
      AI_PATTERNS.HINT_GENERATE,
      enrichedPayload,
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.aiHint,
    );

    return formatSuccessResponse(requestId, result);
  }

  // ==========================================
  // PROGRESS SERVICE
  // ==========================================

  /**
   * progress-service belum punya handler 'progress.submission.create'.
   * Sebelumnya request ini menggantung sampai timeout (504). Sekarang fail-fast 501 setelah autentikasi,
   * sampai handler di progress-service diimplementasikan.
   */
  @Post('progress/submissions')
  async createSubmission(@Headers() headers: GatewayHeaders) {
    await this.resolveActor(headers, false);
    throw new HttpException(
      {
        error: {
          code: 'NOT_IMPLEMENTED',
          message: 'Endpoint submission belum tersedia di progress-service.',
        },
        meta: { requestId: getRequestId(headers) },
      },
      HttpStatus.NOT_IMPLEMENTED,
    );
  }

    /**
   * GET /v1/progress/leaderboard
   *
   * Mengambil leaderboard mingguan dari progress-service.
   * Profil pengguna dilengkapi melalui user-service.
   */
  @Get('progress/leaderboard')
  async getLeaderboard(
    @Query() query: QueryParams,
    @Headers() headers: GatewayHeaders,
  ) {
    const actor = await this.resolveActor(
      headers,
      false,
    );

    const requestId = getRequestId(headers);

    const result = await sendTo<LeaderboardResultDto>(
      this.progressClient,
      PROGRESS_PATTERNS.LEADERBOARD_GET,
      query,
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.progressRead,
    );

    const userIds = result.items.map((item) => item.userId);
    const profiles = userIds.length === 0
      ? []
      : await sendTo<
          Array<{
            userId: string;
            fullName: string;
            avatarUrl?: string | null;
          }>
        >(
          this.userClient,
          USER_PATTERNS.PROFILE_LIST,
          { userIds },
          this.buildMeta(headers, actor),
          RPC_TIMEOUTS.user,
        ).catch(() => []);

    const profileMap = new Map(
      (profiles ?? []).map((profile) => [
        profile.userId,
        profile,
      ]),
    );

    const enrichedItems: LeaderboardEntryDto[] =
      result.items.map((item) => {
        const profile = profileMap.get(item.userId);

        return {
          ...item,

          fullName: profile?.fullName ?? null,

          avatarUrl: profile?.avatarUrl ?? null,
        };
      });

    return formatSuccessResponse(requestId, {
      items: enrichedItems,
      pagination: result.pagination,
    });
  }
}
