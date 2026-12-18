import type { OpenAPIObject } from '@nestjs/swagger';

type HttpMethod = 'get' | 'post' | 'patch' | 'put' | 'delete';

interface QueryParamSpec {
  name: string;
  description: string;
  required?: boolean;
  type?: 'string' | 'integer' | 'boolean';
  enum?: string[];
  example?: string | number | boolean;
}

interface EndpointSpec {
  summary: string;
  description?: string;
  roles?: string[];
  deprecated?: boolean;
  query?: QueryParamSpec[];
  requestBody?: {
    required?: boolean;
    example: Record<string, unknown>;
    schema?: Record<string, unknown>;
  };
}

const HTTP_METHODS: HttpMethod[] = ['get', 'post', 'patch', 'put', 'delete'];

export const SWAGGER_TAGS = [
  { name: 'Health', description: 'Status kesehatan API Gateway dan koneksi microservice.' },
  {
    name: 'Auth & MFA',
    description:
      'Registrasi siswa, login (email/username), Google OAuth 2.0, rotasi refresh token, aktivasi akun Admin, dan TOTP MFA (RFC 6238).',
  },
  {
    name: 'Users & Profile',
    description: 'Profil pengguna aktif, profil lengkap siswa, serta manajemen user & RBAC khusus Admin.',
  },
  {
    name: 'Learning (Student)',
    description:
      'Eksplorasi kurikulum (SD/SMP/SMA), progress siswa bottom-up, daftar materi & practice, quiz, tantangan, badge, dan submit jawaban quiz.',
  },
  {
    name: 'Learning (Authoring & Assets)',
    description: 'CRUD Subject, Topic, Material, Test/Soal, serta upload & baca aset pembelajaran (Teacher/Developer/Admin).',
  },
  {
    name: 'Game Module Studio',
    description: 'Katalog template game, manajemen modul game & versi, editor kode/konfigurasi, publikasi, dan runtime player.',
  },
  {
    name: 'AI Service',
    description: 'Status Ollama, generate teks, penilaian kode (submit), hint bertingkat (Gemini), dan chatbot RAG.',
  },
  {
    name: 'Progress & Gamification',
    description: 'Penyimpanan hasil game submission (normalisasi skor + EXP anti-farming) dan leaderboard mingguan.',
  },
] as const;

const PUBLIC_ENDPOINTS = new Set<string>([
  'GET /v1/health',
  'GET /v1/auth/username-availability',
  'POST /v1/auth/register',
  'POST /v1/auth/login',
  'POST /v1/auth/refresh',
  'POST /v1/auth/logout',
  'POST /v1/auth/activate',
  'POST /v1/auth/mfa/verify',
  'POST /v1/auth/google',
  'GET /v1/ai/health',
  'GET /v1/ai/ollama-status',
  'POST /v1/ai/generate',
]);

const OPTIONAL_AUTH_ENDPOINTS = new Set<string>([
  'GET /v1/learning/education-levels',
  'GET /v1/learning/subjects',
  'GET /v1/learning/curricula',
  'GET /v1/learning/topics',
  'GET /v1/learning/materials',
  'GET /v1/learning/materials/{materialId}',
  'GET /v1/learning/materials/{materialId}/practices',
  'GET /v1/learning/materials/{materialId}/quizzes',
  'GET /v1/learning/tests/{testId}',
  'GET /v1/learning/tests/{testId}/hints/{level}',
  'GET /v1/learning/challenges',
  'GET /v1/learning/badges',
  'GET /v1/learning/assets/{assetId}',
  'GET /v1/game/templates',
  'GET /v1/game/templates/{templateId}',
  'GET /v1/game/player/{versionId}',
]);

