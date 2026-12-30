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
  UnauthorizedException,
} from '@nestjs/common';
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
  SubmitChallengeGameBodySchema,
  SubmitGameResultSchema,
  SubmitPracticeBodySchema,
  SubmitQuizBodySchema,
  USER_PATTERNS,
  USER_ROLES,
  PROGRESS_PATTERNS,
  type ActorContext,
  type ApiSuccessResponse,
  type CurriculumProgressMapRequestDto,
  type CurriculumProgressMapResponseDto,
  type GameSubmissionResultDto,
  type InternalRequest,
  type PaginationMeta,
  type SubmitQuizRequestDto,
  type TestForEvaluationInternalDto,
  type UserRole,
  type LeaderboardEntryDto,
  type LeaderboardResultDto,
  type BadgeCatalogItemDto,
  type ChallengeCatalogItemDto,
  type ChallengeGameSubmissionResultDto,
  type PublicUserProfileDto,
  type StudentProfileDto,
  type OnboardResponse,
} from '@kabiru/contracts';
import {
  enrichLeaderboardEntries,
  resolveStudentDisplayProfile,
} from './leaderboard-profile.util';
import {
  buildChallengeUpdatesAfterQuiz,
  computeCurriculumProgress,
  evaluateBadgeAwardsAfterActivity,
  gradeQuizSubmission,
  mergeChallengesWithProgress,
  QuizGradingValidationError,
  resolveChallengePeriodStart,
  type GradedQuizPayload,
  type ProgressChallengeRecordLike,
} from './learning-progress.util';
import { mapStudentProfile } from './student-profile.mapper';
import { requireRoles } from './rbac.util';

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
  CHAT_GENERATE: 'ai.chat.generate',
} as const;

