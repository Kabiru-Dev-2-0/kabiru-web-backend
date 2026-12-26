import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import {
  BloomLevel,
  ChallengeType,
  ContentStatus,
  DifficultyType,
  HintType,
  TierType,
  VersionStatus,
  VisibilityType,
  type Prisma,
} from '@prisma/client';
import {
  EDUCATION_LEVEL_CODES,
  createServiceError,
  type ActorContext,
  type BadgeIdParamDto,
  type ChallengeIdParamDto,
  type CreateBadgeDto,
  type CreateChallengeDto,
  type CurriculumProgressMapRequestDto,
  type CurriculumProgressMapResponseDto,
  type BadgeCatalogItemDto,
  type BloomLevelDto,
  type ChallengeCatalogItemDto,
  type CreateMaterialDto,
  type CreateSubjectDto,
  type CreateTestDto,
  type CreateTopicDto,
  type DifficultyTypeDto,
  type EducationLevelItemDto,
  type GetMaterialDetailParamsDto,
  type GetTestHintParamsDto,
  type HintTypeDto,
  type ListChallengesQueryDto,
  type ListMaterialsQueryDto,
  type ListSubjectsQueryDto,
  type ListTopicsQueryDto,
  type MaterialAuthoringDetailDto,
  type MaterialDetailDto,
  type MaterialIdParamDto,
  type MaterialListItemDto,
  type MutationResultDto,
  type PaginationMeta,
  type PracticeCaseStudyItemDto,
  type QuestionTypeDto,
  type QuizGameModuleSummaryDto,
  type QuizItemDto,
  type SubjectIdParamDto,
  type SubjectItemDto,
  type TestForEvaluationInternalDto,
  type TestHintContextInternalDto,
  type TestHintDetailDto,
  type TestIdParamDto,
  type TopicIdParamDto,
  type TopicItemDto,
  type UpdateBadgePayloadDto,
  type UpdateChallengePayloadDto,
  type UpdateMaterialPayloadDto,
  type UpdateSubjectPayloadDto,
  type UpdateTestPayloadDto,
  type UpdateTopicPayloadDto,
} from '@kabiru/contracts';
import {
  assertAuthorRole,
  canAccessUnpublishedContent,
} from '../common/rpc-validation.util';
import { PrismaService } from '../prisma/prisma.service';
import {
  toAssetSummaryDto,
  toContentStatusDto,
  toContentStatusPrisma,
  toEducationLevelItemDto,
  toMaterialDetailDto,
  toMaterialListItemDto,
  toSubjectItemDto,
  toTopicItemDto,
} from './curriculum.mapper';

export interface PaginatedResult<TItem> {
  items: TItem[];
  pagination: PaginationMeta;
}

const PRACTICE_TEST_FILTER: Prisma.TestWhereInput = {
  OR: [
    { questionType: { in: ['case_study', 'code_debugger', 'fill_blank'] } },
    { testCases: { some: {} } },
    { hints: { some: {} } },
  ],
};

@Injectable()
export class CurriculumService {
  constructor(private readonly prisma: PrismaService) {}

  async listEducationLevels(): Promise<EducationLevelItemDto[]> {
    const rows = await this.prisma.educationLevel.findMany();
    const orderMap = new Map<string, number>(
      EDUCATION_LEVEL_CODES.map((code, idx) => [code, idx]),
    );

    return rows
      .sort((a, b) => (orderMap.get(a.code) ?? 99) - (orderMap.get(b.code) ?? 99))
      .map(toEducationLevelItemDto);
  }

  async listSubjects(query: ListSubjectsQueryDto): Promise<SubjectItemDto[]> {
    const where: Prisma.SubjectWhereInput = {
      educationLevel: { code: query.level },
      ...(query.search
        ? { name: { contains: query.search, mode: 'insensitive' } }
        : {}),
    };

    const rows = await this.prisma.subject.findMany({
      where,
      orderBy: { name: 'asc' },
      include: {
        educationLevel: { select: { code: true } },
        _count: {
          select: {
            topics: {
              where: {
                status: ContentStatus.PUBLISHED,
                visibility: VisibilityType.PUBLIC,
                deletedAt: null,
              },
            },
          },
        },
      },
    });

    return rows.map(toSubjectItemDto);
  }