const ENDPOINT_SPECS: Record<string, EndpointSpec> = {
  // Health
  'GET /v1/health': {
    summary: 'Health check API Gateway & learning-service',
  },

  // Auth & MFA
  'GET /v1/auth/username-availability': {
    summary: 'Cek ketersediaan username saat registrasi',
    query: [{ name: 'username', required: true, description: 'Username yang ingin dicek (case-insensitive)', example: 'budi.santoso' }],
  },
  'POST /v1/auth/register': {
    summary: 'Registrasi akun siswa baru',
    requestBody: {
      example: {
        email: 'siswa.baru@kabiru.id',
        username: 'siswa.baru',
        password: 'password123',
        schoolName: 'SMA Negeri 1 Kabiru',
        educationLevel: 'SMA',
      },
    },
  },
  'POST /v1/auth/login': {
    summary: 'Login email/username + password (mendukung 2-tahap MFA)',
    description:
      'Jika akun mengaktifkan MFA, response mengembalikan `{ mfaRequired: true, mfaToken, expiresIn: 300 }` untuk dilanjutkan ke `POST /v1/auth/mfa/verify`.',
    requestBody: {
      example: { email: 'admin@kabiru.id', password: 'password123' },
    },
  },
  'POST /v1/auth/refresh': {
    summary: 'Rotasi accessToken & refreshToken',
    requestBody: { example: { refreshToken: '<refresh_token_jwt>' } },
  },
  'POST /v1/auth/logout': {
    summary: 'Revoke refreshToken dan keluar sesi',
    requestBody: { example: { refreshToken: '<refresh_token_jwt>' } },
  },
  'POST /v1/auth/activate': {
    summary: 'Aktivasi akun dari One-Time Activation Link (set password)',
    requestBody: {
      example: { token: '<one_time_activation_token>', password: 'PasswordBaru123!' },
    },
  },
  'POST /v1/auth/mfa/verify': {
    summary: 'Verifikasi OTP 6-digit untuk menyelesaikan login 2-tahap MFA',
    requestBody: {
      example: { mfaToken: '<mfa_token_jwt>', code: '123456' },
    },
  },
  'POST /v1/auth/mfa/setup': {
    summary: 'Generate secret TOTP & otpauthUrl untuk QR Code Authenticator',
    roles: ['student', 'teacher', 'developer', 'admin'],
  },
  'POST /v1/auth/mfa/enable': {
    summary: 'Konfirmasi OTP pertama untuk mengaktifkan MFA',
    roles: ['student', 'teacher', 'developer', 'admin'],
    requestBody: { example: { code: '123456' } },
  },
  'POST /v1/auth/mfa/disable': {
    summary: 'Nonaktifkan MFA (wajib password + kode OTP)',
    roles: ['student', 'teacher', 'developer', 'admin'],
    requestBody: { example: { password: 'password123', code: '123456' } },
  },
  'POST /v1/auth/google': {
    summary: 'Login/Daftar LMS Siswa via Google OAuth 2.0 (SPA Auth Code Flow)',
    description: 'Khusus role `student`. Role Dashboard (`teacher`, `developer`, `admin`) ditolak dengan `403`.',
    requestBody: {
      example: { code: '<google_authorization_code>', redirectUri: 'postmessage' },
    },
  },

  // Users & Profile
  'GET /v1/users/me': {
    summary: 'Ambil profil pengguna yang sedang login',
  },
  'GET /v1/students/me/profile': {
    summary: 'Ambil profil lengkap siswa (rank, streak, EXP, level, tantangan hari ini)',
    roles: ['student'],
  },
  'PATCH /v1/users/me/profile': {
    summary: 'Perbarui profil pengguna yang sedang login',
    requestBody: {
      example: {
        fullName: 'Budi Santoso',
        schoolName: 'SMA Negeri 1 Kabiru',
        educationLevel: 'SMA',
        phone: '081234567890',
      },
    },
  },
  'GET /v1/users': {
    summary: 'Daftar seluruh pengguna (khusus Admin)',
    roles: ['admin'],
    query: [
      { name: 'role', description: 'Filter role pengguna', enum: ['student', 'teacher', 'developer', 'admin'] },
      { name: 'search', description: 'Cari berdasarkan nama atau email' },
    ],
  },
  'GET /v1/users/{userId}': {
    summary: 'Detail pengguna berdasarkan userId (khusus Admin)',
    roles: ['admin'],
  },
  'PATCH /v1/users/{userId}/role': {
    summary: 'Ubah role pengguna (khusus Admin)',
    roles: ['admin'],
    requestBody: { example: { role: 'teacher' } },
  },
  'POST /v1/users': {
    summary: 'Buat akun baru oleh Admin (tanpa password → kirim One-Time Activation Link)',
    roles: ['admin'],
    requestBody: {
      example: {
        email: 'guru.baru@kabiru.id',
        fullName: 'Ibu Sari',
        role: 'teacher',
        schoolName: 'SMA Negeri 1 Kabiru',
        educationLevel: 'SMA',
      },
    },
  },
  'POST /v1/users/{userId}/resend-activation': {
    summary: 'Kirim ulang One-Time Activation Link & hanguskan token lama (khusus Admin)',
    roles: ['admin'],
  },
  'POST /v1/users/{userId}/mfa/reset': {
    summary: 'Reset MFA pengguna & cabut seluruh refresh token aktif (khusus Admin)',
    roles: ['admin'],
  },

  // Learning (Student)
  'GET /v1/learning/education-levels': {
    summary: 'Daftar jenjang pendidikan (SD, SMP, SMA)',
  },
  'GET /v1/learning/subjects': {
    summary: 'Daftar mata pelajaran + progress siswa (finished/total topic)',
    query: [
      { name: 'level', description: 'Kode jenjang pendidikan', enum: ['SD', 'SMP', 'SMA'], example: 'SMA' },
      { name: 'search', description: 'Pencarian nama mata pelajaran' },
    ],
  },
  'GET /v1/learning/curricula': {
    summary: '[Deprecated] Alias lama dari GET /v1/learning/subjects',
    deprecated: true,
    query: [{ name: 'level', description: 'Kode jenjang pendidikan', enum: ['SD', 'SMP', 'SMA'], example: 'SMA' }],
  },
  'GET /v1/learning/topics': {
    summary: 'Daftar topik per mata pelajaran + progress material & summary subject di meta.progress',
    query: [
      { name: 'level', description: 'Kode jenjang pendidikan', enum: ['SD', 'SMP', 'SMA'], example: 'SMA' },
      { name: 'subjectId', description: 'UUID mata pelajaran' },
      { name: 'status', description: 'Filter status konten (khusus author)', enum: ['draft', 'published', 'archived'] },
      { name: 'search', description: 'Kata kunci judul/deskripsi topik' },
      { name: 'page', type: 'integer', description: 'Nomor halaman (default 1)', example: 1 },
      { name: 'limit', type: 'integer', description: 'Jumlah item per halaman (default 20)', example: 20 },
    ],
  },
  'GET /v1/learning/materials': {
    summary: 'Daftar materi per topik atau filter khusus menu Practice + progress test',
    query: [
      { name: 'topicId', description: 'UUID topik (opsional jika hasPractice=true / mode=practice)' },
      { name: 'hasPractice', type: 'boolean', description: 'Set true untuk menampilkan materi yang memiliki soal Practice', example: true },
      { name: 'mode', description: 'Set "practice" sebagai alias hasPractice=true', enum: ['practice'] },
      { name: 'level', description: 'Kode jenjang (digunakan saat filter tanpa topicId)', enum: ['SD', 'SMP', 'SMA'], example: 'SMA' },
      { name: 'subjectId', description: 'UUID mata pelajaran (opsional)' },
      { name: 'search', description: 'Kata kunci judul materi' },
      { name: 'page', type: 'integer', description: 'Nomor halaman (default 1)', example: 1 },
      { name: 'limit', type: 'integer', description: 'Jumlah item per halaman (default 50)', example: 50 },
    ],
  },
  'GET /v1/learning/materials/{materialId}': {
    summary: 'Detail materi belajar beserta daftar soal publik (tanpa kunci jawaban)',
  },
  'GET /v1/learning/materials/{materialId}/practices': {
    summary: 'Daftar soal Practice studi kasus untuk satu materi',
  },
  'GET /v1/learning/materials/{materialId}/quizzes': {
    summary: 'Daftar soal Quiz untuk satu materi (beserta metadata GameModuleVersion)',
  },
  'POST /v1/learning/quizzes/{testId}/submit': {
    summary: 'Submit jawaban Quiz siswa (server-side grading + simpan Submission, ProgressTest & EXP)',
    requestBody: {
      example: {
        selectedOption: 'A',
        durationSeconds: 45,
        hintsUsed: 0,
      },
    },
  },
  'GET /v1/learning/tests/{testId}': {
    summary: 'Detail soal berdasarkan testId',
  },
  'GET /v1/learning/tests/{testId}/hints/{level}': {
    summary: 'Ambil hint bertingkat berdasarkan level (1: pseudocode, 2: cloze_code, 3: full_code)',
  },
  'GET /v1/learning/challenges': {
    summary: 'Daftar tantangan + progress tantangan milik siswa (jika login)',
    query: [{ name: 'level', description: 'Kode jenjang pendidikan', enum: ['SD', 'SMP', 'SMA'], example: 'SMA' }],
  },
  'GET /v1/learning/badges': {
    summary: 'Katalog seluruh badge gamifikasi',
  },

  // Learning Authoring & Assets
  'GET /v1/learning/materials/{materialId}/authoring': {
    summary: 'Detail materi lengkap untuk authoring (termasuk kunci jawaban & rubrik)',
    roles: ['teacher', 'developer', 'admin'],
  },
  'POST /v1/learning/subjects': {
    summary: 'Buat mata pelajaran baru',
    roles: ['teacher', 'developer', 'admin'],
    requestBody: { example: { educationLevelCode: 'SMA', name: 'Algoritma & Pemrograman' } },
  },
  'PATCH /v1/learning/subjects/{subjectId}': {
    summary: 'Ubah mata pelajaran',
    roles: ['teacher', 'developer', 'admin'],
    requestBody: { example: { name: 'Algoritma Dasar' } },
  },
  'DELETE /v1/learning/subjects/{subjectId}': {
    summary: 'Hapus mata pelajaran',
    roles: ['teacher', 'developer', 'admin'],
  },
  'POST /v1/learning/topics': {
    summary: 'Buat topik kurikulum baru',
    roles: ['teacher', 'developer', 'admin'],
    requestBody: {
      example: {
        subjectId: '00000000-0000-4000-8000-000000000010',
        number: 1,
        title: 'Pengenalan Percabangan',
        description: 'Memahami if-else dan switch-case',
        status: 'draft',
      },
    },
  },
  'PATCH /v1/learning/topics/{topicId}': {
    summary: 'Ubah topik kurikulum',
    roles: ['teacher', 'developer', 'admin'],
  },
  'DELETE /v1/learning/topics/{topicId}': {
    summary: 'Hapus topik kurikulum (soft delete)',
    roles: ['teacher', 'developer', 'admin'],
  },
  'POST /v1/learning/materials': {
    summary: 'Buat materi pembelajaran baru',
    roles: ['teacher', 'developer', 'admin'],
  },
  'PATCH /v1/learning/materials/{materialId}': {
    summary: 'Ubah materi pembelajaran',
    roles: ['teacher', 'developer', 'admin'],
  },
  'DELETE /v1/learning/materials/{materialId}': {
    summary: 'Hapus materi pembelajaran (soft delete)',
    roles: ['teacher', 'developer', 'admin'],
  },
  'POST /v1/learning/tests': {
    summary: 'Buat soal Practice / Quiz baru',
    roles: ['teacher', 'developer', 'admin'],
  },
  'PATCH /v1/learning/tests/{testId}': {
    summary: 'Ubah soal Practice / Quiz',
    roles: ['teacher', 'developer', 'admin'],
  },
  'DELETE /v1/learning/tests/{testId}': {
    summary: 'Hapus soal (soft delete)',
    roles: ['teacher', 'developer', 'admin'],
  },
  'POST /v1/learning/assets': {
    summary: 'Upload aset media/dokumen (base64 JSON → Cloudflare R2 / storage lokal)',
    roles: ['teacher', 'developer', 'admin'],
  },
  'GET /v1/learning/assets/{assetId}': {
    summary: 'Detail metadata aset berdasarkan assetId',
  },

  // Game Module Studio
  'GET /v1/game/templates': {
    summary: 'Daftar katalog template Game Module',
  },
  'GET /v1/game/templates/{templateId}': {
    summary: 'Detail template Game Module beserta schema & starter files',
  },
  'GET /v1/game/modules': {
    summary: 'Daftar modul game di Studio',
    roles: ['teacher', 'developer', 'admin'],
    query: [
      { name: 'page', type: 'integer', description: 'Nomor halaman', example: 1 },
      { name: 'limit', type: 'integer', description: 'Jumlah item per halaman', example: 20 },
      { name: 'search', description: 'Pencarian judul modul' },
    ],
  },
  'POST /v1/game/modules': {
    summary: 'Buat modul game baru dari template atau custom',
    roles: ['teacher', 'developer', 'admin'],
  },
  'GET /v1/game/modules/{moduleId}': {
    summary: 'Detail modul game & daftar versinya',
    roles: ['teacher', 'developer', 'admin'],
  },
  'PATCH /v1/game/modules/{moduleId}': {
    summary: 'Perbarui metadata modul game',
    roles: ['teacher', 'developer', 'admin'],
  },
  'DELETE /v1/game/modules/{moduleId}': {
    summary: 'Hapus modul game',
    roles: ['teacher', 'developer', 'admin'],
  },
  'POST /v1/game/modules/{moduleId}/versions': {
    summary: 'Buat versi draft baru untuk modul game',
    roles: ['teacher', 'developer', 'admin'],
  },
  'GET /v1/game/versions/{versionId}': {
    summary: 'Detail versi modul game (config, manifest, files)',
    roles: ['teacher', 'developer', 'admin'],
  },
  'PATCH /v1/game/versions/{versionId}/config': {
    summary: 'Simpan konfigurasi visual/media versi modul game',
    roles: ['teacher', 'developer', 'admin'],
  },
  'PUT /v1/game/versions/{versionId}/files': {
    summary: 'Simpan file kode custom HTML/CSS/JS versi modul game',
    roles: ['developer', 'admin'],
  },
  'POST /v1/game/versions/{versionId}/reset-template-files': {
    summary: 'Reset file kode versi modul game kembali ke starter template',
    roles: ['teacher', 'developer', 'admin'],
  },
  'POST /v1/game/versions/{versionId}/publish': {
    summary: 'Publikasikan versi modul game agar bisa dimainkan siswa',
    roles: ['teacher', 'developer', 'admin'],
  },
  'GET /v1/game/player/{versionId}': {
    summary: 'Muat bundle & konfigurasi runtime Game Player untuk siswa',
  },

  // AI Service
  'GET /v1/ai/health': {
    summary: 'Health check ai-service',
  },
  'GET /v1/ai/ollama-status': {
    summary: 'Cek status koneksi & model aktif di server Ollama',
  },
  'POST /v1/ai/generate': {
    summary: 'Generate teks langsung menggunakan model LLM',
    requestBody: { example: { prompt: 'Jelaskan konsep perulangan for dalam Python secara singkat.' } },
  },
  'POST /v1/ai/submit': {
    summary: 'Evaluasi kode jawaban siswa menggunakan AI assessment & simpan ke DB',
    requestBody: {
      example: {
        soal: 'Buat fungsi menghitung faktorial n',
        expectedOutput: '120',
        studentCode: 'def fact(n): return 1 if n <= 1 else n * fact(n-1)\nprint(fact(5))',
        hintUsage: 0,
      },
    },
  },
  'POST /v1/ai/hints': {
    summary: 'Generate hint bertingkat (Gemini) dengan auto-enrichment konteks soal dari learning-service',
    requestBody: {
      example: {
        testId: '00000000-0000-4000-8000-000000000100',
        hintLevel: 1,
        studentResponse: 'for i in range(5): print(i)',
      },
    },
  },
  'POST /v1/ai/chat': {
    summary: 'Chatbot RAG pembelajaran dengan auto-enrichment konteks soal (opsional testId)',
    requestBody: {
      example: {
        message: 'Kenapa loop saya berhenti di angka 4 bukan 5?',
        testId: '00000000-0000-4000-8000-000000000100',
      },
    },
  },

  // Progress & Gamification
  'POST /v1/progress/submissions': {
    summary: 'Simpan hasil skor Game Module (normalisasi 0..100 + pencairan EXP anti-farming)',
    requestBody: {
      example: {
        testId: '00000000-0000-4000-8000-000000000100',
        rawScore: 85,
        rawMax: 100,
        durationSeconds: 60,
        hintsUsed: 0,
      },
    },
  },
  'GET /v1/progress/leaderboard': {
    summary: 'Leaderboard mingguan berdasarkan EXP (dilengkapi profil user)',
    query: [
      { name: 'page', type: 'integer', description: 'Nomor halaman (default 1)', example: 1 },
      { name: 'limit', type: 'integer', description: 'Jumlah item per halaman (default 20)', example: 20 },
    ],
  },
};

