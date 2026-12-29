import {
  BloomLevel,
  ChallengeType,
  ContentStatus,
  DifficultyType,
  ModuleSource,
  ModuleStatus,
  PrismaClient,
  TierType,
  VersionStatus,
} from '@prisma/client';

import { resolveTemplateStarterFiles } from '../src/game-module/templates/template-engine.registry';

const prisma = new PrismaClient();

const SYSTEM_CREATOR_ID = '00000000-0000-4000-8000-000000000001';
const MATERIAL_ARRAY_ID = '11111111-1111-4111-8111-111111111301';

const DEMO_IDS = {
  modMc: '22222222-2222-4222-8222-222222221001',
  verMc: '22222222-2222-4222-8222-222222222001',
  testMc: '22222222-2222-4222-8222-222222223001',

  modCb: '22222222-2222-4222-8222-222222221002',
  verCb: '22222222-2222-4222-8222-222222222002',
  testCb: '22222222-2222-4222-8222-222222223002',

  modSort: '22222222-2222-4222-8222-222222221003',
  verSort: '22222222-2222-4222-8222-222222222003',
  testSort: '22222222-2222-4222-8222-222222223003',

  modTf: '22222222-2222-4222-8222-222222221004',
  verTf: '22222222-2222-4222-8222-222222222004',
  testTf: '22222222-2222-4222-8222-222222223004',

  modFill: '22222222-2222-4222-8222-222222221005',
  verFill: '22222222-2222-4222-8222-222222222005',
  testFill: '22222222-2222-4222-8222-222222223005',

  modSideQuest: '22222222-2222-4222-8222-222222221006',
  verSideQuest: '22222222-2222-4222-8222-222222222006',
  challengeSideQuest: '22222222-2222-4222-8222-222222224001',
} as const;

const TEMPLATE_IDS = [
  'multiple_choice',
  'checkbox',
  'sorting',
  'true_false',
  'fill_blank',
  'drag_drop',
  'code_debugger',
] as const;

