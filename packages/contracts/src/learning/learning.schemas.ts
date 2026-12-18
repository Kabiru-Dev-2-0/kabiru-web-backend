import { z } from 'zod';
import { EDUCATION_LEVEL_CODES } from '../common/envelope';
import { isWithinJsonByteLimit } from '../common/validation';

export const MAX_JSONB_BYTES = 32 * 1024; // 32 KB
const FORBIDDEN_PUBLIC_PAYLOAD_KEYS = new Set([
  'answer',
  'answer_key',
  'answerKey',
  'correctOptionId',
  'isCorrect',
  'expectedOutput',
]);

export const UuidSchema = z.string().uuid('Format UUID tidak valid');
export const ContentStatusSchema = z.enum(['draft', 'published', 'archived']);
export const QuestionTypeSchema = z.enum([
  'multiple_choice',
  'fill_blank',
  'drag_drop',
  'sorting',
  'true_false',
  'multi_select',
  'checkbox',
  'pattern_painter',
  'maze_runner',
  'code_debugger',
  'case_study',
]);

// Query: GET /learning/subjects?level=SMA&search=...
export const ListSubjectsQuerySchema = z.object({
  level: z.enum(EDUCATION_LEVEL_CODES).default('SMA'),
  search: z.string().trim().max(100, 'Pencarian maksimal 100 karakter').optional(),
});