export function resolveTagForPath(path: string, method: HttpMethod): string {
  if (path === '/v1/health') return 'Health';
  if (path.startsWith('/v1/auth/')) return 'Auth & MFA';
  if (path.startsWith('/v1/users') || path.startsWith('/v1/students/')) return 'Users & Profile';
  if (path.startsWith('/v1/game/')) return 'Game Module Studio';
  if (path.startsWith('/v1/ai/')) return 'AI Service';
  if (path.startsWith('/v1/progress/')) return 'Progress & Gamification';
  if (path.startsWith('/v1/learning/')) {
    if (
      path.endsWith('/authoring') ||
      path.startsWith('/v1/learning/assets') ||
      (method !== 'get' && !path.includes('/quizzes/') && !path.endsWith('/submit'))
    ) {
      return 'Learning (Authoring & Assets)';
    }
    return 'Learning (Student)';
  }
  return 'General';
}

export function resolveSecurityForEndpoint(
  method: HttpMethod,
  path: string,
): Array<Record<string, string[]>> {
  const key = `${method.toUpperCase()} ${path}`;
  if (PUBLIC_ENDPOINTS.has(key)) {
    return [];
  }
  if (OPTIONAL_AUTH_ENDPOINTS.has(key)) {
    return [{}, { bearerAuth: [] }];
  }
  return [{ bearerAuth: [] }];
}