async function main() {
  // 1. Pastikan materi "Pengenalan Array & Kompleksitas Waktu" ada
  const material = await prisma.material.findFirst({
    where: {
      OR: [
        { id: MATERIAL_ARRAY_ID },
        { title: { contains: 'Pengenalan Array', mode: 'insensitive' } },
      ],
      deletedAt: null,
    },
  });

  if (!material) {
    throw new Error(
      'Materi "Pengenalan Array & Kompleksitas Waktu" belum ada di DB. Jalankan prisma:seed terlebih dahulu.',
    );
  }

  // 2. Refresh starterFiles ke-7 GameTemplate dengan script.js SDK v1.2 terbaru
  for (const tplId of TEMPLATE_IDS) {
    const starterFiles = await resolveTemplateStarterFiles(tplId);
    await prisma.gameTemplate.updateMany({
      where: { id: tplId },
      data: { starterFiles, isActive: true },
    });
  }

  // 3. Clear data Quiz lama pada materi ini & seluruh GameModule/Version lama agar bersih
  await prisma.challenge.updateMany({
    where: { gameModuleVersionId: { not: null } },
    data: { gameModuleVersionId: null },
  });

  const deletedTests = await prisma.test.deleteMany({
    where: { materialId: material.id },
  });

  const deletedModules = await prisma.gameModule.deleteMany({});

  console.log(
    `Cleared: ${deletedTests.count} quiz pada "${material.title}", ${deletedModules.count} game module lama.`,
  );

  // 4. Buat 5 Modul Game (Published) + 5 Quiz (Published) untuk "Pengenalan Array & Kompleksitas Waktu"
  const quizSpecs = [
    {
      number: 1,
      moduleId: DEMO_IDS.modMc,
      versionId: DEMO_IDS.verMc,
      testId: DEMO_IDS.testMc,
      slug: 'demo-array-akses-o1',
      moduleName: 'Quiz Array — Akses Indeks O(1)',
      templateId: 'multiple_choice',
      questionType: 'multiple_choice',
      title: 'Kompleksitas Akses Indeks Array',
      prompt: 'Berapakah kompleksitas waktu untuk membaca elemen array langsung melalui indeks ke-i?',
      points: 20,
      difficulty: DifficultyType.EASY,
      bloomLevel: BloomLevel.UNDERSTAND,
      config: {
        question: 'Berapakah kompleksitas waktu mengakses elemen array langsung melalui indeks ke-i?',
        options: ['O(1)', 'O(n)', 'O(log n)', 'O(n^2)'],
        answerIndex: 0,
        explanation:
          'Karena elemen array tersimpan berdampingan di memori, komputer langsung menghitung alamat indeks dalam 1 langkah konstan O(1).',
      },
    },
    {
      number: 2,
      moduleId: DEMO_IDS.modCb,
      versionId: DEMO_IDS.verCb,
      testId: DEMO_IDS.testCb,
      slug: 'demo-array-operasi-konstan',
      moduleName: 'Quiz Array — Operasi O(1) (Pilihan Jamak)',
      templateId: 'checkbox',
      questionType: 'checkbox',
      title: 'Operasi Array Berwaktu Konstan',
      prompt: 'Pilih semua operasi array yang berjalan dalam kompleksitas waktu O(1):',
      points: 20,
      difficulty: DifficultyType.MEDIUM,
      bloomLevel: BloomLevel.ANALYZE,
      config: {
        question: 'Pilih semua operasi array yang memiliki kompleksitas waktu O(1):',
        options: [
          'Membaca nilai arr[3]',
          'Mengubah nilai arr[2] = 99',
          'Mencari nilai tertentu dengan Linear Search',
          'Menyisipkan elemen di tengah array',
        ],
        correctIndices: [0, 1],
      },
    },
    {
      number: 3,
      moduleId: DEMO_IDS.modSort,
      versionId: DEMO_IDS.verSort,
      testId: DEMO_IDS.testSort,
      slug: 'demo-array-urutkan-linear-scan',
      moduleName: 'Quiz Array — Urutkan Langkah Linear Scan',
      templateId: 'sorting',
      questionType: 'sorting',
      title: 'Alur Mencari Nilai Tertinggi di Array',
      prompt: 'Urutkan langkah algoritma mencari nilai tertinggi pada sebuah array:',
      points: 20,
      difficulty: DifficultyType.MEDIUM,
      bloomLevel: BloomLevel.APPLY,
      config: {
        instruction: 'Urutkan langkah mencari nilai tertinggi pada daftar_nilai dari awal hingga akhir:',
        items: [
          'Simpan elemen indeks 0 sebagai nilai tertinggi sementara',
          'Telusuri setiap elemen array satu per satu',
          'Jika elemen lebih besar, perbarui nilai tertinggi',
          'Kembalikan nilai tertinggi setelah loop selesai',
        ],
      },
    },
    {
      number: 4,
      moduleId: DEMO_IDS.modTf,
      versionId: DEMO_IDS.verTf,
      testId: DEMO_IDS.testTf,
      slug: 'demo-array-indeks-nol',
      moduleName: 'Quiz Array — Benar/Salah Indeks Awal',
      templateId: 'true_false',
      questionType: 'true_false',
      title: 'Indeks Awal pada Array',
      prompt: 'Tentukan apakah pernyataan mengenai indeks array berikut benar atau salah:',
      points: 20,
      difficulty: DifficultyType.EASY,
      bloomLevel: BloomLevel.REMEMBER,
      config: {
        statement:
          'Pada Python list (array), elemen pertama berada di indeks 1 dan elemen terakhir pada panjang n berada di indeks n.',
        correctAnswer: false,
        explanation:
          'Indeks array dimulai dari 0, sehingga elemen pertama ada di indeks 0 dan elemen terakhir berada di indeks n - 1.',
      },
    },
    {
      number: 5,
      moduleId: DEMO_IDS.modFill,
      versionId: DEMO_IDS.verFill,
      testId: DEMO_IDS.testFill,
      slug: 'demo-array-lengkapi-bigo',
      moduleName: 'Quiz Array — Lengkapi Notasi Big-O',
      templateId: 'fill_blank',
      questionType: 'fill_blank',
      title: 'Kompleksitas Pencarian Linear',
      prompt: 'Lengkapi pernyataan kompleksitas waktu pencarian linear berikut:',
      points: 20,
      difficulty: DifficultyType.MEDIUM,
      bloomLevel: BloomLevel.UNDERSTAND,
      config: {
        prompt:
          'Mencari nilai pada array yang belum terurut satu per satu membutuhkan waktu O(___), sedangkan akses langsung lewat indeks membutuhkan waktu O(___).',
        blanks: ['n', '1'],
        caseSensitive: false,
      },
    },
  ];

  for (const spec of quizSpecs) {
    await prisma.gameModule.create({
      data: {
        id: spec.moduleId,
        slug: spec.slug,
        name: spec.moduleName,
        description: spec.prompt,
        source: ModuleSource.TEMPLATE,
        templateId: spec.templateId,
        status: ModuleStatus.ACTIVE,
        createdBy: SYSTEM_CREATOR_ID,
      },
    });

    await prisma.gameModuleVersion.create({
      data: {
        id: spec.versionId,
        gameModuleId: spec.moduleId,
        version: '1.0.0',
        status: VersionStatus.PUBLISHED,
        config: spec.config,
        manifest: {
          schema_version: 1,
          name: spec.moduleName,
          slug: spec.slug,
          version: '1.0.0',
          source: 'template',
          template_id: spec.templateId,
          entry: { html: 'index.html', css: 'style.css', js: 'script.js' },
          max_score: 100,
        },
        publishedAt: new Date(),
        publishedBy: SYSTEM_CREATOR_ID,
      },
    });

    await prisma.test.create({
      data: {
        id: spec.testId,
        materialId: material.id,
        gameModuleVersionId: spec.versionId,
        number: spec.number,
        title: spec.title,
        questionType: spec.questionType,
        prompt: spec.prompt,
        points: spec.points,
        difficulty: spec.difficulty,
        bloomLevel: spec.bloomLevel,
        maxAttempts: 5,
        status: ContentStatus.PUBLISHED,
      },
    });
  }

  // 5. Buat 1 Side Quest Game (Code Debugger) agar menu /side-quest langsung siap dites
  const smaLevel = await prisma.educationLevel.findUnique({ where: { code: 'SMA' } });
  if (smaLevel) {
    await prisma.gameModule.create({
      data: {
        id: DEMO_IDS.modSideQuest,
        slug: 'side-quest-debug-array-max',
        name: 'Side Quest — Debug Fungsi Nilai Maksimum Array',
        description: 'Temukan bug pada fungsi pencarian nilai maksimum array dalam Python.',
        source: ModuleSource.TEMPLATE,
        templateId: 'code_debugger',
        status: ModuleStatus.ACTIVE,
        createdBy: SYSTEM_CREATOR_ID,
      },
    });

    await prisma.gameModuleVersion.create({
      data: {
        id: DEMO_IDS.verSideQuest,
        gameModuleId: DEMO_IDS.modSideQuest,
        version: '1.0.0',
        status: VersionStatus.PUBLISHED,
        config: {
          language: 'python',
          buggyCode:
            'def cari_maks(arr):\n  maks = arr[0]\n  for x in arr:\n    if x < maks:\n      maks = x\n  return maks',
          bugLine: 4,
          fixedLine: '    if x > maks:',
        },
        manifest: {
          schema_version: 1,
          name: 'Side Quest — Debug Fungsi Nilai Maksimum Array',
          slug: 'side-quest-debug-array-max',
          version: '1.0.0',
          source: 'template',
          template_id: 'code_debugger',
          entry: { html: 'index.html', css: 'style.css', js: 'script.js' },
          max_score: 100,
        },
        publishedAt: new Date(),
        publishedBy: SYSTEM_CREATOR_ID,
      },
    });

    const sideQuest = await prisma.challenge.upsert({
      where: { code: 'SMA_SIDE_QUEST_ARRAY_DEBUG' },
      update: {
        type: ChallengeType.TEST_COUNT,
        educationLevelId: smaLevel.id,
        gameModuleVersionId: DEMO_IDS.verSideQuest,
        title: 'Event Mingguan: Debug Algoritma Array',
        description:
          'Temukan dan perbaiki bug pada fungsi pencarian nilai maksimum array untuk meraih bonus EXP!',
        period: 'weekly',
        maxScore: 100,
        isActive: true,
      },
      create: {
        id: DEMO_IDS.challengeSideQuest,
        code: 'SMA_SIDE_QUEST_ARRAY_DEBUG',
        type: ChallengeType.TEST_COUNT,
        educationLevelId: smaLevel.id,
        gameModuleVersionId: DEMO_IDS.verSideQuest,
        title: 'Event Mingguan: Debug Algoritma Array',
        description:
          'Temukan dan perbaiki bug pada fungsi pencarian nilai maksimum array untuk meraih bonus EXP!',
        period: 'weekly',
        maxScore: 100,
        isActive: true,
      },
    });

    await prisma.challengeTier.deleteMany({ where: { challengeId: sideQuest.id } });
    await prisma.challengeTier.createMany({
      data: [
        {
          challengeId: sideQuest.id,
          tier: TierType.BRONZE,
          threshold: 50,
          rewardExp: 30,
          badgeId: null,
        },
        {
          challengeId: sideQuest.id,
          tier: TierType.GOLD,
          threshold: 100,
          rewardExp: 75,
          badgeId: null,
        },
      ],
    });
  }

  console.log(
    `Demo seed selesai! 5 Quiz (Multiple Choice, Checkbox, Sorting, True/False, Fill Blank) terhubung ke "${material.title}" (${material.id}) + 1 Side Quest Game.`,
  );
}

main()
  .catch((err: unknown) => {
    console.error('Gagal menjalankan seed-demo-games:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