  async listTopics(
    query: ListTopicsQueryDto,
    actor: ActorContext | null,
  ): Promise<PaginatedResult<TopicItemDto>> {
    const isAuthor = canAccessUnpublishedContent(actor);

    const statusFilter: ContentStatus | undefined = isAuthor
      ? query.status
        ? toContentStatusPrisma(query.status)
        : undefined
      : ContentStatus.PUBLISHED;

    const where: Prisma.TopicWhereInput = {
      deletedAt: null,
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(!isAuthor ? { visibility: VisibilityType.PUBLIC } : {}),
      ...(query.subjectId ? { subjectId: query.subjectId } : {}),
      subject: {
        educationLevel: { code: query.level },
      },
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { description: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;

    const [rows, totalItems] = await Promise.all([
      this.prisma.topic.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: [{ number: 'asc' }, { createdAt: 'asc' }],
        include: {
          subject: { select: { name: true } },
          coverAsset: true,
          _count: {
            select: {
              materials: {
                where: {
                  status: ContentStatus.PUBLISHED,
                  deletedAt: null,
                },
              },
            },
          },
        },
      }),
      this.prisma.topic.count({ where }),
    ]);

    return {
      items: rows.map(toTopicItemDto),
      pagination: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit),
      },
    };
  }

  async listMaterials(
    query: ListMaterialsQueryDto,
    actor: ActorContext | null,
  ): Promise<PaginatedResult<MaterialListItemDto>> {
    const isAuthor = canAccessUnpublishedContent(actor);

    if (query.topicId) {
      const parentTopic = await this.prisma.topic.findFirst({
        where: {
          id: query.topicId,
          deletedAt: null,
          ...(!isAuthor
            ? {
                status: ContentStatus.PUBLISHED,
                visibility: VisibilityType.PUBLIC,
              }
            : {}),
        },
        select: { id: true },
      });

      if (!parentTopic) {
        throw new RpcException(
          createServiceError({
            code: 'NOT_FOUND',
            httpStatus: 404,
            message: 'Topik tidak ditemukan atau belum dipublikasikan',
          }),
        );
      }
    }

    const statusFilter: ContentStatus | undefined = isAuthor
      ? query.status
        ? toContentStatusPrisma(query.status)
        : undefined
      : ContentStatus.PUBLISHED;

    const filterPracticeOnly = Boolean(query.hasPractice || query.mode === 'practice');
    const filterQuizOnly = query.mode === 'quiz';

    // Domain Rule: Modul Practice hanya diperuntukkan untuk jenjang SMA
    if (filterPracticeOnly && query.level && query.level !== 'SMA') {
      return {
        items: [],
        pagination: {
          page: query.page,
          limit: query.limit,
          totalItems: 0,
          totalPages: 0,
        },
      };
    }

    const effectiveLevel = filterPracticeOnly ? 'SMA' : query.level;

    const where: Prisma.MaterialWhereInput = {
      ...(query.topicId ? { topicId: query.topicId } : {}),
      deletedAt: null,
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(!query.topicId
        ? {
            topic: {
              deletedAt: null,
              ...(!isAuthor
                ? {
                    status: ContentStatus.PUBLISHED,
                    visibility: VisibilityType.PUBLIC,
                  }
                : {}),
              ...(query.subjectId ? { subjectId: query.subjectId } : {}),
              ...(effectiveLevel
                ? { subject: { educationLevel: { code: effectiveLevel } } }
                : {}),
            },
          }
        : filterPracticeOnly
          ? {
              topic: {
                deletedAt: null,
                subject: { educationLevel: { code: 'SMA' } },
              },
            }
          : {}),
      ...(query.search
        ? {
            OR: [
              { title: { contains: query.search, mode: 'insensitive' } },
              { description: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(filterPracticeOnly
        ? {
            tests: {
              some: {
                deletedAt: null,
                ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
                ...PRACTICE_TEST_FILTER,
              },
            },
          }
        : filterQuizOnly
          ? {
              tests: {
                some: {
                  deletedAt: null,
                  ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
                },
              },
            }
          : {}),
    };

    const skip = (query.page - 1) * query.limit;

    const [rows, totalItems] = await Promise.all([
      this.prisma.material.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: [{ number: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          topicId: true,
          number: true,
          title: true,
          description: true,
          learningOutcome: true,
          summary: true,
          status: true,
          updatedAt: true,
          coverAsset: true,
          topic: {
            select: {
              title: true,
              subject: {
                select: {
                  id: true,
                  name: true,
                  educationLevel: { select: { code: true } },
                },
              },
            },
          },
          _count: {
            select: {
              tests: {
                where: {
                  status: ContentStatus.PUBLISHED,
                  deletedAt: null,
                  ...(filterPracticeOnly ? PRACTICE_TEST_FILTER : {}),
                },
              },
            },
          },
        },
      }),
      this.prisma.material.count({ where }),
    ]);

    return {
      items: rows.map(toMaterialListItemDto),
      pagination: {
        page: query.page,
        limit: query.limit,
        totalItems,
        totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit),
      },
    };
  }

  async getMaterialDetail(
    params: GetMaterialDetailParamsDto,
    actor: ActorContext | null,
  ): Promise<MaterialDetailDto> {
    const isAuthor = canAccessUnpublishedContent(actor);

    const material = await this.prisma.material.findFirst({
      where: {
        id: params.materialId,
        deletedAt: null,
        ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
        topic: {
          deletedAt: null,
          ...(!isAuthor
            ? {
                status: ContentStatus.PUBLISHED,
                visibility: VisibilityType.PUBLIC,
              }
            : {}),
        },
      },
      select: {
        id: true,
        topicId: true,
        number: true,
        title: true,
        description: true,
        learningOutcome: true,
        content: true,
        summary: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        coverAsset: true,
        topic: {
          select: {
            id: true,
            number: true,
            title: true,
            subject: {
              select: {
                id: true,
                name: true,
                educationLevel: {
                  select: { code: true },
                },
              },
            },
          },
        },
        tests: {
          where: {
            deletedAt: null,
            ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
          },
          orderBy: [{ number: 'asc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            number: true,
            title: true,
            questionType: true,
            prompt: true,
            points: true,
            difficulty: true,
            bloomLevel: true,
            maxAttempts: true,
            gameModuleVersionId: true,
            payload: true,
            testCases: {
              where: { isHidden: false },
              orderBy: { id: 'asc' },
              select: {
                id: true,
                input: true,
                expectedOutput: true,
              },
            },
          },
        },
      },
    });

    if (!material) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Materi tidak ditemukan atau belum dipublikasikan',
        }),
      );
    }

    const siblings = await this.prisma.material.findMany({
      where: {
        topicId: material.topicId,
        deletedAt: null,
        ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
      },
      orderBy: [{ number: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });

    const currentIndex = siblings.findIndex((item) => item.id === material.id);
    const navigation = {
      previousMaterialId: currentIndex > 0 ? (siblings[currentIndex - 1]?.id ?? null) : null,
      nextMaterialId:
        currentIndex >= 0 && currentIndex < siblings.length - 1
          ? (siblings[currentIndex + 1]?.id ?? null)
          : null,
    };

    return toMaterialDetailDto(material, navigation);
  }

  // ==========================================
  // AUTHORING: SUBJECT CRUD
  // ==========================================
  async createSubject(
    dto: CreateSubjectDto,
    actor: ActorContext | null,
  ): Promise<SubjectItemDto> {
    assertAuthorRole(actor);

    const level = await this.prisma.educationLevel.findUnique({
      where: { code: dto.educationLevelCode },
    });

    if (!level) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: `Jenjang pendidikan ${dto.educationLevelCode} tidak ditemukan`,
        }),
      );
    }

    const row = await this.prisma.subject.create({
      data: {
        educationLevelId: level.id,
        name: dto.name,
      },
      include: {
        educationLevel: { select: { code: true } },
        _count: { select: { topics: true } },
      },
    });

    return toSubjectItemDto(row);
  }

  async updateSubject(
    dto: UpdateSubjectPayloadDto,
    actor: ActorContext | null,
  ): Promise<SubjectItemDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.subject.findUnique({
      where: { id: dto.subjectId },
    });

    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Mata pelajaran tidak ditemukan',
        }),
      );
    }

    const row = await this.prisma.subject.update({
      where: { id: dto.subjectId },
      data: {
        ...(dto.name ? { name: dto.name } : {}),
      },
      include: {
        educationLevel: { select: { code: true } },
        _count: { select: { topics: true } },
      },
    });

    return toSubjectItemDto(row);
  }

  async deleteSubject(
    dto: SubjectIdParamDto,
    actor: ActorContext | null,
  ): Promise<MutationResultDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.subject.findUnique({
      where: { id: dto.subjectId },
      include: {
        _count: {
          select: {
            topics: { where: { deletedAt: null } },
          },
        },
      },
    });

    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Mata pelajaran tidak ditemukan',
        }),
      );
    }

    if (existing._count.topics > 0) {
      throw new RpcException(
        createServiceError({
          code: 'CONFLICT',
          httpStatus: 409,
          message: 'Mata pelajaran masih memiliki topik aktif. Hapus atau pindahkan topik terlebih dahulu.',
        }),
      );
    }

    await this.prisma.subject.delete({ where: { id: dto.subjectId } });
    return { success: true, id: dto.subjectId, message: 'Mata pelajaran berhasil dihapus' };
  }

  // ==========================================
  // AUTHORING: TOPIC CRUD
  // ==========================================
  async createTopic(
    dto: CreateTopicDto,
    actor: ActorContext | null,
  ): Promise<TopicItemDto> {
    const authActor = assertAuthorRole(actor);

    const subject = await this.prisma.subject.findUnique({
      where: { id: dto.subjectId },
    });

    if (!subject) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Mata pelajaran untuk topik ini tidak ditemukan',
        }),
      );
    }

    const row = await this.prisma.topic.create({
      data: {
        subjectId: dto.subjectId,
        number: dto.number,
        title: dto.title,
        description: dto.description ?? null,
        coverAssetId: dto.coverAssetId ?? null,
        status: toContentStatusPrisma(dto.status),
        createdBy: authActor.userId,
      },
      include: {
        subject: { select: { name: true } },
        coverAsset: true,
        _count: { select: { materials: true } },
      },
    });

    return toTopicItemDto(row);
  }

  async updateTopic(
    dto: UpdateTopicPayloadDto,
    actor: ActorContext | null,
  ): Promise<TopicItemDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.topic.findFirst({
      where: { id: dto.topicId, deletedAt: null },
    });

    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Topik tidak ditemukan atau sudah dihapus',
        }),
      );
    }

    const row = await this.prisma.topic.update({
      where: { id: dto.topicId },
      data: {
        ...(dto.number !== undefined ? { number: dto.number } : {}),
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.coverAssetId !== undefined ? { coverAssetId: dto.coverAssetId } : {}),
        ...(dto.status !== undefined ? { status: toContentStatusPrisma(dto.status) } : {}),
      },
      include: {
        subject: { select: { name: true } },
        coverAsset: true,
        _count: { select: { materials: true } },
      },
    });

    return toTopicItemDto(row);
  }

  async deleteTopic(
    dto: TopicIdParamDto,
    actor: ActorContext | null,
  ): Promise<MutationResultDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.topic.findFirst({
      where: { id: dto.topicId, deletedAt: null },
    });

    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Topik tidak ditemukan atau sudah dihapus',
        }),
      );
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.topic.update({
        where: { id: dto.topicId },
        data: { deletedAt: now },
      }),
      this.prisma.material.updateMany({
        where: { topicId: dto.topicId, deletedAt: null },
        data: { deletedAt: now },
      }),
    ]);

    return { success: true, id: dto.topicId, message: 'Topik dan materi terkait berhasil dihapus (soft-delete)' };
  }

  // ==========================================
  // AUTHORING: MATERIAL CRUD & AUTHORING DETAIL
  // ==========================================
  async createMaterial(
    dto: CreateMaterialDto,
    actor: ActorContext | null,
  ): Promise<MaterialListItemDto> {
    const authActor = assertAuthorRole(actor);

    const topic = await this.prisma.topic.findFirst({
      where: { id: dto.topicId, deletedAt: null },
    });

    if (!topic) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Topik untuk materi ini tidak ditemukan atau sudah dihapus',
        }),
      );
    }

    const row = await this.prisma.material.create({
      data: {
        topicId: dto.topicId,
        number: dto.number,
        title: dto.title,
        description: dto.description ?? null,
        learningOutcome: dto.learningOutcome ?? null,
        content: dto.content,
        summary: dto.summary ?? null,
        coverAssetId: dto.coverAssetId ?? null,
        status: toContentStatusPrisma(dto.status),
        createdBy: authActor.userId,
      },
      include: {
        coverAsset: true,
        _count: { select: { tests: true } },
      },
    });

    return toMaterialListItemDto(row);
  }

  async updateMaterial(
    dto: UpdateMaterialPayloadDto,
    actor: ActorContext | null,
  ): Promise<MaterialListItemDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.material.findFirst({
      where: { id: dto.materialId, deletedAt: null },
    });

    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Materi tidak ditemukan atau sudah dihapus',
        }),
      );
    }

    const row = await this.prisma.material.update({
      where: { id: dto.materialId },
      data: {
        ...(dto.number !== undefined ? { number: dto.number } : {}),
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.learningOutcome !== undefined ? { learningOutcome: dto.learningOutcome } : {}),
        ...(dto.content !== undefined ? { content: dto.content } : {}),
        ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
        ...(dto.coverAssetId !== undefined ? { coverAssetId: dto.coverAssetId } : {}),
        ...(dto.status !== undefined ? { status: toContentStatusPrisma(dto.status) } : {}),
      },
      include: {
        coverAsset: true,
        _count: { select: { tests: true } },
      },
    });

    return toMaterialListItemDto(row);
  }

  async deleteMaterial(
    dto: MaterialIdParamDto,
    actor: ActorContext | null,
  ): Promise<MutationResultDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.material.findFirst({
      where: { id: dto.materialId, deletedAt: null },
    });

    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Materi tidak ditemukan atau sudah dihapus',
        }),
      );
    }

    await this.prisma.material.update({
      where: { id: dto.materialId },
      data: { deletedAt: new Date() },
    });

    return { success: true, id: dto.materialId, message: 'Materi berhasil dihapus (soft-delete)' };
  }

  async getMaterialAuthoringDetail(
    dto: MaterialIdParamDto,
    actor: ActorContext | null,
  ): Promise<MaterialAuthoringDetailDto> {
    assertAuthorRole(actor);

    const material = await this.prisma.material.findFirst({
      where: { id: dto.materialId, deletedAt: null },
      include: {
        coverAsset: true,
        tests: {
          where: { deletedAt: null },
          orderBy: [{ number: 'asc' }, { createdAt: 'asc' }],
          include: {
            testCases: {
              orderBy: { id: 'asc' },
            },
          },
        },
      },
    });

    if (!material) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Materi tidak ditemukan atau sudah dihapus',
        }),
      );
    }

    return {
      id: material.id,
      topicId: material.topicId,
      number: material.number,
      title: material.title,
      description: material.description,
      learningOutcome: material.learningOutcome,
      content: material.content,
      summary: material.summary,
      status: toContentStatusDto(material.status),
      createdBy: material.createdBy,
      coverAsset: toAssetSummaryDto(material.coverAsset),
      createdAt: material.createdAt.toISOString(),
      updatedAt: material.updatedAt.toISOString(),
      tests: material.tests.map((t) => ({
        id: t.id,
        number: t.number,
        title: t.title,
        questionType: t.questionType as any,
        prompt: t.prompt,
        points: t.points,
        difficulty: t.difficulty.toLowerCase() as any,
        bloomLevel: t.bloomLevel.toLowerCase() as any,
        maxAttempts: t.maxAttempts,
        gameModuleVersionId: t.gameModuleVersionId,
        payload: t.payload as Record<string, unknown> | null,
        answerKey: t.answerKey as Record<string, unknown> | null,
        status: toContentStatusDto(t.status),
        testCases: t.testCases.map((tc) => ({
          id: tc.id,
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          weight: tc.weight,
          isHidden: tc.isHidden,
        })),
      })),
    };
  }

  // ==========================================
  // 6. SMA - PRACTICE STUDI KASUS & HINT BERTINGKAT
  // ==========================================

  async listPracticesByMaterial(
    params: MaterialIdParamDto,
    actor: ActorContext | null,
  ): Promise<PracticeCaseStudyItemDto[]> {
    const isAuthor = canAccessUnpublishedContent(actor);

    // Domain Rule: Modul Practice hanya diperuntukkan untuk jenjang SMA
    const material = await this.prisma.material.findFirst({
      where: { id: params.materialId, deletedAt: null },
      select: {
        topic: {
          select: {
            subject: {
              select: {
                educationLevel: { select: { code: true } },
              },
            },
          },
        },
      },
    });
    if (!material || material.topic.subject.educationLevel.code !== 'SMA') {
      return [];
    }

    const rows = await this.prisma.test.findMany({
      where: {
        materialId: params.materialId,
        deletedAt: null,
        ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
        OR: [
          { questionType: { in: ['case_study', 'code_debugger', 'fill_blank'] } },
          { testCases: { some: {} } },
          { hints: { some: {} } },
        ],
      },
      orderBy: [{ number: 'asc' }, { createdAt: 'asc' }],
      include: {
        testCases: {
          where: { isHidden: false },
          orderBy: { id: 'asc' },
        },
        hints: {
          orderBy: { level: 'asc' },
          select: { id: true, level: true, type: true },
        },
        gameModuleVersion: {
          include: {
            gameModule: true,
          },
        },
      },
    });

    return rows.map((row) => {
      const gmv = row.gameModuleVersion;
      const manifestObj =
        gmv?.manifest && typeof gmv.manifest === 'object'
          ? (gmv.manifest as Record<string, unknown>)
          : {};
      const maxScore = typeof manifestObj.max_score === 'number' ? manifestObj.max_score : row.points;

      return {
        id: row.id,
        materialId: row.materialId,
        number: row.number,
        title: row.title,
        questionType: row.questionType as QuestionTypeDto,
        prompt: row.prompt,
        points: row.points,
        difficulty: row.difficulty.toLowerCase() as DifficultyTypeDto,
        bloomLevel: row.bloomLevel.toLowerCase() as BloomLevelDto,
        maxAttempts: row.maxAttempts,
        gameModuleVersionId: row.gameModuleVersionId,
        gameModule: gmv
          ? {
              versionId: gmv.id,
              gameModuleId: gmv.gameModuleId,
              moduleSlug: gmv.gameModule.slug,
              moduleName: gmv.gameModule.name,
              source: gmv.gameModule.source.toLowerCase() as 'template' | 'custom',
              templateId: gmv.gameModule.templateId,
              version: gmv.version,
              maxScore,
              config:
                gmv.config && typeof gmv.config === 'object'
                  ? (gmv.config as Record<string, unknown>)
                  : {},
            }
          : null,
        payload: (row.payload as Record<string, unknown> | null) ?? null,
        sampleTestCases: row.testCases.map((tc) => ({
          id: tc.id,
          input: tc.input,
          expectedOutput: tc.expectedOutput,
        })),
        availableHints: row.hints.map((h) => ({
          id: h.id,
          level: h.level,
          type: h.type.toLowerCase() as HintTypeDto,
        })),
      };
    });
  }

  async getTestHintByLevel(
    params: GetTestHintParamsDto,
    actor: ActorContext | null,
  ): Promise<TestHintDetailDto> {
    const isAuthor = canAccessUnpublishedContent(actor);

    const hint = await this.prisma.hint.findFirst({
      where: {
        testId: params.testId,
        level: params.level,
        test: {
          deletedAt: null,
          ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
        },
      },
    });

    if (!hint) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: `Hint level ${params.level} untuk soal ini tidak ditemukan`,
        }),
      );
    }

    return {
      id: hint.id,
      testId: hint.testId,
      level: hint.level,
      type: hint.type.toLowerCase() as HintTypeDto,
      content: hint.content,
    };
  }

  // ==========================================
  // 7. SMA - QUIZ (BERELASI DENGAN GAME MODULE)
  // ==========================================

  async listQuizzesByMaterial(
    params: MaterialIdParamDto,
    actor: ActorContext | null,
  ): Promise<QuizItemDto[]> {
    const isAuthor = canAccessUnpublishedContent(actor);

    const rows = await this.prisma.test.findMany({
      where: {
        materialId: params.materialId,
        deletedAt: null,
        ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
      },
      orderBy: [{ number: 'asc' }, { createdAt: 'asc' }],
      include: {
        gameModuleVersion: {
          include: {
            gameModule: true,
          },
        },
      },
    });

    return rows.map((row) => {
      const gmv = row.gameModuleVersion;
      const manifestObj =
        gmv?.manifest && typeof gmv.manifest === 'object'
          ? (gmv.manifest as Record<string, unknown>)
          : {};
      const maxScore = typeof manifestObj.max_score === 'number' ? manifestObj.max_score : row.points;

      return {
        id: row.id,
        materialId: row.materialId,
        number: row.number,
        title: row.title,
        questionType: row.questionType as QuestionTypeDto,
        prompt: row.prompt,
        points: row.points,
        difficulty: row.difficulty.toLowerCase() as DifficultyTypeDto,
        bloomLevel: row.bloomLevel.toLowerCase() as BloomLevelDto,
        maxAttempts: row.maxAttempts,
        gameModuleVersionId: row.gameModuleVersionId,
        gameModule: gmv
          ? {
              versionId: gmv.id,
              gameModuleId: gmv.gameModuleId,
              moduleSlug: gmv.gameModule.slug,
              moduleName: gmv.gameModule.name,
              source: gmv.gameModule.source.toLowerCase() as 'template' | 'custom',
              templateId: gmv.gameModule.templateId,
              version: gmv.version,
              maxScore,
              config:
                gmv.config && typeof gmv.config === 'object'
                  ? (gmv.config as Record<string, unknown>)
                  : {},
            }
          : null,
        payload: (row.payload as Record<string, unknown> | null) ?? null,
      };
    });
  }

  async getTestDetail(
    params: TestIdParamDto,
    actor: ActorContext | null,
  ): Promise<
    PracticeCaseStudyItemDto & {
      gameModuleVersionId: string | null;
      gameModule: QuizGameModuleSummaryDto | null;
    }
  > {
    const isAuthor = canAccessUnpublishedContent(actor);

    const row = await this.prisma.test.findFirst({
      where: {
        id: params.testId,
        deletedAt: null,
        ...(!isAuthor ? { status: ContentStatus.PUBLISHED } : {}),
      },
      include: {
        testCases: {
          where: { isHidden: false },
          orderBy: { id: 'asc' },
        },
        hints: {
          orderBy: { level: 'asc' },
          select: { id: true, level: true, type: true },
        },
        gameModuleVersion: {
          include: { gameModule: true },
        },
      },
    });

    if (!row) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Soal atau Quiz tidak ditemukan',
        }),
      );
    }

    const gmv = row.gameModuleVersion;
    const manifestObj =
      gmv?.manifest && typeof gmv.manifest === 'object'
        ? (gmv.manifest as Record<string, unknown>)
        : {};
    const maxScore = typeof manifestObj.max_score === 'number' ? manifestObj.max_score : row.points;

    return {
      id: row.id,
      materialId: row.materialId,
      number: row.number,
      title: row.title,
      questionType: row.questionType as QuestionTypeDto,
      prompt: row.prompt,
      points: row.points,
      difficulty: row.difficulty.toLowerCase() as DifficultyTypeDto,
      bloomLevel: row.bloomLevel.toLowerCase() as BloomLevelDto,
      maxAttempts: row.maxAttempts,
      gameModuleVersionId: row.gameModuleVersionId,
      gameModule: gmv
        ? {
            versionId: gmv.id,
            gameModuleId: gmv.gameModuleId,
            moduleSlug: gmv.gameModule.slug,
            moduleName: gmv.gameModule.name,
            source: gmv.gameModule.source.toLowerCase() as 'template' | 'custom',
            templateId: gmv.gameModule.templateId,
            version: gmv.version,
            maxScore,
            config:
              gmv.config && typeof gmv.config === 'object'
                ? (gmv.config as Record<string, unknown>)
                : {},
          }
        : null,
      payload: (row.payload as Record<string, unknown> | null) ?? null,
      sampleTestCases: row.testCases.map((tc) => ({
        id: tc.id,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
      })),
      availableHints: row.hints.map((h) => ({
        id: h.id,
        level: h.level,
        type: h.type.toLowerCase() as HintTypeDto,
      })),
    };
  }

  // ==========================================
  // AUTHORING: TEST / PRACTICE / QUIZ CRUD (GURU & ADMIN)
  // ==========================================

  async createTest(dto: CreateTestDto, actor: ActorContext | null) {
    const authActor = assertAuthorRole(actor);

    const material = await this.prisma.material.findFirst({
      where: { id: dto.materialId, deletedAt: null },
      include: {
        topic: {
          select: {
            subject: {
              select: {
                educationLevel: { select: { code: true } },
              },
            },
          },
        },
      },
    });
    if (!material) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Materi untuk soal ini tidak ditemukan',
        }),
      );
    }

    // Domain Rule: Soal Practice (studi kasus / hint / test cases) hanya untuk jenjang SMA
    const isPracticePayload =
      dto.questionType === 'case_study' ||
      (dto.hints?.length ?? 0) > 0 ||
      (dto.testCases?.length ?? 0) > 0;
    if (isPracticePayload && material.topic.subject.educationLevel.code !== 'SMA') {
      throw new RpcException(
        createServiceError({
          code: 'VALIDATION_ERROR',
          httpStatus: 400,
          message: 'Modul Practice hanya diperuntukkan untuk jenjang SMA.',
        }),
      );
    }

    // FR-15: Jika menautkan ke GameModuleVersion, wajib versi yang sudah PUBLISHED
    if (dto.gameModuleVersionId) {
      const gmv = await this.prisma.gameModuleVersion.findUnique({
        where: { id: dto.gameModuleVersionId },
      });
      if (!gmv || gmv.status !== VersionStatus.PUBLISHED) {
        throw new RpcException(
          createServiceError({
            code: 'VALIDATION_ERROR',
            httpStatus: 400,
            message: 'Quiz hanya dapat ditautkan ke versi Game Module yang sudah berstatus PUBLISHED',
          }),
        );
      }
    }

    const created = await this.prisma.test.create({
      data: {
        materialId: dto.materialId,
        gameModuleVersionId: dto.gameModuleVersionId ?? null,
        createdBy: authActor.userId,
        number: dto.number,
        title: dto.title,
        questionType: dto.questionType,
        prompt: dto.prompt,
        points: dto.points,
        difficulty: dto.difficulty.toUpperCase() as DifficultyType,
        bloomLevel: dto.bloomLevel.toUpperCase() as BloomLevel,
        maxAttempts: dto.maxAttempts ?? null,
        payload: (dto.payload ?? undefined) as Prisma.InputJsonValue | undefined,
        answerKey: (dto.answerKey ?? undefined) as Prisma.InputJsonValue | undefined,
        status: toContentStatusPrisma(dto.status),
        ...(dto.hints?.length
          ? {
              hints: {
                create: dto.hints.map((h) => ({
                  level: h.level,
                  type: h.type.toUpperCase() as HintType,
                  content: h.content,
                })),
              },
            }
          : {}),
        ...(dto.testCases?.length
          ? {
              testCases: {
                create: dto.testCases.map((tc) => ({
                  input: tc.input,
                  expectedOutput: tc.expectedOutput,
                  weight: tc.weight,
                  isHidden: tc.isHidden,
                })),
              },
            }
          : {}),
      },
    });

    return this.getTestDetail({ testId: created.id }, actor);
  }

  async updateTest(dto: UpdateTestPayloadDto, actor: ActorContext | null) {
    assertAuthorRole(actor);

    const existing = await this.prisma.test.findFirst({
      where: { id: dto.testId, deletedAt: null },
    });
    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Soal atau Quiz tidak ditemukan',
        }),
      );
    }

    if (dto.gameModuleVersionId) {
      const gmv = await this.prisma.gameModuleVersion.findUnique({
        where: { id: dto.gameModuleVersionId },
      });
      if (!gmv || gmv.status !== VersionStatus.PUBLISHED) {
        throw new RpcException(
          createServiceError({
            code: 'VALIDATION_ERROR',
            httpStatus: 400,
            message: 'Quiz hanya dapat ditautkan ke versi Game Module yang sudah berstatus PUBLISHED',
          }),
        );
      }
    }

    await this.prisma.test.update({
      where: { id: dto.testId },
      data: {
        ...(dto.gameModuleVersionId !== undefined ? { gameModuleVersionId: dto.gameModuleVersionId } : {}),
        ...(dto.number !== undefined ? { number: dto.number } : {}),
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.questionType !== undefined ? { questionType: dto.questionType } : {}),
        ...(dto.prompt !== undefined ? { prompt: dto.prompt } : {}),
        ...(dto.points !== undefined ? { points: dto.points } : {}),
        ...(dto.difficulty !== undefined ? { difficulty: dto.difficulty.toUpperCase() as DifficultyType } : {}),
        ...(dto.bloomLevel !== undefined ? { bloomLevel: dto.bloomLevel.toUpperCase() as BloomLevel } : {}),
        ...(dto.maxAttempts !== undefined ? { maxAttempts: dto.maxAttempts } : {}),
        ...(dto.payload !== undefined ? { payload: (dto.payload ?? undefined) as Prisma.InputJsonValue | undefined } : {}),
        ...(dto.answerKey !== undefined ? { answerKey: (dto.answerKey ?? undefined) as Prisma.InputJsonValue | undefined } : {}),
        ...(dto.status !== undefined ? { status: toContentStatusPrisma(dto.status) } : {}),
      },
    });

    return this.getTestDetail({ testId: dto.testId }, actor);
  }

  async deleteTest(params: TestIdParamDto, actor: ActorContext | null): Promise<MutationResultDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.test.findFirst({
      where: { id: params.testId, deletedAt: null },
    });
    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Soal atau Quiz tidak ditemukan',
        }),
      );
    }

    await this.prisma.test.update({
      where: { id: params.testId },
      data: { deletedAt: new Date() },
    });

    return { success: true, id: params.testId, message: 'Soal/Quiz berhasil dihapus (soft-delete)' };
  }

  // ==========================================
  // INTERNAL TCP HANDLERS (UNTUK AI-SERVICE & PROGRESS-SERVICE)
  // ==========================================

  async getTestHintContextInternal(
    params: TestIdParamDto,
  ): Promise<TestHintContextInternalDto & { payload: Record<string, unknown> | null }> {
    const row = await this.prisma.test.findFirst({
      where: { id: params.testId, deletedAt: null },
      include: {
        hints: { orderBy: { level: 'asc' } },
        gameModuleVersion: true,
      },
    });

    if (!row) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Soal tidak ditemukan untuk konteks AI Hint',
        }),
      );
    }

    const rawPayload =
      (row.payload as Record<string, unknown> | null) ??
      (row.gameModuleVersion?.config as Record<string, unknown> | null) ??
      null;

    return {
      id: row.id,
      materialId: row.materialId,
      questionType: row.questionType,
      prompt: row.prompt,
      difficulty: row.difficulty.toLowerCase() as DifficultyTypeDto,
      bloomLevel: row.bloomLevel.toLowerCase() as BloomLevelDto,
      payload: rawPayload,
      staticHints: row.hints.map((h) => ({
        level: h.level,
        type: h.type.toLowerCase() as 'pseudocode' | 'cloze_code' | 'full_code',
        content: h.content,
      })),
    };
  }

  async getTestForEvaluationInternal(params: TestIdParamDto): Promise<TestForEvaluationInternalDto> {
    const row = await this.prisma.test.findFirst({
      where: { id: params.testId, deletedAt: null },
      include: {
        rubric: true,
        testCases: { orderBy: { id: 'asc' } },
        material: {
          select: {
            topic: {
              select: {
                subject: {
                  select: {
                    educationLevel: { select: { code: true } },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!row) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Soal tidak ditemukan untuk evaluasi',
        }),
      );
    }

    return {
      id: row.id,
      materialId: row.materialId,
      gameModuleVersionId: row.gameModuleVersionId,
      educationLevelCode: row.material.topic.subject.educationLevel
        .code as TestForEvaluationInternalDto['educationLevelCode'],
      questionType: row.questionType,
      points: row.points,
      difficulty: row.difficulty.toLowerCase() as DifficultyTypeDto,
      maxAttempts: row.maxAttempts,
      status: toContentStatusDto(row.status),
      answerKey: (row.answerKey as Record<string, unknown> | null) ?? null,
      rubric: row.rubric
        ? {
            id: row.rubric.id,
            prompt: row.rubric.prompt,
            maxScore: row.rubric.maxScore,
          }
        : null,
      testCases: row.testCases.map((tc) => ({
        id: tc.id,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        weight: tc.weight,
        isHidden: tc.isHidden,
      })),
    };
  }

  /**
   * Internal Service-to-Service: mengembalikan seluruh ID soal Practice jenjang SMA
   * untuk kalkulasi Rank SMA di progress-service (tidak mencakup Quiz/Game maupun SD/SMP).
   */
  async getPracticeTestIdsInternal(): Promise<{ practiceTestIds: string[] }> {
    const rows = await this.prisma.test.findMany({
      where: {
        deletedAt: null,
        status: ContentStatus.PUBLISHED,
        ...PRACTICE_TEST_FILTER,
        material: {
          deletedAt: null,
          topic: {
            deletedAt: null,
            subject: {
              educationLevel: { code: 'SMA' },
            },
          },
        },
      },
      select: { id: true },
    });

    return { practiceTestIds: rows.map((r) => r.id) };
  }

  /**
   * Internal Service-to-Service: mengembalikan struktur ringan pemetaan ID
   * (Topic -> Material -> Test IDs) untuk kalkulasi progress siswa di API Gateway.
   */
  async getCurriculumProgressMapInternal(
    params: CurriculumProgressMapRequestDto,
  ): Promise<CurriculumProgressMapResponseDto> {
    const subjectIds = params.subjectIds?.filter(Boolean) ?? [];
    const topicIds = params.topicIds?.filter(Boolean) ?? [];
    const materialIds = params.materialIds?.filter(Boolean) ?? [];

    if (subjectIds.length === 0 && topicIds.length === 0 && materialIds.length === 0) {
      return { topics: [], allTestIds: [] };
    }

    const topicWhere: Prisma.TopicWhereInput = {
      deletedAt: null,
      status: ContentStatus.PUBLISHED,
      visibility: VisibilityType.PUBLIC,
      ...(subjectIds.length > 0 ? { subjectId: { in: subjectIds } } : {}),
      ...(topicIds.length > 0 ? { id: { in: topicIds } } : {}),
      ...(materialIds.length > 0
        ? { materials: { some: { id: { in: materialIds }, deletedAt: null } } }
        : {}),
    };

    const topics = await this.prisma.topic.findMany({
      where: topicWhere,
      select: {
        id: true,
        subjectId: true,
        materials: {
          where: {
            deletedAt: null,
            status: ContentStatus.PUBLISHED,
          },
          select: {
            id: true,
            topicId: true,
            tests: {
              where: {
                deletedAt: null,
                status: ContentStatus.PUBLISHED,
                ...(params.practiceOnly ? PRACTICE_TEST_FILTER : {}),
              },
              select: { id: true },
            },
          },
        },
      },
    });

    const allTestIdSet = new Set<string>();
    const mappedTopics = topics.map((t) => ({
      id: t.id,
      subjectId: t.subjectId,
      materials: t.materials.map((m) => {
        const testIds = m.tests.map((test) => {
          allTestIdSet.add(test.id);
          return test.id;
        });
        return {
          id: m.id,
          topicId: m.topicId,
          testIds,
        };
      }),
    }));

    return {
      topics: mappedTopics,
      allTestIds: Array.from(allTestIdSet),
    };
  }

  // ==========================================
  // KATALOG & AUTHORING GAMIFIKASI: CHALLENGE (MISI/SIDE QUEST) & BADGE
  // ==========================================

  private mapBadgeRow(b: {
    id: string;
    code: string;
    name: string;
    description: string | null;
    criteria: Prisma.JsonValue | null;
    targetValue: number | null;
    iconAsset: Parameters<typeof toAssetSummaryDto>[0];
  }): BadgeCatalogItemDto {
    return {
      id: b.id,
      code: b.code,
      name: b.name,
      description: b.description,
      criteria: (b.criteria as Record<string, unknown> | null) ?? null,
      targetValue: b.targetValue,
      iconAsset: toAssetSummaryDto(b.iconAsset),
    };
  }

  private mapChallengeRow(row: {
    id: string;
    code: string;
    type: ChallengeType;
    educationLevel: { code: string } | null;
    title: string;
    description: string | null;
    period: string | null;
    startsAt: Date | null;
    endsAt: Date | null;
    rule: Prisma.JsonValue | null;
    gameModuleVersionId: string | null;
    maxScore: number | null;
    isActive: boolean;
    tiers: Array<{
      id: string;
      tier: TierType;
      threshold: number;
      rewardExp: number;
      badge: {
        id: string;
        code: string;
        name: string;
        description: string | null;
        criteria: Prisma.JsonValue | null;
        targetValue: number | null;
        iconAsset: Parameters<typeof toAssetSummaryDto>[0];
      } | null;
    }>;
  }): ChallengeCatalogItemDto {
    return {
      id: row.id,
      code: row.code,
      type: row.type.toLowerCase() as ChallengeCatalogItemDto['type'],
      educationLevelCode: row.educationLevel?.code ?? null,
      title: row.title,
      description: row.description,
      period: row.period,
      startsAt: row.startsAt ? row.startsAt.toISOString() : null,
      endsAt: row.endsAt ? row.endsAt.toISOString() : null,
      rule: (row.rule as Record<string, unknown> | null) ?? null,
      gameModuleVersionId: row.gameModuleVersionId,
      maxScore: row.maxScore,
      isActive: row.isActive,
      tiers: row.tiers.map((t) => ({
        id: t.id,
        tier: t.tier.toLowerCase() as 'bronze' | 'silver' | 'gold',
        threshold: t.threshold,
        rewardExp: t.rewardExp,
        badge: t.badge ? this.mapBadgeRow(t.badge) : null,
      })),
    };
  }

  private toChallengeTypePrisma(type: CreateChallengeDto['type']): ChallengeType {
    const map: Record<CreateChallengeDto['type'], ChallengeType> = {
      streak: ChallengeType.STREAK,
      total_exp: ChallengeType.TOTAL_EXP,
      test_count: ChallengeType.TEST_COUNT,
      topic_completion: ChallengeType.TOPIC_COMPLETION,
    };
    return map[type];
  }

  private toTierTypePrisma(tier: 'bronze' | 'silver' | 'gold'): TierType {
    const map: Record<'bronze' | 'silver' | 'gold', TierType> = {
      bronze: TierType.BRONZE,
      silver: TierType.SILVER,
      gold: TierType.GOLD,
    };
    return map[tier];
  }

  async listChallenges(query: ListChallengesQueryDto): Promise<ChallengeCatalogItemDto[]> {
    const rows = await this.prisma.challenge.findMany({
      where: {
        ...(query.onlyActive ? { isActive: true } : {}),
        OR: [{ educationLevel: { code: query.level } }, { educationLevelId: null }],
      },
      include: {
        educationLevel: { select: { code: true } },
        tiers: {
          orderBy: { threshold: 'asc' },
          include: {
            badge: { include: { iconAsset: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => this.mapChallengeRow(row));
  }

  async getChallengeDetail(params: ChallengeIdParamDto): Promise<ChallengeCatalogItemDto> {
    const row = await this.prisma.challenge.findUnique({
      where: { id: params.challengeId },
      include: {
        educationLevel: { select: { code: true } },
        tiers: {
          orderBy: { threshold: 'asc' },
          include: {
            badge: { include: { iconAsset: true } },
          },
        },
      },
    });

    if (!row) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Misi / Side Quest tidak ditemukan.',
        }),
      );
    }

    return this.mapChallengeRow(row);
  }

  async createChallenge(
    dto: CreateChallengeDto,
    actor: ActorContext | null,
  ): Promise<ChallengeCatalogItemDto> {
    assertAuthorRole(actor);

    const existingCode = await this.prisma.challenge.findUnique({
      where: { code: dto.code },
      select: { id: true },
    });
    if (existingCode) {
      throw new RpcException(
        createServiceError({
          code: 'CONFLICT',
          httpStatus: 409,
          message: `Kode misi "${dto.code}" sudah digunakan.`,
        }),
      );
    }

    let educationLevelId: string | null = null;
    if (dto.educationLevelCode) {
      const level = await this.prisma.educationLevel.findUnique({
        where: { code: dto.educationLevelCode },
        select: { id: true },
      });
      if (!level) {
        throw new RpcException(
          createServiceError({
            code: 'NOT_FOUND',
            httpStatus: 404,
            message: `Jenjang "${dto.educationLevelCode}" tidak ditemukan.`,
          }),
        );
      }
      educationLevelId = level.id;
    }

    if (dto.gameModuleVersionId) {
      const version = await this.prisma.gameModuleVersion.findUnique({
        where: { id: dto.gameModuleVersionId },
        select: { id: true },
      });
      if (!version) {
        throw new RpcException(
          createServiceError({
            code: 'NOT_FOUND',
            httpStatus: 404,
            message: 'Versi modul game yang ditautkan tidak ditemukan.',
          }),
        );
      }
    }

    const tierBadgeIds = Array.from(
      new Set(dto.tiers.map((t) => t.badgeId).filter((id): id is string => Boolean(id))),
    );
    if (tierBadgeIds.length > 0) {
      const foundBadges = await this.prisma.badge.findMany({
        where: { id: { in: tierBadgeIds } },
        select: { id: true },
      });
      if (foundBadges.length !== tierBadgeIds.length) {
        throw new RpcException(
          createServiceError({
            code: 'NOT_FOUND',
            httpStatus: 404,
            message: 'Salah satu badge hadiah pada tier tidak ditemukan.',
          }),
        );
      }
    }

    const created = await this.prisma.challenge.create({
      data: {
        code: dto.code,
        type: this.toChallengeTypePrisma(dto.type),
        educationLevelId,
        title: dto.title,
        description: dto.description ?? null,
        period: dto.period ?? 'weekly',
        startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
        endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
        gameModuleVersionId: dto.gameModuleVersionId ?? null,
        maxScore: dto.maxScore ?? null,
        isActive: dto.isActive ?? true,
        rule: (dto.rule ?? undefined) as Prisma.InputJsonValue | undefined,
        tiers: {
          create: dto.tiers.map((t) => ({
            tier: this.toTierTypePrisma(t.tier),
            threshold: t.threshold,
            rewardExp: t.rewardExp,
            badgeId: t.badgeId ?? null,
          })),
        },
      },
      include: {
        educationLevel: { select: { code: true } },
        tiers: {
          orderBy: { threshold: 'asc' },
          include: { badge: { include: { iconAsset: true } } },
        },
      },
    });

    return this.mapChallengeRow(created);
  }

  async updateChallenge(
    dto: UpdateChallengePayloadDto,
    actor: ActorContext | null,
  ): Promise<ChallengeCatalogItemDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.challenge.findUnique({
      where: { id: dto.challengeId },
      select: { id: true, code: true },
    });
    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Misi / Side Quest tidak ditemukan.',
        }),
      );
    }

    if (dto.code && dto.code !== existing.code) {
      const duplicate = await this.prisma.challenge.findUnique({
        where: { code: dto.code },
        select: { id: true },
      });
      if (duplicate) {
        throw new RpcException(
          createServiceError({
            code: 'CONFLICT',
            httpStatus: 409,
            message: `Kode misi "${dto.code}" sudah digunakan.`,
          }),
        );
      }
    }

    let educationLevelId: string | null | undefined = undefined;
    if (dto.educationLevelCode !== undefined) {
      if (dto.educationLevelCode === null) {
        educationLevelId = null;
      } else {
        const level = await this.prisma.educationLevel.findUnique({
          where: { code: dto.educationLevelCode },
          select: { id: true },
        });
        if (!level) {
          throw new RpcException(
            createServiceError({
              code: 'NOT_FOUND',
              httpStatus: 404,
              message: `Jenjang "${dto.educationLevelCode}" tidak ditemukan.`,
            }),
          );
        }
        educationLevelId = level.id;
      }
    }

    if (dto.gameModuleVersionId) {
      const version = await this.prisma.gameModuleVersion.findUnique({
        where: { id: dto.gameModuleVersionId },
        select: { id: true },
      });
      if (!version) {
        throw new RpcException(
          createServiceError({
            code: 'NOT_FOUND',
            httpStatus: 404,
            message: 'Versi modul game yang ditautkan tidak ditemukan.',
          }),
        );
      }
    }

    if (dto.tiers) {
      const tierBadgeIds = Array.from(
        new Set(dto.tiers.map((t) => t.badgeId).filter((id): id is string => Boolean(id))),
      );
      if (tierBadgeIds.length > 0) {
        const foundBadges = await this.prisma.badge.findMany({
          where: { id: { in: tierBadgeIds } },
          select: { id: true },
        });
        if (foundBadges.length !== tierBadgeIds.length) {
          throw new RpcException(
            createServiceError({
              code: 'NOT_FOUND',
              httpStatus: 404,
              message: 'Salah satu badge hadiah pada tier tidak ditemukan.',
            }),
          );
        }
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.tiers) {
        await tx.challengeTier.deleteMany({ where: { challengeId: dto.challengeId } });
      }

      return tx.challenge.update({
        where: { id: dto.challengeId },
        data: {
          ...(dto.code !== undefined ? { code: dto.code } : {}),
          ...(dto.type !== undefined ? { type: this.toChallengeTypePrisma(dto.type) } : {}),
          ...(educationLevelId !== undefined ? { educationLevelId } : {}),
          ...(dto.title !== undefined ? { title: dto.title } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.period !== undefined ? { period: dto.period } : {}),
          ...(dto.startsAt !== undefined
            ? { startsAt: dto.startsAt ? new Date(dto.startsAt) : null }
            : {}),
          ...(dto.endsAt !== undefined
            ? { endsAt: dto.endsAt ? new Date(dto.endsAt) : null }
            : {}),
          ...(dto.gameModuleVersionId !== undefined
            ? { gameModuleVersionId: dto.gameModuleVersionId }
            : {}),
          ...(dto.maxScore !== undefined ? { maxScore: dto.maxScore } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.rule !== undefined
            ? { rule: (dto.rule ?? null) as Prisma.InputJsonValue }
            : {}),
          ...(dto.tiers
            ? {
                tiers: {
                  create: dto.tiers.map((t) => ({
                    tier: this.toTierTypePrisma(t.tier),
                    threshold: t.threshold,
                    rewardExp: t.rewardExp,
                    badgeId: t.badgeId ?? null,
                  })),
                },
              }
            : {}),
        },
        include: {
          educationLevel: { select: { code: true } },
          tiers: {
            orderBy: { threshold: 'asc' },
            include: { badge: { include: { iconAsset: true } } },
          },
        },
      });
    });

    return this.mapChallengeRow(updated);
  }

  async deleteChallenge(
    params: ChallengeIdParamDto,
    actor: ActorContext | null,
  ): Promise<MutationResultDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.challenge.findUnique({
      where: { id: params.challengeId },
      select: { id: true },
    });
    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Misi / Side Quest tidak ditemukan.',
        }),
      );
    }

    await this.prisma.challenge.delete({ where: { id: params.challengeId } });
    return {
      success: true,
      id: params.challengeId,
      message: 'Misi / Side Quest berhasil dihapus.',
    };
  }

  async listBadges(): Promise<BadgeCatalogItemDto[]> {
    const rows = await this.prisma.badge.findMany({
      include: { iconAsset: true },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((b) => this.mapBadgeRow(b));
  }

  async createBadge(
    dto: CreateBadgeDto,
    actor: ActorContext | null,
  ): Promise<BadgeCatalogItemDto> {
    assertAuthorRole(actor);

    const existingCode = await this.prisma.badge.findUnique({
      where: { code: dto.code },
      select: { id: true },
    });
    if (existingCode) {
      throw new RpcException(
        createServiceError({
          code: 'CONFLICT',
          httpStatus: 409,
          message: `Kode badge "${dto.code}" sudah digunakan.`,
        }),
      );
    }

    if (dto.iconAssetId) {
      const asset = await this.prisma.asset.findUnique({
        where: { id: dto.iconAssetId },
        select: { id: true },
      });
      if (!asset) {
        throw new RpcException(
          createServiceError({
            code: 'NOT_FOUND',
            httpStatus: 404,
            message: 'Aset ikon badge tidak ditemukan.',
          }),
        );
      }
    }

    const created = await this.prisma.badge.create({
      data: {
        code: dto.code,
        name: dto.name,
        description: dto.description ?? null,
        criteria: (dto.criteria ?? undefined) as Prisma.InputJsonValue | undefined,
        targetValue: dto.targetValue ?? null,
        iconAssetId: dto.iconAssetId ?? null,
      },
      include: { iconAsset: true },
    });

    return this.mapBadgeRow(created);
  }

  async updateBadge(
    dto: UpdateBadgePayloadDto,
    actor: ActorContext | null,
  ): Promise<BadgeCatalogItemDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.badge.findUnique({
      where: { id: dto.badgeId },
      select: { id: true, code: true },
    });
    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Badge tidak ditemukan.',
        }),
      );
    }

    if (dto.code && dto.code !== existing.code) {
      const duplicate = await this.prisma.badge.findUnique({
        where: { code: dto.code },
        select: { id: true },
      });
      if (duplicate) {
        throw new RpcException(
          createServiceError({
            code: 'CONFLICT',
            httpStatus: 409,
            message: `Kode badge "${dto.code}" sudah digunakan.`,
          }),
        );
      }
    }

    if (dto.iconAssetId) {
      const asset = await this.prisma.asset.findUnique({
        where: { id: dto.iconAssetId },
        select: { id: true },
      });
      if (!asset) {
        throw new RpcException(
          createServiceError({
            code: 'NOT_FOUND',
            httpStatus: 404,
            message: 'Aset ikon badge tidak ditemukan.',
          }),
        );
      }
    }

    const updated = await this.prisma.badge.update({
      where: { id: dto.badgeId },
      data: {
        ...(dto.code !== undefined ? { code: dto.code } : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.criteria !== undefined
          ? { criteria: (dto.criteria ?? null) as Prisma.InputJsonValue }
          : {}),
        ...(dto.targetValue !== undefined ? { targetValue: dto.targetValue } : {}),
        ...(dto.iconAssetId !== undefined ? { iconAssetId: dto.iconAssetId } : {}),
      },
      include: { iconAsset: true },
    });

    return this.mapBadgeRow(updated);
  }

  async deleteBadge(
    params: BadgeIdParamDto,
    actor: ActorContext | null,
  ): Promise<MutationResultDto> {
    assertAuthorRole(actor);

    const existing = await this.prisma.badge.findUnique({
      where: { id: params.badgeId },
      select: { id: true },
    });
    if (!existing) {
      throw new RpcException(
        createServiceError({
          code: 'NOT_FOUND',
          httpStatus: 404,
          message: 'Badge tidak ditemukan.',
        }),
      );
    }

    await this.prisma.badge.delete({ where: { id: params.badgeId } });
    return {
      success: true,
      id: params.badgeId,
      message: 'Badge berhasil dihapus.',
    };
  }
}