// Query: GET /learning/topics?level=SMA&subjectId=...&status=...&search=...&page=1&limit=20
export const ListTopicsQuerySchema = z.object({
  level: z.enum(EDUCATION_LEVEL_CODES).default('SMA'),
  subjectId: UuidSchema.optional(),
  status: ContentStatusSchema.optional(),
  search: z.string().trim().max(100, 'Pencarian maksimal 100 karakter').optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Query: GET /learning/materials?topicId=...&hasPractice=true&mode=practice&status=...&page=1&limit=50
export const ListMaterialsQuerySchema = z
  .object({
    topicId: UuidSchema.optional(),
    subjectId: UuidSchema.optional(),
    level: z.enum(EDUCATION_LEVEL_CODES).optional(),
    hasPractice: z
      .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
      .transform((v) => v === true || v === 'true' || v === '1')
      .optional(),
    mode: z.enum(['all', 'practice', 'quiz']).optional(),
    status: ContentStatusSchema.optional(),
    search: z.string().trim().max(100, 'Pencarian maksimal 100 karakter').optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine(
    (q) => Boolean(q.topicId || q.hasPractice || q.mode === 'practice' || q.mode === 'quiz'),
    {
      path: ['topicId'],
      message: 'topicId wajib diisi kecuali saat memfilter mode=practice / hasPractice=true',
    },
  );

// Params: GET /learning/materials/:materialId
export const GetMaterialDetailParamsSchema = z.object({
  materialId: UuidSchema,
});

export const CreateSubjectSchema = z.object({
  educationLevelCode: z.enum(EDUCATION_LEVEL_CODES),
  name: z.string().trim().min(2, 'Nama mata pelajaran minimal 2 karakter').max(150),
});

export const UpdateSubjectSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
});

export const CreateTopicSchema = z.object({
  subjectId: UuidSchema,
  number: z.number().int().min(1, 'Nomor urut minimal 1'),
  title: z.string().trim().min(3, 'Judul topik minimal 3 karakter').max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  coverAssetId: UuidSchema.nullable().optional(),
  status: ContentStatusSchema.default('draft'),
});

export const UpdateTopicSchema = CreateTopicSchema.omit({ subjectId: true }).partial();

export const CreateMaterialSchema = z.object({
  topicId: UuidSchema,
  number: z.number().int().min(1, 'Nomor urut minimal 1'),
  title: z.string().trim().min(3, 'Judul materi minimal 3 karakter').max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  learningOutcome: z.string().trim().max(2000).nullable().optional(),
  content: z.string().min(1, 'Konten materi tidak boleh kosong').max(100_000, 'Konten maksimal 100 KB'),
  summary: z.string().trim().max(1000).nullable().optional(),
  coverAssetId: UuidSchema.nullable().optional(),
  status: ContentStatusSchema.default('draft'),
});

export const UpdateMaterialSchema = CreateMaterialSchema.partial();

function containsForbiddenKey(obj: unknown): boolean {
  if (typeof obj !== 'object' || obj === null) return false;
  if (Array.isArray(obj)) return obj.some(containsForbiddenKey);
  for (const [key, val] of Object.entries(obj)) {
    if (FORBIDDEN_PUBLIC_PAYLOAD_KEYS.has(key) || containsForbiddenKey(val)) {
      return true;
    }
  }
  return false;
}

export const TestPublicPayloadSchema = z
  .record(z.string(), z.unknown())
  .refine((val) => isWithinJsonByteLimit(val, MAX_JSONB_BYTES), {
    message: 'Ukuran JSONB payload melebihi batas 32 KB',
  })
  .refine((val) => !containsForbiddenKey(val), {
    message: 'Payload publik dilarang memuat kunci jawaban rahasia',
  });

export const TestAnswerKeySchema = z
  .record(z.string(), z.unknown())
  .refine((val) => isWithinJsonByteLimit(val, MAX_JSONB_BYTES), {
    message: 'Ukuran JSONB answer_key melebihi batas 32 KB',
  });

export type ListSubjectsQueryDto = z.infer<typeof ListSubjectsQuerySchema>;
export type ListTopicsQueryDto = z.infer<typeof ListTopicsQuerySchema>;
export type ListMaterialsQueryDto = z.infer<typeof ListMaterialsQuerySchema>;
export type GetMaterialDetailParamsDto = z.infer<typeof GetMaterialDetailParamsSchema>;
export type CreateSubjectDto = z.infer<typeof CreateSubjectSchema>;
export type UpdateSubjectDto = z.infer<typeof UpdateSubjectSchema>;
export type CreateTopicDto = z.infer<typeof CreateTopicSchema>;
export type UpdateTopicDto = z.infer<typeof UpdateTopicSchema>;
export type CreateMaterialDto = z.infer<typeof CreateMaterialSchema>;
export type UpdateMaterialDto = z.infer<typeof UpdateMaterialSchema>;

// Skema Param ID untuk Operasi CRUD
export const SubjectIdParamSchema = z.object({ subjectId: UuidSchema });
export const TopicIdParamSchema = z.object({ topicId: UuidSchema });
export const MaterialIdParamSchema = z.object({ materialId: UuidSchema });

// Skema Payload Update (ID + field parsial)
export const UpdateSubjectPayloadSchema = SubjectIdParamSchema.merge(UpdateSubjectSchema);
export const UpdateTopicPayloadSchema = TopicIdParamSchema.merge(UpdateTopicSchema);
export const UpdateMaterialPayloadSchema = MaterialIdParamSchema.merge(UpdateMaterialSchema);

// Ekspor Type Inference
export type SubjectIdParamDto = z.infer<typeof SubjectIdParamSchema>;
export type TopicIdParamDto = z.infer<typeof TopicIdParamSchema>;
export type MaterialIdParamDto = z.infer<typeof MaterialIdParamSchema>;
export type UpdateSubjectPayloadDto = z.infer<typeof UpdateSubjectPayloadSchema>;
export type UpdateTopicPayloadDto = z.infer<typeof UpdateTopicPayloadSchema>;
export type UpdateMaterialPayloadDto = z.infer<typeof UpdateMaterialPayloadSchema>;

// Skema Upload & Detail Asset Umum LMS (Cover Topik, Cover Materi, Icon Badge, Dokumen)
export const AssetKindSchema = z.enum(['image', 'audio', 'script', 'bundle', 'document']);

export const UploadAssetSchema = z.object({
  kind: AssetKindSchema.default('image'),
  fileName: z
    .string()
    .trim()
    .min(1, 'Nama file wajib diisi')
    .max(150, 'Nama file maksimal 150 karakter')
    .regex(
      /^[a-zA-Z0-9._-]+$/,
      'Nama file hanya boleh memuat huruf, angka, titik (.), garis bawah (_), dan minus (-)',
    ),
  mimeType: z.string().trim().min(1).max(100),
  content: z.string().min(1, 'Konten file tidak boleh kosong'),
  encoding: z.enum(['utf8', 'base64']).default('base64'),
  folder: z.enum(['topics', 'materials', 'badges', 'game-assets', 'general']).default('general'),
});

export const AssetIdParamSchema = z.object({
  assetId: UuidSchema,
});

export type UploadAssetDto = z.infer<typeof UploadAssetSchema>;
export type AssetIdParamDto = z.infer<typeof AssetIdParamSchema>;

// ==========================================
// 6. PRACTICE STUDI KASUS, 7. QUIZ, & GAMIFICATION SCHEMAS
// ==========================================
export const DifficultyTypeSchema = z.enum(['easy', 'medium', 'hard']);
export const BloomLevelSchema = z.enum([
  'remember',
  'understand',
  'apply',
  'analyze',
  'evaluate',
  'create',
]);
export const HintTypeSchema = z.enum(['pseudocode', 'cloze_code', 'full_code']);

export const TestIdParamSchema = z.object({
  testId: UuidSchema,
});

export const GetTestHintParamsSchema = z.object({
  testId: UuidSchema,
  level: z.coerce.number().int().min(1).max(3),
});

export const HintItemInputSchema = z.object({
  level: z.number().int().min(1).max(3),
  type: HintTypeSchema,
  content: z.string().trim().min(1).max(10_000),
});

export const TestCaseItemInputSchema = z.object({
  input: z.string().max(5000),
  expectedOutput: z.string().max(5000),
  weight: z.number().int().min(1).max(100).default(1),
  isHidden: z.boolean().default(false),
});

export const CreateTestSchema = z.object({
  materialId: UuidSchema,
  gameModuleVersionId: UuidSchema.nullable().optional(),
  number: z.number().int().min(1),
  title: z.string().trim().min(3).max(200),
  questionType: QuestionTypeSchema,
  prompt: z.string().trim().min(1).max(50_000),
  points: z.number().int().min(1).max(1000).default(10),
  difficulty: DifficultyTypeSchema.default('medium'),
  bloomLevel: BloomLevelSchema.default('apply'),
  maxAttempts: z.number().int().min(1).max(100).nullable().optional(),
  payload: TestPublicPayloadSchema.nullable().optional(),
  answerKey: TestAnswerKeySchema.nullable().optional(),
  status: ContentStatusSchema.default('draft'),
  hints: z.array(HintItemInputSchema).max(3).optional(),
  testCases: z.array(TestCaseItemInputSchema).max(20).optional(),
});

export const UpdateTestSchema = CreateTestSchema.omit({ materialId: true }).partial();
export const UpdateTestPayloadSchema = TestIdParamSchema.merge(UpdateTestSchema);

export const ListChallengesQuerySchema = z.object({
  level: z.enum(EDUCATION_LEVEL_CODES).default('SMA'),
  onlyActive: z
    .preprocess((value) => {
      if (typeof value !== 'string') return value;
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1') return true;
      if (normalized === 'false' || normalized === '0') return false;
      return value;
    }, z.boolean())
    .default(true),
});

export const SubmitQuizBodySchema = z
  .object({
    answer: z.unknown().optional(),
    answers: z
      .record(z.string(), z.unknown())
      .refine((val) => isWithinJsonByteLimit(val, MAX_JSONB_BYTES), {
        message: 'Payload answers melebihi batas ukuran 32 KB',
      })
      .optional(),
    score: z.number().finite().min(0).max(1000).optional(),
    rawScore: z.number().finite().min(0).optional(),
    rawMax: z.number().finite().positive('rawMax harus lebih besar dari 0').optional(),
    unit: z.string().trim().max(30).optional(),
    hintsUsed: z.number().int().min(0).max(10).default(0),
    durationSeconds: z.number().int().min(0).max(86_400).default(0),
  })
  .refine(
    (d) =>
      d.answer !== undefined ||
      d.answers !== undefined ||
      d.score !== undefined ||
      d.rawScore !== undefined,
    {
      message: 'Wajib menyertakan jawaban (answer/answers) atau skor permainan (score/rawScore)',
    },
  );

export type TestIdParamDto = z.infer<typeof TestIdParamSchema>;
export type GetTestHintParamsDto = z.infer<typeof GetTestHintParamsSchema>;
export type CreateTestDto = z.infer<typeof CreateTestSchema>;
export type UpdateTestPayloadDto = z.infer<typeof UpdateTestPayloadSchema>;
export type ListChallengesQueryDto = z.infer<typeof ListChallengesQuerySchema>;