const RPC_TIMEOUTS = {
  auth: 3000,
  authOAuth: 10000,
  authMail: 12000,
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

  @Get('auth/username-availability')
  checkUsernameAvailability(
    @Query('username') username: string | undefined,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.forwardPublic(
      this.authClient,
      headers,
      AUTH_PATTERNS.CHECK_USERNAME_AVAILABILITY,
      { username },
      RPC_TIMEOUTS.auth,
    );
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
          fullName: body.username,
          role: authResult.role,
          avatarUrl: body.avatarUrl,
          schoolName: body.schoolName,
          educationLevel: body.educationLevel,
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

  @Post('auth/logout')
  logout(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.forwardPublic(this.authClient, headers, AUTH_PATTERNS.LOGOUT, body, RPC_TIMEOUTS.auth);
  }

  @Post('auth/activate')
  activateAccount(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.forwardPublic(this.authClient, headers, AUTH_PATTERNS.ACTIVATE_ACCOUNT, body, RPC_TIMEOUTS.auth);
  }

  @Post('auth/mfa/verify')
  verifyMfa(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.forwardPublic(this.authClient, headers, AUTH_PATTERNS.MFA_VERIFY, body, RPC_TIMEOUTS.auth);
  }

  @Post('auth/mfa/setup')
  async setupMfa(@Headers() headers: GatewayHeaders) {
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.authClient,
      headers,
      AUTH_PATTERNS.MFA_SETUP,
      { userId: actor?.userId },
      { timeoutMs: RPC_TIMEOUTS.auth, actor },
    );
  }

  @Post('auth/mfa/enable')
  async enableMfa(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.authClient,
      headers,
      AUTH_PATTERNS.MFA_ENABLE,
      { userId: actor?.userId, code: body.code },
      { timeoutMs: RPC_TIMEOUTS.auth, actor },
    );
  }

  @Post('auth/mfa/disable')
  async disableMfa(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.authClient,
      headers,
      AUTH_PATTERNS.MFA_DISABLE,
      { userId: actor?.userId, password: body.password, code: body.code },
      { timeoutMs: RPC_TIMEOUTS.auth, actor },
    );
  }

  /**
   * POST /v1/auth/google (Opsi B: SPA Authorization Code Flow)
   * Menukar authorization code dari Google Sign-In frontend menjadi token Kabiru,
   * menyimpan token Google terenkripsi di auth-service, dan menyinkronkan profil ke user-service.
   */
  @Post('auth/google')
  async googleAuth(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const authResult = await sendTo<{
      userId: string;
      email: string;
      fullName: string;
      avatarUrl?: string | null;
      role: UserRole;
      accessToken: string;
      refreshToken: string;
      expiresIn: number;
      isNewUser: boolean;
    }>(
      this.authClient,
      AUTH_PATTERNS.GOOGLE_AUTH,
      body,
      this.buildMeta(headers),
      RPC_TIMEOUTS.authOAuth,
    );

    // Orkestrasi profil user di user-service secara idempotent (membuat profil jika belum ada)
    try {
      await sendTo<unknown>(
        this.userClient,
        USER_PATTERNS.PROFILE_CREATE,
        {
          userId: authResult.userId,
          fullName: authResult.fullName,
          avatarUrl: authResult.avatarUrl ?? null,
          role: authResult.role,
        },
        this.buildMeta(headers, { userId: authResult.userId, role: authResult.role }),
        RPC_TIMEOUTS.user,
      );
    } catch (err) {
      console.warn('[Gateway] Gagal sinkronisasi profil user Google:', err);
    }

    return formatSuccessResponse(requestId, authResult);
  }

  @Put('auth/onboard')
  async onboard(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const actor = await this.resolveActor(headers, false);
    const authResult = await sendTo<OnboardResponse>(
      this.authClient,
      AUTH_PATTERNS.ONBOARD,
      { ...body, userId: actor?.userId },
      this.buildMeta(headers),
      RPC_TIMEOUTS.auth,
    );

    try {
      await sendTo<unknown>(
        this.userClient,
        USER_PATTERNS.PROFILE_UPDATE,
        authResult,
        this.buildMeta(headers),
        RPC_TIMEOUTS.user,
      );
    } catch (err) {
      console.warn('[Gateway] Gagal sinkronisasi profil onboard:', err);
    }
    return formatSuccessResponse(getRequestId(headers), authResult);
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

  @Get('students/me/profile')
  async getStudentProfile(@Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const student = requireRoles(
      await this.resolveActor(headers, false),
      ['student'],
      requestId,
    );
    const meta = this.buildMeta(headers, student);
    const today = new Date().toISOString().slice(0, 10);

    const [
      userProfile,
      authProfiles,
      ranks,
      position,
      challenges,
      challengeProgress,
      streak,
      exp,
    ] = await Promise.all([
      sendTo<{
        fullName: string;
        avatarUrl?: string | null;
        educationLevel?: string | null;
      }>(
        this.userClient,
        USER_PATTERNS.PROFILE_GET,
        { userId: student.userId },
        meta,
        RPC_TIMEOUTS.user,
      ).catch(() => null),
      sendTo<PublicUserProfileDto[]>(
        this.authClient,
        AUTH_PATTERNS.GET_PUBLIC_PROFILES,
        { userIds: [student.userId] },
        meta,
        RPC_TIMEOUTS.auth,
      ).catch(() => []),
      sendTo<Array<{
        menu: string;
        averagePoint: number | string;
        rankTier: { name: string };
      }>>(
        this.progressClient,
        PROGRESS_PATTERNS.RANK_LIST,
        { userId: student.userId },
        meta,
        RPC_TIMEOUTS.progressRead,
      ),
      sendTo<number | null>(
        this.progressClient,
        PROGRESS_PATTERNS.LEADERBOARD_USER_POSITION,
        {},
        meta,
        RPC_TIMEOUTS.progressRead,
      ),
      sendTo<ChallengeCatalogItemDto[]>(
        this.learningClient,
        LEARNING_PATTERNS.CHALLENGE_LIST,
        {
          level: student.educationLevelCode ?? 'SMA',
          onlyActive: true,
        },
        meta,
        RPC_TIMEOUTS.learningRead,
      ),
      sendTo<Array<{
        challengeId: string;
        periodStart: string | Date;
        currentValue: number;
      }>>(
        this.progressClient,
        PROGRESS_PATTERNS.CHALLENGE_LIST,
      { userId: student.userId, periodStart: today },
        meta,
        RPC_TIMEOUTS.progressRead,
      ),
      sendTo<{ currentStreak: number }>(
        this.progressClient,
        PROGRESS_PATTERNS.STREAK_GET,
        { userId: student.userId },
        meta,
        RPC_TIMEOUTS.progressRead,
      ),
      sendTo<{
        totalExp: number | string;
        currentLevel: { name: string } | null;
        nextLevel: { name: string } | null;
        expToNextLevel: number;
      }>(
        this.progressClient,
        PROGRESS_PATTERNS.EXPERIENCE_USER_LEVEL,
        { userId: student.userId },
        meta,
        RPC_TIMEOUTS.progressRead,
      ),
    ]);

    const authProfile = authProfiles?.[0] ?? null;
    const studentEducationLevel = (
      userProfile?.educationLevel ??
      authProfile?.educationLevel ??
      null
    )?.toUpperCase();
    // Domain Rule: Rank hanya berlaku untuk siswa jenjang SMA
    const eligibleRanks =
      studentEducationLevel && studentEducationLevel !== 'SMA' ? [] : ranks;

    const profile = resolveStudentDisplayProfile(userProfile, authProfile);

    const data: StudentProfileDto = mapStudentProfile({
      profile,
      ranks: eligibleRanks,
      position,
      challenges,
      challengeProgress,
      streak,
      exp,
      today,
    });

    return formatSuccessResponse(requestId, data);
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
      RPC_TIMEOUTS.authMail,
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

  /**
   * POST /v1/users/:userId/resend-activation (Khusus Admin)
   * Mengirim ulang One-Time Activation Link untuk akun yang belum aktif.
   */
  @Post('users/:userId/resend-activation')
  async adminResendActivation(@Param('userId') userId: string, @Headers() headers: GatewayHeaders) {
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.authClient,
      headers,
      AUTH_PATTERNS.ADMIN_RESEND_ACTIVATION,
      { userId },
      { allowedRoles: ADMIN_ROLES, timeoutMs: RPC_TIMEOUTS.authMail, actor },
    );
  }

  /**
   * POST /v1/users/:userId/mfa/reset (Khusus Admin)
   * Menonaktifkan MFA pengguna yang kehilangan perangkat dan mencabut seluruh refresh token-nya.
   */
  @Post('users/:userId/mfa/reset')
  async adminResetMfa(@Param('userId') userId: string, @Headers() headers: GatewayHeaders) {
    const actor = await this.resolveActor(headers, false);
    return this.forward(
      this.authClient,
      headers,
      AUTH_PATTERNS.ADMIN_RESET_MFA,
      { userId },
      { allowedRoles: ADMIN_ROLES, timeoutMs: RPC_TIMEOUTS.auth, actor },
    );
  }

  // ==========================================
  // LEARNING: READ (Siswa, Guru, Publik)
  // ==========================================

  @Get('learning/education-levels')
  educationLevels(@Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.EDUCATION_LEVEL_LIST, {});
  }

  /** Helper internal: ambil progressMap dari learning-service & completedTestIds dari progress-service. */
  private async resolveCurriculumProgress(
    headers: GatewayHeaders,
    actor: ActorContext | null,
    scope: CurriculumProgressMapRequestDto,
  ) {
    const meta = this.buildMeta(headers, actor);
    try {
      const progressMap = await sendTo<CurriculumProgressMapResponseDto>(
        this.learningClient,
        LEARNING_PATTERNS.INTERNAL_CURRICULUM_PROGRESS_MAP,
        scope,
        meta,
        RPC_TIMEOUTS.learningRead,
      );

      let completedTestIds: string[] = [];
      let testBestScores: Record<string, number> = {};
      if (actor?.userId && progressMap.allTestIds.length > 0) {
        try {
          const completedRes = await sendTo<{
            completedTestIds: string[];
            testBestScores?: Record<string, number>;
          }>(
            this.progressClient,
            PROGRESS_PATTERNS.TEST_COMPLETED_IDS,
            { userId: actor.userId, testIds: progressMap.allTestIds },
            meta,
            RPC_TIMEOUTS.progressRead,
          );
          completedTestIds = completedRes?.completedTestIds ?? [];
          testBestScores = completedRes?.testBestScores ?? {};
        } catch (err) {
          console.warn('[Gateway] Gagal memuat ProgressTest dari progress-service:', err);
        }
      }

      return computeCurriculumProgress(progressMap, completedTestIds, testBestScores);
    } catch (err) {
      console.warn('[Gateway] Gagal memuat progressMap dari learning-service:', err);
      return null;
    }
  }

  @Get('learning/subjects')
  async subjects(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, true);
    const items = await sendTo<Array<{ id: string; publishedTopicCount?: number } & Record<string, unknown>>>(
      this.learningClient,
      LEARNING_PATTERNS.SUBJECT_LIST,
      query,
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.learningRead,
    );

    const subjectIds = items.map((s) => s.id);
    const computed =
      subjectIds.length > 0
        ? await this.resolveCurriculumProgress(headers, actor, { subjectIds })
        : null;

    const enriched = items.map((s) => ({
      ...s,
      progress: computed?.bySubject.get(s.id) ?? {
        finished: 0,
        total: Number(s.publishedTopicCount ?? 0),
      },
    }));

    return formatSuccessResponse(requestId, enriched);
  }

  /**
   * @deprecated Alias lama. Sebelumnya mengirim pattern 'learning.curriculum.list' yang tidak punya handler
   * (selalu 504). Sekarang diarahkan ke SUBJECT_LIST. Frontend baru gunakan GET /learning/subjects.
   */
  @Get('learning/curricula')
  curricula(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    return this.subjects(query, headers);
  }

  @Get('learning/topics')
  async topics(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, true);
    const result = await sendTo<{
      items: Array<{ id: string; subjectId: string; publishedMaterialCount?: number } & Record<string, unknown>>;
      pagination: PaginationMeta;
    }>(
      this.learningClient,
      LEARNING_PATTERNS.TOPIC_LIST,
      query,
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.learningRead,
    );

    const topicIds = result.items.map((t) => t.id);
    const scope: CurriculumProgressMapRequestDto = query.subjectId
      ? { subjectIds: [query.subjectId] }
      : { topicIds };
    const computed =
      query.subjectId || topicIds.length > 0
        ? await this.resolveCurriculumProgress(headers, actor, scope)
        : null;

    const enrichedItems = result.items.map((t) => ({
      ...t,
      progress: computed?.byTopic.get(t.id) ?? {
        finished: 0,
        total: Number(t.publishedMaterialCount ?? 0),
      },
    }));

    return {
      data: enrichedItems,
      meta: {
        requestId,
        pagination: result.pagination,
        ...(query.subjectId
          ? {
              progress: {
                subject: computed?.bySubject.get(query.subjectId) ?? {
                  finished: 0,
                  total: result.pagination.totalItems,
                },
              },
            }
          : {}),
      },
    };
  }

  @Get('learning/materials')
  async materials(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, true);
    const result = await sendTo<{
      items: Array<{ id: string; topicId: string; publishedTestCount?: number } & Record<string, unknown>>;
      pagination: PaginationMeta;
    }>(
      this.learningClient,
      LEARNING_PATTERNS.MATERIAL_LIST,
      query,
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.learningRead,
    );

    const isPracticeFilter =
      query.hasPractice === 'true' || query.hasPractice === '1' || query.mode === 'practice';
    const materialIds = result.items.map((m) => m.id);
    const scope: CurriculumProgressMapRequestDto = query.topicId
      ? { topicIds: [query.topicId], ...(isPracticeFilter ? { practiceOnly: true } : {}) }
      : { materialIds, ...(isPracticeFilter ? { practiceOnly: true } : {}) };
    const computed =
      query.topicId || materialIds.length > 0
        ? await this.resolveCurriculumProgress(headers, actor, scope)
        : null;

    const enrichedItems = result.items.map((m) => ({
      ...m,
      progress: computed?.byMaterial.get(m.id) ?? {
        finished: 0,
        total: Number(m.publishedTestCount ?? 0),
      },
    }));

    return {
      data: enrichedItems,
      meta: {
        requestId,
        pagination: result.pagination,
        ...(query.topicId
          ? {
              progress: {
                topic: computed?.byTopic.get(query.topicId) ?? {
                  finished: 0,
                  total: result.pagination.totalItems,
                },
              },
            }
          : {}),
      },
    };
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

  /**
   * Helper internal: sinkronisasi best-effort ProgressChallenge setelah siswa submit quiz/game.
   * Tidak melempar error agar kegagalan challenge tidak membatalkan hasil submit utama.
   */
  private async syncChallengesAfterQuiz(
    headers: GatewayHeaders,
    actor: ActorContext,
    testEval: Pick<TestForEvaluationInternalDto, 'materialId' | 'educationLevelCode'>,
    submissionResult: GameSubmissionResultDto,
  ): Promise<Array<{ challengeId: string; periodStart: string }>> {
    const meta = this.buildMeta(headers, actor);
    try {
      const level = testEval.educationLevelCode ?? 'SMA';
      const [rawChallenges, rawBadges] = await Promise.all([
        sendTo<ChallengeCatalogItemDto[]>(
          this.learningClient,
          LEARNING_PATTERNS.CHALLENGE_LIST,
          { level, onlyActive: true },
          meta,
          RPC_TIMEOUTS.learningRead,
        ).catch(() => []),
        sendTo<BadgeCatalogItemDto[]>(
          this.learningClient,
          LEARNING_PATTERNS.BADGE_LIST,
          {},
          meta,
          RPC_TIMEOUTS.learningRead,
        ).catch(() => []),
      ]);

      const activeChallenges = Array.isArray(rawChallenges) ? rawChallenges : [];
      const badgeCatalog = Array.isArray(rawBadges) ? rawBadges : [];

      if (activeChallenges.length === 0 && badgeCatalog.length === 0) {
        return [];
      }

      let isTopicCompletedNow = false;
      const hasTopicChallenge = activeChallenges.some((c) => c.type === 'topic_completion');
      const hasTopicBadge = badgeCatalog.some(
        (b) => (b.criteria as Record<string, unknown> | null)?.eventType === 'topic_completion',
      );
      if (
        (hasTopicChallenge || hasTopicBadge) &&
        submissionResult.passed &&
        Boolean(submissionResult.isFirstCompletion)
      ) {
        const computed = await this.resolveCurriculumProgress(headers, actor, {
          materialIds: [testEval.materialId],
        });
        if (computed) {
          isTopicCompletedNow = Array.from(computed.byTopic.values()).some(
            (topicProg) => topicProg.total > 0 && topicProg.finished === topicProg.total,
          );
        }
      }

      const commands = buildChallengeUpdatesAfterQuiz({
        activeChallenges,
        passed: submissionResult.passed,
        isFirstCompletion: Boolean(submissionResult.isFirstCompletion),
        expEarned: submissionResult.expEarned,
        totalExp: submissionResult.totalExp,
        currentStreak: submissionResult.currentStreak ?? 0,
        isTopicCompletedNow,
      });

      const settled =
        commands.length > 0
          ? await Promise.allSettled(
              commands.map((cmd) =>
                sendTo<{ bestValue?: number; currentValue?: number }>(
                  this.progressClient,
                  PROGRESS_PATTERNS.CHALLENGE_UPDATE,
                  {
                    userId: actor.userId,
                    challengeId: cmd.challengeId,
                    periodStart: cmd.periodStart,
                    ...(cmd.incrementValue !== undefined
                      ? { incrementValue: cmd.incrementValue }
                      : {}),
                    ...(cmd.setValue !== undefined ? { setValue: cmd.setValue } : {}),
                  },
                  meta,
                  RPC_TIMEOUTS.progressTransaction,
                ).then((updated) => ({
                  challengeId: cmd.challengeId,
                  periodStart: cmd.periodStart,
                  bestValue: Number(updated?.bestValue ?? updated?.currentValue ?? 0),
                })),
              ),
            )
          : [];

      const fulfilled = settled
        .filter(
          (
            r,
          ): r is PromiseFulfilledResult<{
            challengeId: string;
            periodStart: string;
            bestValue: number;
          }> => r.status === 'fulfilled',
        )
        .map((r) => r.value);

      // Auto-award Badge (best-effort & idempotent): hadiah tier misi + milestone event katalog badge
      const updatedChallengeBestValues = new Map<string, number>(
        fulfilled.map((item) => [item.challengeId, item.bestValue]),
      );

      const badgeEvaluation = evaluateBadgeAwardsAfterActivity({
        activeChallenges,
        updatedChallengeBestValues,
        badgeCatalog,
        educationLevelCode: level,
        passed: submissionResult.passed,
        isFirstCompletion: Boolean(submissionResult.isFirstCompletion),
        totalExp: submissionResult.totalExp,
        currentStreak: submissionResult.currentStreak ?? 0,
        isTopicCompletedNow,
        rankTierName: submissionResult.rank?.tierName ?? null,
      });

      const badgeOps: Promise<unknown>[] = [
        ...badgeEvaluation.directAwardBadgeIds.map((badgeId) =>
          sendTo(
            this.progressClient,
            PROGRESS_PATTERNS.BADGE_AWARD,
            { userId: actor.userId, badgeId },
            meta,
            RPC_TIMEOUTS.progressTransaction,
          ),
        ),
        ...badgeEvaluation.progressUpdates.map((upd) =>
          sendTo(
            this.progressClient,
            PROGRESS_PATTERNS.BADGE_UPDATE_PROGRESS,
            {
              userId: actor.userId,
              badgeId: upd.badgeId,
              incrementValue: upd.incrementValue,
              targetValue: upd.targetValue,
            },
            meta,
            RPC_TIMEOUTS.progressTransaction,
          ),
        ),
      ];
      if (badgeOps.length > 0) {
        await Promise.allSettled(badgeOps);
      }

      return fulfilled.map(({ challengeId, periodStart }) => ({
        challengeId,
        periodStart,
      }));
    } catch (err) {
      console.warn('[Gateway] Gagal sinkronisasi ProgressChallenge pasca-submit:', err);
      return [];
    }
  }

  /**
   * POST /v1/learning/quizzes/:testId/submit (Authenticated)
   * Menyimpan hasil jawaban Quiz siswa (server-side grading anti-cheat atau skor Game Module)
   * sekaligus memperbarui ProgressTest, EXP, DailyActivity, Streak, Level, dan ProgressChallenge.
   */
  @Post('learning/quizzes/:testId/submit')
  async submitQuiz(
    @Param('testId') testId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    if (!actor?.userId) {
      throw new UnauthorizedException({
        error: { code: 'UNAUTHENTICATED', message: 'Autentikasi diperlukan untuk mengirim jawaban quiz.' },
        meta: { requestId },
      });
    }

    const parsedBody = SubmitQuizBodySchema.safeParse(body);
    if (!parsedBody.success) {
      throw new HttpException(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: parsedBody.error.issues[0]?.message ?? 'Payload jawaban quiz tidak valid.',
            details: parsedBody.error.issues.map((issue) => ({
              field: issue.path.join('.') || 'body',
              reason: issue.message,
            })),
          },
          meta: { requestId },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const meta = this.buildMeta(headers, actor);
    const quizBody = parsedBody.data as SubmitQuizRequestDto;

    // 1. Ambil detail soal & kunci jawaban dari learning-service (internal only)
    const testEval = await sendTo<TestForEvaluationInternalDto>(
      this.learningClient,
      LEARNING_PATTERNS.INTERNAL_TEST_GET_FOR_EVAL,
      { testId },
      meta,
      RPC_TIMEOUTS.learningRead,
    );

    const isAuthor = AUTHORING_ROLES.includes(actor.role);
    if (!isAuthor && testEval.status !== 'published') {
      throw new HttpException(
        {
          error: {
            code: 'NOT_FOUND',
            message: 'Soal quiz tidak ditemukan atau belum dipublikasikan.',
          },
          meta: { requestId },
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // 2. Penilaian server-side (anti-cheat) atau normalisasi skor jika quiz berupa Game Module
    let graded: GradedQuizPayload;
    try {
      graded = gradeQuizSubmission(testEval, quizBody);
    } catch (err) {
      if (err instanceof QuizGradingValidationError) {
        throw new HttpException(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: err.message,
            },
            meta: { requestId },
          },
          HttpStatus.BAD_REQUEST,
        );
      }
      throw err;
    }

    // 3. Simpan Submission + Score + Update ProgressTest + Streak + EXP secara atomik di progress-service
    // Domain Rule: Quiz/Game TIDAK pernah memperbarui Rank (Rank khusus Practice SMA)
    const submissionResult = await sendTo<GameSubmissionResultDto>(
      this.progressClient,
      PROGRESS_PATTERNS.SUBMISSION_CREATE,
      {
        userId: actor.userId,
        testId,
        maxScore: graded.maxScore,
        maxAttempts: testEval.maxAttempts,
        rawScore: graded.rawScore,
        rawMax: graded.rawMax,
        unit: graded.unit,
        hintsUsed: quizBody.hintsUsed ?? 0,
        durationSeconds: quizBody.durationSeconds ?? 0,
        sourceType: 'QUIZ',
        eligibleForRank: false,
        answers:
          quizBody.answers ??
          (quizBody.answer !== undefined ? { submittedAnswer: quizBody.answer } : {}),
      },
      meta,
      RPC_TIMEOUTS.progressTransaction,
    );

    // 4. Sinkronisasi ProgressChallenge (best-effort) agar halaman Tantangan langsung ter-update
    const updatedChallenges = await this.syncChallengesAfterQuiz(
      headers,
      actor,
      testEval,
      submissionResult,
    );

    return formatSuccessResponse(requestId, {
      ...submissionResult,
      gradedServerSide: graded.gradedServerSide,
      updatedChallenges,
    });
  }

  /**
   * POST /v1/learning/practices/:testId/submit
   * Submit hasil latihan Practice studi kasus (KHUSUS jenjang SMA).
   * Satu-satunya alur yang memperbarui Rank siswa (user_rank) berdasarkan rata-rata MasteryRule.rankPoint.
   */
  @Post('learning/practices/:testId/submit')
  async submitPractice(
    @Param('testId') testId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    if (!actor?.userId) {
      throw new UnauthorizedException({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Autentikasi diperlukan untuk mengirim jawaban practice.',
        },
        meta: { requestId },
      });
    }

    const parsedBody = SubmitPracticeBodySchema.safeParse(body);
    if (!parsedBody.success) {
      throw new HttpException(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message:
              parsedBody.error.issues[0]?.message ?? 'Payload submit practice tidak valid.',
          },
          meta: { requestId },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const meta = this.buildMeta(headers, actor);

    // 1. Validasi soal & jenjang siswa secara paralel
    const [testEval, authProfiles] = await Promise.all([
      sendTo<TestForEvaluationInternalDto>(
        this.learningClient,
        LEARNING_PATTERNS.INTERNAL_TEST_GET_FOR_EVAL,
        { testId },
        meta,
        RPC_TIMEOUTS.learningRead,
      ),
      sendTo<PublicUserProfileDto[]>(
        this.authClient,
        AUTH_PATTERNS.GET_PUBLIC_PROFILES,
        { userIds: [actor.userId] },
        meta,
        RPC_TIMEOUTS.auth,
      ).catch(() => []),
    ]);

    if (testEval.status !== 'published') {
      throw new HttpException(
        {
          error: {
            code: 'CONFLICT',
            message: 'Soal practice belum dipublikasikan sehingga tidak dapat dikerjakan.',
          },
          meta: { requestId },
        },
        HttpStatus.CONFLICT,
      );
    }

    // Domain Rule 1: Practice & Rank khusus jenjang SMA
    const studentLevel = authProfiles?.[0]?.educationLevel?.toUpperCase() ?? null;
    if (
      testEval.educationLevelCode !== 'SMA' ||
      (actor.role === 'student' && studentLevel && studentLevel !== 'SMA')
    ) {
      throw new HttpException(
        {
          error: {
            code: 'PRACTICE_SMA_ONLY',
            message: 'Modul Practice dan perolehan Rank hanya diperuntukkan untuk jenjang SMA.',
          },
          meta: { requestId },
        },
        HttpStatus.FORBIDDEN,
      );
    }

    // Domain Rule 2: Pastikan soal yang disubmit benar-benar soal Practice (bukan Quiz/Game murni)
    const isPracticeTest =
      ['case_study', 'code_debugger', 'fill_blank'].includes(testEval.questionType) ||
      testEval.testCases.length > 0;
    if (!isPracticeTest) {
      throw new HttpException(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message:
              'Soal ini adalah Quiz/Game, bukan soal Practice. Gunakan endpoint submit quiz atau game.',
          },
          meta: { requestId },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    // 2. Ambil seluruh ID soal Practice SMA agar perhitungan rata-rata Rank terisolasi dari Quiz/Game
    const practiceScope = await sendTo<{ practiceTestIds: string[] }>(
      this.learningClient,
      LEARNING_PATTERNS.INTERNAL_PRACTICE_TEST_IDS,
      {},
      meta,
      RPC_TIMEOUTS.learningRead,
    ).catch(() => ({ practiceTestIds: [testId] }));

    const practiceBody = parsedBody.data;
    const rubricScore =
      practiceBody.rubric !== undefined
        ? Number(
            (
              practiceBody.rubric.functionalCorrectness +
              practiceBody.rubric.structureReadability +
              practiceBody.rubric.commentsDocumentation +
              practiceBody.rubric.efficiencyOptimization
            ).toFixed(2),
          )
        : practiceBody.rubricScore !== undefined
          ? Number(practiceBody.rubricScore.toFixed(2))
          : Number(((practiceBody.score ?? 0) / 10).toFixed(2));
    const highestHintLevel = practiceBody.highestHintLevel ?? practiceBody.hintsUsed;

    const submissionResult = await sendTo<GameSubmissionResultDto>(
      this.progressClient,
      PROGRESS_PATTERNS.SUBMISSION_CREATE,
      {
        userId: actor.userId,
        testId,
        maxScore: 100,
        maxAttempts: testEval.maxAttempts,
        rubricScore,
        rawScore: Number((rubricScore * 10).toFixed(2)),
        rawMax: 100,
        unit: 'rubric_points',
        highestHintLevel,
        hintsUsed: highestHintLevel,
        durationSeconds: practiceBody.durationSeconds,
        sourceType: 'CASE_STUDY',
        eligibleForRank: true,
        rankMenu: 'PRACTICE_SMA',
        practiceTestIds: practiceScope.practiceTestIds,
        answers: {
          ...(practiceBody.answers ?? {}),
          language: practiceBody.language,
          ...(practiceBody.rubric ? { rubric: practiceBody.rubric } : {}),
          ...(practiceBody.code ? { code: practiceBody.code } : {}),
          ...(practiceBody.passedTestCases !== undefined
            ? { passedTestCases: practiceBody.passedTestCases }
            : {}),
          ...(practiceBody.totalTestCases !== undefined
            ? { totalTestCases: practiceBody.totalTestCases }
            : {}),
        },
      },
      meta,
      RPC_TIMEOUTS.progressTransaction,
    );

    const updatedChallenges = await this.syncChallengesAfterQuiz(
      headers,
      actor,
      testEval,
      submissionResult,
    );

    return formatSuccessResponse(requestId, {
      ...submissionResult,
      updatedChallenges,
    });
  }

  // Buka Hint Bertingkat (Level 1: pseudocode, Level 2: cloze_code, Level 3: full_code)
  // Anti-cheat Rank Kabiru: saat siswa membuka hint, level tertinggi langsung dikunci di progress-service.
  @Get('learning/tests/:testId/hints/:level')
  async testHintByLevel(
    @Param('testId') testId: string,
    @Param('level') level: string,
    @Headers() headers: GatewayHeaders,
  ) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, true);
    const meta = this.buildMeta(headers, actor);

    const hintResult = await sendTo<unknown>(
      this.learningClient,
      LEARNING_PATTERNS.TEST_GET_HINT_BY_LEVEL,
      { testId, level },
      meta,
      RPC_TIMEOUTS.learningRead,
    );

    const parsedLevel = Number(level);
    if (
      actor?.userId &&
      actor.role === 'student' &&
      Number.isInteger(parsedLevel) &&
      parsedLevel >= 1 &&
      parsedLevel <= 3
    ) {
      await sendTo(
        this.progressClient,
        PROGRESS_PATTERNS.TEST_RECORD_HINT,
        { userId: actor.userId, testId, level: parsedLevel },
        meta,
        RPC_TIMEOUTS.progressTransaction,
      ).catch(() => null);
    }

    return formatSuccessResponse(requestId, hintResult);
  }

  @Get('learning/tests/:testId')
  testDetail(@Param('testId') testId: string, @Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.TEST_GET_DETAIL, { testId });
  }

  @Get('learning/challenges')
  async challenges(@Query() query: QueryParams, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, true);
    const meta = this.buildMeta(headers, actor);

    const catalog = await sendTo<ChallengeCatalogItemDto[]>(
      this.learningClient,
      LEARNING_PATTERNS.CHALLENGE_LIST,
      query,
      meta,
      RPC_TIMEOUTS.learningRead,
    );

    let progressRecords: ProgressChallengeRecordLike[] = [];
    if (actor?.userId) {
      try {
        progressRecords = await sendTo<ProgressChallengeRecordLike[]>(
          this.progressClient,
          PROGRESS_PATTERNS.CHALLENGE_LIST,
          { userId: actor.userId },
          meta,
          RPC_TIMEOUTS.progressRead,
        );
      } catch (err) {
        console.warn('[Gateway] Gagal memuat progress tantangan dari progress-service:', err);
      }
    }

    const enriched = mergeChallengesWithProgress(catalog, progressRecords);
    return formatSuccessResponse(requestId, enriched);
  }

  /**
   * GET /v1/learning/challenges/:challengeId
   * Mengambil detail 1 Misi / Side Quest Game beserta progres siswa saat ini (untuk halaman Game/Event di LMS).
   */
  @Get('learning/challenges/:challengeId')
  async challengeDetail(
    @Param('challengeId') challengeId: string,
    @Headers() headers: GatewayHeaders,
  ) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, true);
    const meta = this.buildMeta(headers, actor);

    const challenge = await sendTo<ChallengeCatalogItemDto>(
      this.learningClient,
      LEARNING_PATTERNS.CHALLENGE_GET_DETAIL,
      { challengeId },
      meta,
      RPC_TIMEOUTS.learningRead,
    );

    let progressRecords: ProgressChallengeRecordLike[] = [];
    if (actor?.userId) {
      try {
        progressRecords = await sendTo<ProgressChallengeRecordLike[]>(
          this.progressClient,
          PROGRESS_PATTERNS.CHALLENGE_LIST,
          { userId: actor.userId },
          meta,
          RPC_TIMEOUTS.progressRead,
        );
      } catch (err) {
        console.warn('[Gateway] Gagal memuat progress tantangan dari progress-service:', err);
      }
    }

    const [enriched] = mergeChallengesWithProgress([challenge], progressRecords);
    return formatSuccessResponse(requestId, enriched);
  }

  /**
   * POST /v1/learning/challenges/:challengeId/submit
   * Menyimpan hasil permainan Side Quest / Event Game (tanpa relasi ke Material/Test),
   * mencairkan reward EXP per tier secara anti-farming, memberikan Badge otomatis, dan memperbarui Streak/Level.
   * Domain Rule: Tidak memperbarui user_rank (Rank khusus Practice SMA).
   */
  @Post('learning/challenges/:challengeId/submit')
  async submitChallengeGame(
    @Param('challengeId') challengeId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    if (!actor) {
      throw new UnauthorizedException({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Login diperlukan untuk menyimpan hasil Side Quest / Event Game.',
        },
        meta: { requestId },
      });
    }

    const parsedBody = SubmitChallengeGameBodySchema.safeParse(body);
    if (!parsedBody.success) {
      throw new HttpException(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message:
              parsedBody.error.issues[0]?.message ?? 'Payload hasil Side Quest Game tidak valid.',
          },
          meta: { requestId },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const meta = this.buildMeta(headers, actor);

    // 1. Ambil definisi Challenge dari learning-service
    const challenge = await sendTo<ChallengeCatalogItemDto>(
      this.learningClient,
      LEARNING_PATTERNS.CHALLENGE_GET_DETAIL,
      { challengeId },
      meta,
      RPC_TIMEOUTS.learningRead,
    );

    if (!challenge.gameModuleVersionId) {
      throw new HttpException(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Misi ini tidak memiliki modul mini-game yang tertaut.',
          },
          meta: { requestId },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!challenge.isActive) {
      throw new HttpException(
        {
          error: {
            code: 'CONFLICT',
            message: 'Misi / Event Game ini sedang tidak aktif.',
          },
          meta: { requestId },
        },
        HttpStatus.CONFLICT,
      );
    }

    const now = new Date();
    if (challenge.startsAt && now.getTime() < new Date(challenge.startsAt).getTime()) {
      throw new HttpException(
        {
          error: {
            code: 'CONFLICT',
            message: 'Event Game ini belum dimulai.',
          },
          meta: { requestId },
        },
        HttpStatus.CONFLICT,
      );
    }

    if (challenge.endsAt && now.getTime() > new Date(challenge.endsAt).getTime()) {
      throw new HttpException(
        {
          error: {
            code: 'CONFLICT',
            message: 'Periode Event Game ini sudah berakhir.',
          },
          meta: { requestId },
        },
        HttpStatus.CONFLICT,
      );
    }

    // 2. Validasi jenjang jika Challenge dikhususkan untuk jenjang tertentu (hanya untuk siswa)
    if (actor.role === 'student' && challenge.educationLevelCode) {
      const [userProfile, authProfiles] = await Promise.all([
        sendTo<{ educationLevel?: string | null }>(
          this.userClient,
          USER_PATTERNS.PROFILE_GET,
          { userId: actor.userId },
          meta,
          RPC_TIMEOUTS.user,
        ).catch(() => null),
        sendTo<PublicUserProfileDto[]>(
          this.authClient,
          AUTH_PATTERNS.GET_PUBLIC_PROFILES,
          { userIds: [actor.userId] },
          meta,
          RPC_TIMEOUTS.auth,
        ).catch(() => []),
      ]);

      const studentLevel = (
        userProfile?.educationLevel ??
        authProfiles?.[0]?.educationLevel ??
        null
      )?.toUpperCase();

      if (studentLevel && studentLevel !== challenge.educationLevelCode.toUpperCase()) {
        throw new HttpException(
          {
            error: {
              code: 'FORBIDDEN',
              message: `Event Game ini khusus untuk jenjang ${challenge.educationLevelCode}.`,
            },
            meta: { requestId },
          },
          HttpStatus.FORBIDDEN,
        );
      }
    }

    // 3. Eksekusi transaksi submit + anti-farming EXP + Badge di progress-service
    const periodStart = resolveChallengePeriodStart(challenge.period, now);
    const result = await sendTo<ChallengeGameSubmissionResultDto>(
      this.progressClient,
      PROGRESS_PATTERNS.CHALLENGE_SUBMIT_GAME,
      {
        userId: actor.userId,
        challengeId: challenge.id,
        periodStart,
        maxScore: challenge.maxScore ?? 100,
        score: parsedBody.data.score,
        rawScore: parsedBody.data.rawScore,
        rawMax: parsedBody.data.rawMax,
        unit: parsedBody.data.unit ?? null,
        tiers: challenge.tiers.map((t) => ({
          id: t.id,
          tier: t.tier,
          threshold: t.threshold,
          rewardExp: t.rewardExp,
          badgeId: t.badge?.id ?? null,
        })),
      },
      meta,
      RPC_TIMEOUTS.progressTransaction,
    );

    // 4. Lengkapi metadata badge yang baru diraih dari definisi tier challenge
    const badgeById = new Map(
      challenge.tiers
        .filter((t): t is typeof t & { badge: NonNullable<typeof t.badge> } => Boolean(t.badge))
        .map((t) => [t.badge.id, { id: t.badge.id, code: t.badge.code, name: t.badge.name }]),
    );
    const newlyAwardedBadges = (result.newlyAwardedBadgeIds ?? [])
      .map((id) => badgeById.get(id))
      .filter((b): b is { id: string; code: string; name: string } => Boolean(b));

    // 5. Best-effort evaluasi badge milestone global (misal total_exp / streak yang baru tercapai)
    try {
      const badgeCatalog = await sendTo<BadgeCatalogItemDto[]>(
        this.learningClient,
        LEARNING_PATTERNS.BADGE_LIST,
        {},
        meta,
        RPC_TIMEOUTS.learningRead,
      );

      const milestoneEval = evaluateBadgeAwardsAfterActivity({
        activeChallenges: [],
        updatedChallengeBestValues: new Map(),
        badgeCatalog,
        educationLevelCode: challenge.educationLevelCode ?? '',
        passed: result.passed,
        isFirstCompletion: false,
        totalExp: result.totalExp,
        currentStreak: result.currentStreak,
        isTopicCompletedNow: false,
        rankTierName: null,
      });

      const milestoneOps = milestoneEval.directAwardBadgeIds.map((badgeId) =>
        sendTo(
          this.progressClient,
          PROGRESS_PATTERNS.BADGE_AWARD,
          { userId: actor.userId, badgeId },
          meta,
          RPC_TIMEOUTS.progressTransaction,
        ),
      );
      if (milestoneOps.length > 0) {
        await Promise.allSettled(milestoneOps);
      }
    } catch (err) {
      console.warn('[Gateway] Gagal evaluasi badge milestone pasca Side Quest:', err);
    }

    return formatSuccessResponse(requestId, {
      ...result,
      newlyAwardedBadges,
    });
  }

  @Get('learning/badges')
  badges(@Headers() headers: GatewayHeaders) {
    return this.learningRead(headers, LEARNING_PATTERNS.BADGE_LIST, {});
  }

  @Post('learning/challenges')
  createChallenge(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.CHALLENGE_CREATE, body);
  }

  @Patch('learning/challenges/:challengeId')
  updateChallenge(
    @Param('challengeId') challengeId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, LEARNING_PATTERNS.CHALLENGE_UPDATE, {
      ...body,
      challengeId,
    });
  }

  @Delete('learning/challenges/:challengeId')
  deleteChallenge(@Param('challengeId') challengeId: string, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.CHALLENGE_DELETE, { challengeId });
  }

  @Post('learning/badges')
  createBadge(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.BADGE_CREATE, body);
  }

  @Patch('learning/badges/:badgeId')
  updateBadge(
    @Param('badgeId') badgeId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(headers, LEARNING_PATTERNS.BADGE_UPDATE, { ...body, badgeId });
  }

  @Delete('learning/badges/:badgeId')
  deleteBadge(@Param('badgeId') badgeId: string, @Headers() headers: GatewayHeaders) {
    return this.learningWrite(headers, LEARNING_PATTERNS.BADGE_DELETE, { badgeId });
  }

  /**
   * GET /v1/progress/badges
   * Daftar badge yang sudah diperoleh siswa yang sedang login (diperkaya katalog badge).
   */
  @Get('progress/badges')
  async getMyBadges(@Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    if (!actor?.userId) {
      throw new UnauthorizedException({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Autentikasi diperlukan untuk melihat badge.',
        },
        meta: { requestId },
      });
    }

    const meta = this.buildMeta(headers, actor);
    const [earnedRows, catalog] = await Promise.all([
      sendTo<Array<{ userId: string; badgeId: string; awardedAt: string }>>(
        this.progressClient,
        PROGRESS_PATTERNS.BADGE_USER_LIST,
        { userId: actor.userId },
        meta,
        RPC_TIMEOUTS.progressRead,
      ).catch(() => []),
      sendTo<BadgeCatalogItemDto[]>(
        this.learningClient,
        LEARNING_PATTERNS.BADGE_LIST,
        {},
        meta,
        RPC_TIMEOUTS.learningRead,
      ).catch(() => []),
    ]);

    const catalogById = new Map((catalog ?? []).map((b) => [b.id, b]));
    const items = (earnedRows ?? []).map((row) => ({
      badgeId: row.badgeId,
      awardedAt: row.awardedAt,
      badge: catalogById.get(row.badgeId) ?? null,
    }));

    return formatSuccessResponse(requestId, items);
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
    // FR-20b: Guru, Developer, dan Admin dapat memilih jalur template maupun custom
    return this.learningWrite(headers, GAME_PATTERNS.MODULE_CREATE, body, AUTHORING_ROLES);
  }

  @Post('game/modules/:moduleId/duplicate')
  duplicateGameModule(
    @Param('moduleId') moduleId: string,
    @Body() body: JsonBody,
    @Headers() headers: GatewayHeaders,
  ) {
    // Clone-on-Modify: duplikasi modul PUBLISHED (atau milik sendiri) menjadi DRAFT baru milik aktor
    return this.learningWrite(
      headers,
      GAME_PATTERNS.MODULE_DUPLICATE,
      { ...body, moduleId },
      AUTHORING_ROLES,
    );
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
      AUTHORING_ROLES,
    );
  }

  @Post('game/versions/:versionId/reset-template-files')
  resetGameVersionTemplateFiles(
    @Param('versionId') versionId: string,
    @Headers() headers: GatewayHeaders,
  ) {
    return this.learningWrite(
      headers,
      GAME_PATTERNS.VERSION_RESET_TEMPLATE_FILES,
      { versionId },
      AUTHORING_ROLES,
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

    if (typeof body.testId === 'string' && (!body.prompt || !body.questionType || !body.payload)) {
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

  /**
   * POST /v1/ai/chat (Integrasi Chatbot RAG -> Learning Service -> AI Chat Service)
   * Otomatis melengkapi konteks soal dari learning-service jika Frontend mengirimkan testId
   * tanpa quizContext, lalu meneruskannya ke ai-service ('ai.chat.generate').
   */
  @Post('ai/chat')
  async aiGenerateChat(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);

    let enrichedPayload: Record<string, unknown> = {
      ...body,
      userId: body.userId ?? actor?.userId,
    };

    if (typeof body.testId === 'string' && !body.quizContext) {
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
          quizContext: `Jenis: ${ctx.questionType}\nPertanyaan: ${ctx.prompt}\nPayload: ${JSON.stringify(ctx.payload ?? {})}`,
        };
      } catch {
        // Jika testId tidak ditemukan di DB, tetap teruskan body apa adanya ke ai-service
      }
    }

    const result = await sendTo<unknown>(
      this.aiClient,
      AI_PATTERNS.CHAT_GENERATE,
      enrichedPayload,
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.aiAgent,
    );

    return formatSuccessResponse(requestId, result);
  }

  // ==========================================
  // PROGRESS SERVICE
  // ==========================================

  /**
   * POST /v1/progress/submissions
   * Mengevaluasi hasil penyelesaian game kuis pada Materi (normalisasi skor bintang/poin -> 0..100),
   * mencatat Submission + Score, serta mencairkan EXP berdasarkan MasteryRule CMS secara anti-farming.
   */
  @Post('progress/submissions')
  async createSubmission(@Body() body: JsonBody, @Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    if (!actor) {
      throw new UnauthorizedException({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Login diperlukan untuk menyimpan hasil permainan.',
        },
        meta: { requestId },
      });
    }

    const parsed = SubmitGameResultSchema.safeParse(body);
    if (!parsed.success) {
      throw new HttpException(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Payload hasil permainan tidak valid.',
          },
          meta: { requestId },
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    // 1. Verifikasi keberadaan soal/kuis di learning-service
    const testMeta = await sendTo<TestForEvaluationInternalDto>(
      this.learningClient,
      LEARNING_PATTERNS.INTERNAL_TEST_GET_FOR_EVAL,
      { testId: parsed.data.testId },
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.learningRead,
    );

    // 2. Normalisasi skor & cairkan EXP + Streak di progress-service (dikembalikan ke Host -> kabiru:result)
    // Domain Rule: Game TIDAK memperbarui Rank (Rank khusus Practice SMA)
    const submissionResult = await sendTo<GameSubmissionResultDto>(
      this.progressClient,
      PROGRESS_PATTERNS.SUBMISSION_CREATE,
      {
        ...parsed.data,
        userId: actor.userId,
        maxScore: 100,
        maxAttempts: testMeta.maxAttempts,
        testPoints: testMeta.points,
        sourceType: 'QUIZ',
        eligibleForRank: false,
      },
      this.buildMeta(headers, actor),
      RPC_TIMEOUTS.progressTransaction,
    );

    const updatedChallenges = await this.syncChallengesAfterQuiz(
      headers,
      actor,
      testMeta,
      submissionResult,
    );

    return formatSuccessResponse(requestId, {
      ...submissionResult,
      updatedChallenges,
    });
  }

  /**
   * GET /v1/progress/leaderboard
   *
   * Mengambil leaderboard berdasarkan total EXP dari progress-service.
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
    const meta = this.buildMeta(headers, actor);
    const [userProfiles, authProfiles] =
      userIds.length === 0
        ? [[], []]
        : await Promise.all([
            sendTo<
              Array<{
                userId: string;
                fullName: string;
                avatarUrl?: string | null;
              }>
            >(
              this.userClient,
              USER_PATTERNS.PROFILE_LIST,
              { userIds },
              meta,
              RPC_TIMEOUTS.user,
            ).catch(() => []),
            sendTo<PublicUserProfileDto[]>(
              this.authClient,
              AUTH_PATTERNS.GET_PUBLIC_PROFILES,
              { userIds },
              meta,
              RPC_TIMEOUTS.auth,
            ).catch(() => []),
          ]);

    const enrichedItems: LeaderboardEntryDto[] = enrichLeaderboardEntries(
      result.items,
      userProfiles,
      authProfiles,
    );

    return formatSuccessResponse(requestId, {
      items: enrichedItems,
      pagination: result.pagination,
    });
  }

  /**
   * GET /v1/progress/rank-tiers
   * Daftar tingkatan Rank (Perunggu, Perak, Emas, Platinum, Diamond — skala 0.00–5.00) khusus modul Practice SMA.
   */
  @Get('progress/rank-tiers')
  getRankTiers(@Headers() headers: GatewayHeaders) {
    return this.forwardPublic(
      this.progressClient,
      headers,
      PROGRESS_PATTERNS.RANK_TIERS,
      {},
      RPC_TIMEOUTS.progressRead,
    );
  }

  /**
   * GET /v1/progress/rank
   * Mengambil Rank Practice milik siswa yang sedang login (khusus jenjang SMA).
   * Siswa SD/SMP akan menerima eligible=false & rank=null.
   */
  @Get('progress/rank')
  async getMyRank(@Headers() headers: GatewayHeaders) {
    const requestId = getRequestId(headers);
    const actor = await this.resolveActor(headers, false);
    if (!actor?.userId) {
      throw new UnauthorizedException({
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Autentikasi diperlukan untuk melihat rank.',
        },
        meta: { requestId },
      });
    }

    const meta = this.buildMeta(headers, actor);
    const [authProfiles, ranks] = await Promise.all([
      sendTo<PublicUserProfileDto[]>(
        this.authClient,
        AUTH_PATTERNS.GET_PUBLIC_PROFILES,
        { userIds: [actor.userId] },
        meta,
        RPC_TIMEOUTS.auth,
      ).catch(() => []),
      sendTo<
        Array<{
          menu: string;
          averagePoint: number | string;
          rankTier: { id: string; name: string };
          updatedAt: string;
        }>
      >(
        this.progressClient,
        PROGRESS_PATTERNS.RANK_LIST,
        { userId: actor.userId },
        meta,
        RPC_TIMEOUTS.progressRead,
      ),
    ]);

    const level = authProfiles?.[0]?.educationLevel?.toUpperCase() ?? null;
    if (actor.role === 'student' && level && level !== 'SMA') {
      return formatSuccessResponse(requestId, {
        eligible: false,
        educationLevel: level,
        rank: null,
        ranks: [],
      });
    }

    const sortedRanks = [...(ranks ?? [])].sort(
      (a, b) => Number(b.averagePoint) - Number(a.averagePoint),
    );
    const topRank = sortedRanks[0] ?? null;

    return formatSuccessResponse(requestId, {
      eligible: true,
      educationLevel: level ?? 'SMA',
      rank: topRank
        ? {
            menu: topRank.menu,
            averagePoint: Number(topRank.averagePoint),
            tierName: topRank.rankTier.name,
            updatedAt: topRank.updatedAt,
          }
        : null,
      ranks: sortedRanks.map((r) => ({
        menu: r.menu,
        averagePoint: Number(r.averagePoint),
        tierName: r.rankTier.name,
        updatedAt: r.updatedAt,
      })),
    });
  }
}