function buildDefaultSummary(method: HttpMethod, path: string): string {
  return `${method.toUpperCase()} ${path.replace(/^\/v1/, '')}`;
}

/**
 * Memperkaya dokumen OpenAPI hasil `SwaggerModule.createDocument(...)` dengan:
 * - Tag per domain (8 grup bersih)
 * - Skema keamanan Bearer JWT (publik / opsional / terproteksi) & anotasi RBAC
 * - Pembersihan parameter noise `@Headers() headers: GatewayHeaders`
 * - Query params & request body schema + contoh payload Kabiru
 */
export function enrichOpenApiDocument(document: OpenAPIObject): OpenAPIObject {
  document.tags = SWAGGER_TAGS.map((t) => ({ ...t }));

  document.components = document.components ?? {};
  document.components.schemas = {
    ...(document.components.schemas ?? {}),
    ApiSuccessEnvelope: {
      type: 'object',
      properties: {
        data: { description: 'Payload data respons endpoint.' },
        meta: {
          type: 'object',
          properties: {
            requestId: { type: 'string', format: 'uuid' },
            pagination: {
              type: 'object',
              nullable: true,
              properties: {
                page: { type: 'integer' },
                limit: { type: 'integer' },
                totalItems: { type: 'integer' },
                totalPages: { type: 'integer' },
              },
            },
          },
          required: ['requestId'],
        },
      },
      required: ['data', 'meta'],
    },
    ApiErrorEnvelope: {
      type: 'object',
      properties: {
        error: {
          type: 'object',
          properties: {
            code: { type: 'string', example: 'VALIDATION_ERROR' },
            message: { type: 'string', example: 'Data request tidak valid.' },
            details: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  field: { type: 'string' },
                  reason: { type: 'string' },
                },
              },
            },
          },
          required: ['code', 'message'],
        },
        meta: {
          type: 'object',
          properties: {
            requestId: { type: 'string', format: 'uuid' },
          },
          required: ['requestId'],
        },
      },
      required: ['error', 'meta'],
    },
  };

  for (const [path, pathItem] of Object.entries(document.paths ?? {})) {
    if (!pathItem) continue;

    for (const method of HTTP_METHODS) {
      const operation = pathItem[method];
      if (!operation) continue;

      const key = `${method.toUpperCase()} ${path}`;
      const spec = ENDPOINT_SPECS[key];

      operation.tags = [resolveTagForPath(path, method)];
      operation.summary = spec?.summary ?? operation.summary ?? buildDefaultSummary(method, path);

      const descParts: string[] = [];
      if (spec?.description) {
        descParts.push(spec.description);
      }
      if (spec?.roles && spec.roles.length > 0) {
        descParts.push(`**Role diizinkan:** ${spec.roles.map((r) => `\`${r}\``).join(', ')}`);
      }
      if (OPTIONAL_AUTH_ENDPOINTS.has(key)) {
        descParts.push('*Autentikasi opsional: sertakan Bearer token untuk data/progress personal.*');
      }
      if (descParts.length > 0) {
        operation.description = descParts.join('\n\n');
      }
      if (spec?.deprecated) {
        operation.deprecated = true;
      }

      // Set security sesuai jenis endpoint
      const security = resolveSecurityForEndpoint(method, path);
      operation.security = security;

      // Bersihkan parameter noise dari @Headers() headers & @Query() query object mentah
      const existingParams = Array.isArray(operation.parameters) ? operation.parameters : [];
      const cleanedParams = existingParams.filter((param) => {
        if (!param || typeof param !== 'object' || !('in' in param)) return false;
        if (param.in === 'header' && param.name === 'headers') return false;
        if (param.in === 'query' && param.name === 'query') return false;
        return true;
      });

      // Tambahkan query params terdefinisi (hindari duplikat)
      if (spec?.query) {
        const existingNames = new Set<string>();
        for (const p of cleanedParams) {
          if ('in' in p && 'name' in p) {
            existingNames.add(`${p.in}:${p.name}`);
          }
        }

        for (const q of spec.query) {
          if (existingNames.has(`query:${q.name}`)) continue;
          cleanedParams.push({
            name: q.name,
            in: 'query',
            required: Boolean(q.required),
            description: q.description,
            schema: {
              type: q.type ?? 'string',
              ...(q.enum ? { enum: q.enum } : {}),
              ...(q.example !== undefined ? { example: q.example } : {}),
            },
          });
        }
      }

      operation.parameters = cleanedParams;

      // Tambahkan requestBody untuk POST/PATCH/PUT jika terdefinisi atau belum punya schema
      if ((method === 'post' || method === 'patch' || method === 'put') && spec?.requestBody) {
        operation.requestBody = {
          required: spec.requestBody.required ?? true,
          content: {
            'application/json': {
              schema: (spec.requestBody.schema as never) ?? {
                type: 'object',
                additionalProperties: true,
                example: spec.requestBody.example,
              },
              example: spec.requestBody.example,
            },
          },
        };
      }

      // Lengkapi default error responses standar
      operation.responses = operation.responses ?? {};
      if (!operation.responses['400'] && method !== 'get') {
        operation.responses['400'] = {
          description: 'Validation Error / Bad Request',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ApiErrorEnvelope' },
            },
          },
        };
      }
      if (!PUBLIC_ENDPOINTS.has(key) && !OPTIONAL_AUTH_ENDPOINTS.has(key)) {
        if (!operation.responses['401']) {
          operation.responses['401'] = {
            description: 'Unauthenticated (Bearer token tidak ada / tidak valid)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ApiErrorEnvelope' },
              },
            },
          };
        }
        if (spec?.roles && spec.roles.length > 0 && !operation.responses['403']) {
          operation.responses['403'] = {
            description: 'Forbidden (Role tidak memiliki izin)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ApiErrorEnvelope' },
              },
            },
          };
        }
      }
    }
  }

  return document;
}
