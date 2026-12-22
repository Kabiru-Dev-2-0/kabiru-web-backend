import {
  BloomLevel,
  ChallengeType,
  ContentStatus,
  DifficultyType,
  HintType,
  ModuleSource,
  ModuleStatus,
  PrismaClient,
  TierType,
  VersionStatus,
  VisibilityType,
} from '@prisma/client';

import { resolveTemplateStarterFiles } from '../src/game-module/templates/template-engine.registry';

const prisma = new PrismaClient();

export const SEED_IDS = {
  levelSd: '11111111-1111-4111-8111-111111111001',
  levelSmp: '11111111-1111-4111-8111-111111111002',
  levelSma: '11111111-1111-4111-8111-111111111003',
  subjectSmp: '11111111-1111-4111-8111-111111111101',
  subjectSmaInformatika: '11111111-1111-4111-8111-111111111102',
  topicSmaPublished: '11111111-1111-4111-8111-111111111201',
  topicSmaDraft: '11111111-1111-4111-8111-111111111202',
  materialPub1: '11111111-1111-4111-8111-111111111301',
  materialPub2: '11111111-1111-4111-8111-111111111302',
  materialDraft3: '11111111-1111-4111-8111-111111111303',
  testPub1: '11111111-1111-4111-8111-111111111401',
  testDraft2: '11111111-1111-4111-8111-111111111402',
  testPubDekomposisi: '11111111-1111-4111-8111-111111111403',
  testCasePubSample: '11111111-1111-4111-8111-111111111501',
  testCasePubHidden: '11111111-1111-4111-8111-111111111502',
  hintPubLevel1: '11111111-1111-4111-8111-111111111601',
  hintPubLevel2: '11111111-1111-4111-8111-111111111602',
  hintPubLevel3: '11111111-1111-4111-8111-111111111603',
  gameModuleQuiz1: '11111111-1111-4111-8111-111111111701',
  gameVersionQuiz1: '11111111-1111-4111-8111-111111111702',
  gameModuleQuizDekomposisi: '11111111-1111-4111-8111-111111111703',
  gameVersionQuizDekomposisi: '11111111-1111-4111-8111-111111111704',
  badgeStreakBronze: '11111111-1111-4111-8111-111111111801',
  badgeTopicMaster: '11111111-1111-4111-8111-111111111802',
  challengeStreakSma: '11111111-1111-4111-8111-111111111901',
  challengeTopicSma: '11111111-1111-4111-8111-111111111902',
} as const;

async function main() {
  const sd = await prisma.educationLevel.upsert({
    where: { code: 'SD' },
    update: { name: 'Sekolah Dasar' },
    create: { id: SEED_IDS.levelSd, code: 'SD', name: 'Sekolah Dasar' },
  });

  const smp = await prisma.educationLevel.upsert({
    where: { code: 'SMP' },
    update: { name: 'Sekolah Menengah Pertama' },
    create: { id: SEED_IDS.levelSmp, code: 'SMP', name: 'Sekolah Menengah Pertama' },
  });

  const sma = await prisma.educationLevel.upsert({
    where: { code: 'SMA' },
    update: { name: 'Sekolah Menengah Atas' },
    create: { id: SEED_IDS.levelSma, code: 'SMA', name: 'Sekolah Menengah Atas' },
  });

  await prisma.subject.upsert({
    where: { id: SEED_IDS.subjectSmp },
    update: { name: 'Informatika Dasar SMP', educationLevelId: smp.id },
    create: {
      id: SEED_IDS.subjectSmp,
      educationLevelId: smp.id,
      name: 'Informatika Dasar SMP',
    },
  });

  const smaInformatika = await prisma.subject.upsert({
    where: { id: SEED_IDS.subjectSmaInformatika },
    update: { name: 'Informatika', educationLevelId: sma.id },
    create: {
      id: SEED_IDS.subjectSmaInformatika,
      educationLevelId: sma.id,
      name: 'Informatika',
    },
  });

  const topicPub = await prisma.topic.upsert({
    where: { id: SEED_IDS.topicSmaPublished },
    update: {
      subjectId: smaInformatika.id,
      number: 1,
      title: 'Struktur Data & Algoritma Dasar',
      description: 'Fondasi struktur data array, pencarian, dan pengurutan untuk jenjang SMA.',
      status: ContentStatus.PUBLISHED,
      visibility: VisibilityType.PUBLIC,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.topicSmaPublished,
      subjectId: smaInformatika.id,
      number: 1,
      title: 'Struktur Data & Algoritma Dasar',
      description: 'Fondasi struktur data array, pencarian, dan pengurutan untuk jenjang SMA.',
      status: ContentStatus.PUBLISHED,
      visibility: VisibilityType.PUBLIC,
    },
  });

  await prisma.topic.upsert({
    where: { id: SEED_IDS.topicSmaDraft },
    update: {
      subjectId: smaInformatika.id,
      number: 2,
      title: 'Graf & Pemrograman Dinamis (Draft)',
      description: 'Materi lanjutan yang masih disusun oleh guru.',
      status: ContentStatus.DRAFT,
      visibility: VisibilityType.PUBLIC,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.topicSmaDraft,
      subjectId: smaInformatika.id,
      number: 2,
      title: 'Graf & Pemrograman Dinamis (Draft)',
      description: 'Materi lanjutan yang masih disusun oleh guru.',
      status: ContentStatus.DRAFT,
      visibility: VisibilityType.PUBLIC,
    },
  });

  const MATERIAL_CONTENTS = {
    array: `# Pengenalan Array & Kompleksitas Waktu

## Apa itu Array?
Bayangkan sebuah **rak sepatu bernomor** yang tersusun rapi secara berurutan. Setiap rak menyimpan satu jenis barang, dan kamu bisa langsung mengambil sepatu di rak nomor berapa pun tanpa harus membuka rak lain satu per satu.

Di pemrograman, struktur seperti ini disebut **Array**: kumpulan data sejenis yang disimpan secara *kontigu* (berdampingan) di dalam memori. Di Python, konsep array paling sering direpresentasikan menggunakan **list** karena fleksibel dan mudah digunakan.

> **Inti Konsep:** Indeks array selalu dimulai dari \`0\`, bukan \`1\`. Jadi elemen pertama berada di indeks \`0\`, dan elemen terakhir pada array sepanjang \`n\` berada di indeks \`n - 1\`.

---

## Mengakses & Mengubah Elemen Array
Karena letak setiap elemen berurutan di memori, komputer bisa langsung melompat ke indeks tujuan dalam **1 langkah** (\`O(1)\`).

\`\`\`python
suhu_harian = [30, 32, 29, 31, 28]

# Akses langsung lewat indeks -> O(1)
print("Hari ke-1:", suhu_harian[0])   # 30
print("Hari ke-3:", suhu_harian[2])   # 29

# Mengubah elemen pada indeks tertentu -> O(1)
suhu_harian[2] = 27
print("Setelah diubah:", suhu_harian) # [30, 32, 27, 31, 28]
\`\`\`

### Menelusuri Seluruh Isi Array (Linear Scan)
Jika kita belum tahu di indeks mana suatu nilai berada, kita harus mengecek elemen satu per satu dari awal hingga akhir. Proses ini membutuhkan waktu sebanding dengan jumlah data (\`O(n)\`).

\`\`\`python
def cari_nilai_tertinggi(daftar_nilai):
    tertinggi = daftar_nilai[0]
    for nilai in daftar_nilai:
        if nilai > tertinggi:
            tertinggi = nilai
    return tertinggi

nilai_ulangan = [78, 92, 85, 67, 90]
print("Nilai tertinggi:", cari_nilai_tertinggi(nilai_ulangan))
\`\`\`

Output:
\`\`\`text
Nilai tertinggi: 92
\`\`\`

---

## Perbandingan Kompleksitas Waktu (Notasi Big-O)

| Operasi | Kompleksitas Waktu | Penjelasan Singkat |
| --- | --- | --- |
| Akses via indeks (\`arr[i]\`) | \`O(1)\` | Langsung menuju alamat memori tanpa perulangan |
| Update via indeks (\`arr[i] = x\`) | \`O(1)\` | Menimpa nilai pada posisi yang sudah diketahui |
| Pencarian linear (\`Linear Search\`) | \`O(n)\` | Memeriksa elemen satu per satu dari indeks \`0\` |
| Sisip/hapus di tengah array | \`O(n)\` | Elemen di sebelah kanan harus digeser |

## Kapan Sebaiknya Menggunakan Array?
1. Jumlah data relatif terukur dan sering dibaca berdasarkan posisi/indeks.
2. Membutuhkan iterasi berurutan yang cepat (ramah terhadap *CPU cache*).
3. Tidak terlalu sering menyisipkan atau menghapus elemen di bagian awal/tengah.

## Latihan Berpikir
Coba bayangkan kamu punya array berisi **1.000.000 nilai ujian**:
- Berapa kira-kira langkah yang dibutuhkan untuk membaca nilai pada indeks ke-\`500000\`?
- Bagaimana jika kamu diminta mencari apakah ada siswa dengan nilai \`100\` pada array yang **belum terurut**? Bandingkan jumlah langkah keduanya!
`,
    binarySearch: `# Pencarian Biner (Binary Search)

## Dua Cara Mencari Data
Bayangkan kamu sedang mencari kata **"Komputasi"** di dalam kamus tebal yang sudah disusun sesuai abjad. Kamu pasti tidak membacanya dari halaman pertama satu per satu, kan?

Kamu akan langsung membuka bagian **tengah** kamus:
- Jika kata yang muncul terlalu awal secara abjad, kamu cari ke **bagian kanan**.
- Jika terlalu jauh, kamu cari ke **bagian kiri**.

Cara cerdas inilah yang disebut **Binary Search** (*Pencarian Biner*) — strategi *divide-and-conquer* yang memangkas ruang pencarian menjadi setengah di setiap langkah.

> **Syarat Mutlak:** Data **harus sudah terurut** terlebih dahulu (dari kecil ke besar, atau sebaliknya). Jika data masih acak, gunakan *Linear Search* atau urutkan datanya dulu.

---

## Langkah Kerja Algoritma
1. Tentukan batas \`kiri = 0\` dan \`kanan = len(daftar) - 1\`.
2. Selama \`kiri <= kanan\`, hitung posisi tengah: \`tengah = (kiri + kanan) // 2\`.
3. Bandingkan \`daftar[tengah]\` dengan \`target\`:
   - Jika **sama**, kembalikan indeks \`tengah\`.
   - Jika \`daftar[tengah] < target\`, geser \`kiri = tengah + 1\`.
   - Jika \`daftar[tengah] > target\`, geser \`kanan = tengah - 1\`.
4. Jika loop selesai tanpa hasil, kembalikan \`-1\` (tidak ditemukan).

## Implementasi di Python

\`\`\`python
def cari_binary(daftar, target):
    kiri = 0
    kanan = len(daftar) - 1

    while kiri <= kanan:
        tengah = (kiri + kanan) // 2
        if daftar[tengah] == target:
            return tengah
        elif daftar[tengah] < target:
            kiri = tengah + 1
        else:
            kanan = tengah - 1

    return -1

nomor_urut = [3, 8, 15, 22, 34, 50, 61]
hasil = cari_binary(nomor_urut, 34)
print(f"Angka 34 ditemukan pada indeks: {hasil}")
\`\`\`

Output:
\`\`\`text
Angka 34 ditemukan pada indeks: 4
\`\`\`

---

## Linear Search vs Binary Search

| Aspek | Linear Search | Binary Search |
| --- | --- | --- |
| Syarat data | Boleh acak | **Wajib sudah terurut** |
| Kompleksitas terburuk | \`O(n)\` | \`O(log n)\` |
| Maks. langkah untuk 1.000 data | 1.000 langkah | ~10 langkah |
| Maks. langkah untuk 1.000.000 data | 1.000.000 langkah | ~20 langkah |

## Latihan Berpikir
Jika daftar \`nomor_urut\` di atas justru diurutkan dari **besar ke kecil** (*descending*, misalnya \`[61, 50, 34, 22, 15, 8, 3]\`), bagian kondisi mana pada fungsi \`cari_binary\` yang harus dibalik agar tetap menemukan indeks yang benar?
`,
    hashTable: `# Optimasi Pencarian dengan Hash Table

## Kenapa Membutuhkan Hash Table?
Pada array biasa, mencari elemen berdasarkan *nilai* membutuhkan waktu \`O(n)\` (atau \`O(log n)\` jika sudah terurut). **Hash Table** memungkinkan pencarian, penyisipan, dan penghapusan data rata-rata dalam waktu konstan **\`O(1)\`** menggunakan pasangan *key-value*.

Di Python, Hash Table tersedia secara bawaan melalui tipe data **\`dict\`** (*dictionary*) dan **\`set\`**.

> **Catatan:** Performa \`O(1)\` adalah kasus rata-rata (*average case*). Jika terjadi banyak tabrakan hash (*hash collision*), waktu pencarian bisa menurun ke \`O(n)\`.

---

## Contoh Penerapan di Python

\`\`\`python
# Menyimpan nilai siswa berdasarkan NISN -> pencarian O(1)
nilai_siswa = {
    "001234": 92,
    "001235": 85,
    "001236": 98,
}

nisn_dicari = "001235"
if nisn_dicari in nilai_siswa:
    print(f"Nilai {nisn_dicari}: {nilai_siswa[nisn_dicari]}")
\`\`\`

### Strategi Menangani Collision
1. **Separate Chaining:** Menyimpan beberapa entri yang memiliki indeks hash sama ke dalam sebuah *linked list* atau *bucket*.
2. **Open Addressing:** Mencari slot kosong berikutnya di dalam tabel (misalnya *Linear Probing* atau *Quadratic Probing*).

## Ringkasan Kompleksitas

| Operasi | Rata-rata | Terburuk (Banyak Collision) |
| --- | --- | --- |
| Lookup (\`dict[key]\`) | \`O(1)\` | \`O(n)\` |
| Insert (\`dict[key] = val\`) | \`O(1)\` | \`O(n)\` |
| Delete (\`del dict[key]\`) | \`O(1)\` | \`O(n)\` |

## Latihan Berpikir
Mengapa tipe data yang *mutable* (seperti \`list\`) tidak bisa dijadikan *key* pada \`dict\` di Python, sedangkan \`str\`, \`int\`, dan \`tuple\` bisa?
`,
  } as const;

  await prisma.material.upsert({
    where: { id: SEED_IDS.materialPub1 },
    update: {
      topicId: topicPub.id,
      number: 1,
      title: 'Pengenalan Array & Kompleksitas Waktu',
      description: 'Memahami indeks memori dan notasi Big-O dasar.',
      learningOutcome: 'Siswa mampu membedakan akses O(1) dan pencarian linear O(n).',
      summary: 'Array menyimpan elemen bertipe sama secara berurutan.',
      content: MATERIAL_CONTENTS.array,
      status: ContentStatus.PUBLISHED,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.materialPub1,
      topicId: topicPub.id,
      number: 1,
      title: 'Pengenalan Array & Kompleksitas Waktu',
      description: 'Memahami indeks memori dan notasi Big-O dasar.',
      learningOutcome: 'Siswa mampu membedakan akses O(1) dan pencarian linear O(n).',
      summary: 'Array menyimpan elemen bertipe sama secara berurutan.',
      content: MATERIAL_CONTENTS.array,
      status: ContentStatus.PUBLISHED,
    },
  });

  await prisma.material.upsert({
    where: { id: SEED_IDS.materialPub2 },
    update: {
      topicId: topicPub.id,
      number: 2,
      title: 'Pencarian Biner (Binary Search)',
      description: 'Strategi divide-and-conquer pada data terurut.',
      learningOutcome: 'Siswa mampu menelusuri langkah Binary Search secara mandiri.',
      summary: 'Binary Search memangkas ruang pencarian menjadi setengah di tiap langkah.',
      content: MATERIAL_CONTENTS.binarySearch,
      status: ContentStatus.PUBLISHED,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.materialPub2,
      topicId: topicPub.id,
      number: 2,
      title: 'Pencarian Biner (Binary Search)',
      description: 'Strategi divide-and-conquer pada data terurut.',
      learningOutcome: 'Siswa mampu menelusuri langkah Binary Search secara mandiri.',
      summary: 'Binary Search memangkas ruang pencarian menjadi setengah di tiap langkah.',
      content: MATERIAL_CONTENTS.binarySearch,
      status: ContentStatus.PUBLISHED,
    },
  });

  await prisma.material.upsert({
    where: { id: SEED_IDS.materialDraft3 },
    update: {
      topicId: topicPub.id,
      number: 3,
      title: 'Optimasi Hash Table (Draft Guru)',
      description: 'Belum siap ditampilkan ke siswa.',
      content: MATERIAL_CONTENTS.hashTable,
      status: ContentStatus.DRAFT,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.materialDraft3,
      topicId: topicPub.id,
      number: 3,
      title: 'Optimasi Hash Table (Draft Guru)',
      description: 'Belum siap ditampilkan ke siswa.',
      content: MATERIAL_CONTENTS.hashTable,
      status: ContentStatus.DRAFT,
    },
  });

  const testPub1 = await prisma.test.upsert({
    where: { id: SEED_IDS.testPub1 },
    update: {
      materialId: SEED_IDS.materialPub1,
      number: 1,
      title: 'Kompleksitas Akses Indeks Array',
      questionType: 'multiple_choice',
      prompt: 'Berapakah kompleksitas waktu mengakses elemen array langsung melalui indeks ke-i?',
      points: 10,
      difficulty: DifficultyType.EASY,
      bloomLevel: BloomLevel.UNDERSTAND,
      maxAttempts: 3,
      payload: {
        options: [
          { id: 'opt-a', text: 'O(1)' },
          { id: 'opt-b', text: 'O(n)' },
          { id: 'opt-c', text: 'O(log n)' },
          { id: 'opt-d', text: 'O(n^2)' },
        ],
      },
      answerKey: { correctOptionId: 'opt-a' },
      status: ContentStatus.PUBLISHED,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.testPub1,
      materialId: SEED_IDS.materialPub1,
      number: 1,
      title: 'Kompleksitas Akses Indeks Array',
      questionType: 'multiple_choice',
      prompt: 'Berapakah kompleksitas waktu mengakses elemen array langsung melalui indeks ke-i?',
      points: 10,
      difficulty: DifficultyType.EASY,
      bloomLevel: BloomLevel.UNDERSTAND,
      maxAttempts: 3,
      payload: {
        options: [
          { id: 'opt-a', text: 'O(1)' },
          { id: 'opt-b', text: 'O(n)' },
          { id: 'opt-c', text: 'O(log n)' },
          { id: 'opt-d', text: 'O(n^2)' },
        ],
      },
      answerKey: { correctOptionId: 'opt-a' },
      status: ContentStatus.PUBLISHED,
    },
  });

  await prisma.testCase.upsert({
    where: { id: SEED_IDS.testCasePubSample },
    update: {
      testId: testPub1.id,
      input: 'arr = [10, 20, 30], idx = 1',
      expectedOutput: '20',
      weight: 1,
      isHidden: false,
    },
    create: {
      id: SEED_IDS.testCasePubSample,
      testId: testPub1.id,
      input: 'arr = [10, 20, 30], idx = 1',
      expectedOutput: '20',
      weight: 1,
      isHidden: false,
    },
  });

  await prisma.testCase.upsert({
    where: { id: SEED_IDS.testCasePubHidden },
    update: {
      testId: testPub1.id,
      input: 'arr = [99, 88, 77], idx = 2',
      expectedOutput: '77',
      weight: 2,
      isHidden: true,
    },
    create: {
      id: SEED_IDS.testCasePubHidden,
      testId: testPub1.id,
      input: 'arr = [99, 88, 77], idx = 2',
      expectedOutput: '77',
      weight: 2,
      isHidden: true,
    },
  });

  await prisma.test.upsert({
    where: { id: SEED_IDS.testDraft2 },
    update: {
      materialId: SEED_IDS.materialPub1,
      number: 2,
      title: 'Soal Rotasi Array (Draft Guru)',
      questionType: 'fill_blank',
      prompt: 'Lengkapi indeks elemen terakhir setelah rotasi ke kanan sebanyak k langkah.',
      points: 20,
      difficulty: DifficultyType.MEDIUM,
      bloomLevel: BloomLevel.APPLY,
      maxAttempts: 3,
      payload: { template: '(i + ___) % n' },
      answerKey: { blanks: ['k'] },
      status: ContentStatus.DRAFT,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.testDraft2,
      materialId: SEED_IDS.materialPub1,
      number: 2,
      title: 'Soal Rotasi Array (Draft Guru)',
      questionType: 'fill_blank',
      prompt: 'Lengkapi indeks elemen terakhir setelah rotasi ke kanan sebanyak k langkah.',
      points: 20,
      difficulty: DifficultyType.MEDIUM,
      bloomLevel: BloomLevel.APPLY,
      maxAttempts: 3,
      payload: { template: '(i + ___) % n' },
      answerKey: { blanks: ['k'] },
      status: ContentStatus.DRAFT,
    },
  });

  const testPubDekomposisi = await prisma.test.upsert({
    where: { id: SEED_IDS.testPubDekomposisi },
    update: {
      materialId: SEED_IDS.materialPub1,
      number: 3,
      title: 'Konsep Dekomposisi dalam Berpikir Komputasional',
      questionType: 'multiple_choice',
      prompt: 'Dekomposisi dalam berpikir komputasional adalah...',
      points: 10,
      difficulty: DifficultyType.EASY,
      bloomLevel: BloomLevel.REMEMBER,
      maxAttempts: 3,
      payload: {
        options: [
          { id: 'opt-a', text: 'Menunda penyelesaian' },
          { id: 'opt-b', text: 'Memecah masalah menjadi bagian kecil' },
          { id: 'opt-c', text: 'Menggabungkan masalah' },
          { id: 'opt-d', text: 'Menghindari masalah' },
        ],
      },
      answerKey: { correctOptionId: 'opt-b' },
      status: ContentStatus.PUBLISHED,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.testPubDekomposisi,
      materialId: SEED_IDS.materialPub1,
      number: 3,
      title: 'Konsep Dekomposisi dalam Berpikir Komputasional',
      questionType: 'multiple_choice',
      prompt: 'Dekomposisi dalam berpikir komputasional adalah...',
      points: 10,
      difficulty: DifficultyType.EASY,
      bloomLevel: BloomLevel.REMEMBER,
      maxAttempts: 3,
      payload: {
        options: [
          { id: 'opt-a', text: 'Menunda penyelesaian' },
          { id: 'opt-b', text: 'Memecah masalah menjadi bagian kecil' },
          { id: 'opt-c', text: 'Menggabungkan masalah' },
          { id: 'opt-d', text: 'Menghindari masalah' },
        ],
      },
      answerKey: { correctOptionId: 'opt-b' },
      status: ContentStatus.PUBLISHED,
    },
  });

  // ==========================================
  // SEED 7 KATALOG GAME TEMPLATE (SINKRON MODUL GAMIFIKASI KABIRU)
  // ==========================================
  const gameTemplates = [
    {
      id: 'multiple_choice',
      name: 'Multiple Choice',
      description: 'Kuis pilihan ganda satu jawaban benar lengkap dengan penjelasan umpan balik.',
      configSchema: {
        type: 'object',
        required: ['question', 'options', 'answerIndex'],
        properties: {
          question: { type: 'string', title: 'Pertanyaan', maxLength: 500 },
          options: {
            type: 'array',
            title: 'Daftar Pilihan Jawaban',
            minItems: 2,
            maxItems: 6,
            items: { type: 'string', maxLength: 200 },
          },
          answerIndex: { type: 'integer', title: 'Indeks Jawaban Benar (mulai dari 0)', minimum: 0 },
          explanation: { type: 'string', title: 'Penjelasan Jawaban', maxLength: 500 },
        },
      },
      defaultConfig: {
        question: 'Struktur data manakah yang bekerja dengan prinsip LIFO (Last In First Out)?',
        options: ['Queue', 'Stack', 'Tree', 'Graph'],
        answerIndex: 1,
        explanation: 'Stack menumpuk elemen sehingga elemen terakhir yang masuk keluar lebih dulu.',
      },
    },
    {
      id: 'sorting',
      name: 'Sorting',
      description: 'Permainan mengurutkan langkah algoritma atau nilai secara vertikal (drag-and-drop).',
      configSchema: {
        type: 'object',
        required: ['instruction', 'items'],
        properties: {
          instruction: { type: 'string', title: 'Instruksi Pengurutan', maxLength: 300 },
          items: {
            type: 'array',
            title: 'Urutan Item yang Benar',
            minItems: 2,
            maxItems: 10,
            items: { type: 'string', maxLength: 150 },
          },
        },
      },
      defaultConfig: {
        instruction: 'Urutkan tahapan kompilasi dan eksekusi program berikut dari awal hingga akhir:',
        items: ['Menulis Source Code', 'Kompilasi ke Kode Mesin', 'Linking Library', 'Eksekusi Program'],
      },
    },
    {
      id: 'checkbox',
      name: 'Checkbox (Multi-Select)',
      description: 'Pertanyaan pilihan jamak dengan lebih dari satu jawaban benar dan skor proporsional.',
      configSchema: {
        type: 'object',
        required: ['question', 'options', 'correctIndices'],
        properties: {
          question: { type: 'string', title: 'Pertanyaan', maxLength: 500 },
          options: { type: 'array', title: 'Opsi Pilihan', items: { type: 'string' }, minItems: 2, maxItems: 8 },
          correctIndices: {
            type: 'array',
            title: 'Indeks Jawaban Benar (mulai dari 0)',
            items: { type: 'integer', minimum: 0 },
            minItems: 1,
          },
        },
      },
      defaultConfig: {
        question: 'Pilih tipe data primitif pada bahasa pemrograman:',
        options: ['Integer', 'Boolean', 'Database', 'Character'],
        correctIndices: [0, 1, 3],
      },
    },
    {
      id: 'fill_blank',
      name: 'Fill in the Blank',
      description: 'Melengkapi celah kosong (___) pada kalimat atau potongan kode algoritma.',
      configSchema: {
        type: 'object',
        required: ['prompt', 'blanks'],
        properties: {
          prompt: { type: 'string', title: 'Teks dengan penanda ___', maxLength: 1000 },
          blanks: { type: 'array', title: 'Kunci Jawaban Rumpang', items: { type: 'string' }, minItems: 1 },
          caseSensitive: { type: 'boolean', title: 'Peka Huruf Besar/Kecil', default: false },
        },
      },
      defaultConfig: {
        prompt: 'Kompleksitas waktu pencarian Binary Search pada array terurut adalah O(___).',
        blanks: ['log n'],
        caseSensitive: false,
      },
    },
    {
      id: 'drag_drop',
      name: 'Drag & Drop',
      description: 'Memasangkan item konsep ke kotak kategori atau definisi yang tepat.',
      configSchema: {
        type: 'object',
        required: ['instruction', 'pairs'],
        properties: {
          instruction: { type: 'string', title: 'Instruksi Pencocokan', maxLength: 300 },
          pairs: {
            type: 'array',
            title: 'Pasangan Item & Target',
            minItems: 2,
            items: {
              type: 'object',
              required: ['item', 'target'],
              properties: {
                item: { type: 'string', title: 'Item' },
                target: { type: 'string', title: 'Kategori / Target' },
              },
            },
          },
        },
      },
      defaultConfig: {
        instruction: 'Pasangkan komponen komputer berikut dengan fungsinya:',
        pairs: [
          { item: 'CPU', target: 'Pemrosesan Instruksi' },
          { item: 'RAM', target: 'Memori Sementara (Volatile)' },
          { item: 'SSD', target: 'Penyimpanan Permanen Non-Volatile' },
        ],
      },
    },
    {
      id: 'code_debugger',
      name: 'Code Debugger',
      description: 'Menemukan baris kode yang mengandung bug lalu menuliskan perbaikan yang tepat.',
      configSchema: {
        type: 'object',
        required: ['language', 'buggyCode', 'bugLine', 'fixedLine'],
        properties: {
          language: { type: 'string', title: 'Bahasa Pemrograman', default: 'python' },
          buggyCode: { type: 'string', title: 'Kode Sumber Bermasalah', maxLength: 2000 },
          bugLine: { type: 'integer', title: 'Nomor Baris Bug (1-based)', minimum: 1 },
          fixedLine: { type: 'string', title: 'Kunci Baris Perbaikan', maxLength: 300 },
        },
      },
      defaultConfig: {
        language: 'python',
        buggyCode: 'def is_even(n):\n  return n % 2 == 1',
        bugLine: 2,
        fixedLine: '  return n % 2 == 0',
      },
    },
    {
      id: 'true_false',
      name: 'True / False',
      description: 'Kuis pernyataan Benar atau Salah lengkap dengan penjelasan umpan balik.',
      configSchema: {
        type: 'object',
        required: ['statement', 'correctAnswer'],
        properties: {
          statement: { type: 'string', title: 'Pernyataan', maxLength: 500 },
          correctAnswer: { type: 'boolean', title: 'Jawaban Benar (centang = Benar, kosong = Salah)', default: true },
          explanation: { type: 'string', title: 'Penjelasan Jawaban', maxLength: 500 },
        },
      },
      defaultConfig: {
        statement: 'Binary Search dapat langsung dijalankan dengan akurat pada array yang belum terurut.',
        correctAnswer: false,
        explanation: 'Binary Search mewajibkan data sudah dalam kondisi terurut agar pembagian ruang pencarian valid.',
      },
    },
  ];

  // Nonaktifkan template legacy di luar 7 modul aktif secara non-destructive
  await prisma.gameTemplate.updateMany({
    where: { id: { in: ['pattern_painter', 'maze_runner'] } },
    data: { isActive: false },
  });

  const sharedThemeSchema = {
    type: 'object',
    title: 'Tema Warna',
    properties: {
      primaryColor: { type: 'string', title: 'Warna Utama', default: '#277BC0', 'x-ui-widget': 'color' },
      backgroundColor: { type: 'string', title: 'Warna Latar', default: '#F0F1F3', 'x-ui-widget': 'color' },
      surfaceColor: { type: 'string', title: 'Warna Kartu', default: '#FFFFFF', 'x-ui-widget': 'color' },
      textColor: { type: 'string', title: 'Warna Teks', default: '#3A3F48', 'x-ui-widget': 'color' },
      accentColor: { type: 'string', title: 'Warna Aksen', default: '#00BC7D', 'x-ui-widget': 'color' },
    },
  };

  const sharedAssetsSchema = {
    type: 'object',
    title: 'Aset Gambar & Audio',
    properties: {
      backgroundImage: { type: 'object', nullable: true, title: 'Gambar Latar', 'x-ui-widget': 'image-upload' },
      bgmAudio: { type: 'object', nullable: true, title: 'Musik Latar (BGM)', 'x-ui-widget': 'audio-upload' },
      correctSfx: { type: 'object', nullable: true, title: 'Suara Jawaban Benar', 'x-ui-widget': 'audio-upload' },
      wrongSfx: { type: 'object', nullable: true, title: 'Suara Jawaban Salah', 'x-ui-widget': 'audio-upload' },
    },
  };

  const sharedGameplaySchema = {
    type: 'object',
    title: 'Pengaturan Permainan',
    properties: {
      bgmVolume: { type: 'number', title: 'Volume Musik Latar (0 - 1)', minimum: 0, maximum: 1, default: 0.5 },
      timeLimitSeconds: { type: 'integer', title: 'Batas Waktu (Detik)', minimum: 10, maximum: 600, default: 60 },
    },
  };

  const defaultThemeConfig = {
    primaryColor: '#277BC0',
    backgroundColor: '#F0F1F3',
    surfaceColor: '#FFFFFF',
    textColor: '#3A3F48',
    accentColor: '#00BC7D',
  };

  const defaultAssetsConfig = {
    backgroundImage: null,
    bgmAudio: null,
    correctSfx: null,
    wrongSfx: null,
  };

  for (const tpl of gameTemplates) {
    const starterFiles = await resolveTemplateStarterFiles(tpl.id);
    const structuredSchema = {
      type: 'object',
      properties: {
        theme: sharedThemeSchema,
        assets: sharedAssetsSchema,
        gameplay: sharedGameplaySchema,
        content: tpl.configSchema,
      },
    };
    const structuredDefaultConfig = {
      theme: defaultThemeConfig,
      assets: defaultAssetsConfig,
      gameplay: { bgmVolume: 0.5, timeLimitSeconds: 60 },
      content: tpl.defaultConfig,
    };

    await prisma.gameTemplate.upsert({
      where: { id: tpl.id },
      update: {
        name: tpl.name,
        description: tpl.description,
        configSchema: structuredSchema,
        defaultConfig: structuredDefaultConfig,
        starterFiles,
        isActive: true,
      },
      create: {
        id: tpl.id,
        name: tpl.name,
        description: tpl.description,
        configSchema: structuredSchema,
        defaultConfig: structuredDefaultConfig,
        starterFiles,
        isActive: true,
      },
    });
  }

  // ==========================================
  // SEED HINT BERTINGKAT (6. PRACTICE STUDI KASUS) & GAME MODULE QUIZ (7. SMA - QUIZ)
  // ==========================================
  const seedHints = [
    {
      id: SEED_IDS.hintPubLevel1,
      level: 1,
      type: HintType.PSEUDOCODE,
      content:
        'Langkah 1: Hitung alamat memori elemen ke-i dengan rumus base_address + (i * ukuran_elemen).\nLangkah 2: Karena operasi aritmatika ini hanya 1 langkah konstan, tentukan notasinya.',
    },
    {
      id: SEED_IDS.hintPubLevel2,
      level: 2,
      type: HintType.CLOZE_CODE,
      content:
        'def get_element(arr, i):\n    # Akses langsung tanpa perulangan membutuhkan waktu O(___)\n    return arr[i]',
    },
    {
      id: SEED_IDS.hintPubLevel3,
      level: 3,
      type: HintType.FULL_CODE,
      content:
        'def get_element(arr, i):\n    # Kompleksitas waktu: O(1) karena tidak bergantung pada jumlah elemen n\n    return arr[i]',
    },
  ];

  for (const h of seedHints) {
    await prisma.hint.upsert({
      where: { id: h.id },
      update: { testId: testPub1.id, level: h.level, type: h.type, content: h.content },
      create: { id: h.id, testId: testPub1.id, level: h.level, type: h.type, content: h.content },
    });
  }

  const quizModule = await prisma.gameModule.upsert({
    where: { id: SEED_IDS.gameModuleQuiz1 },
    update: {
      slug: 'kuis-akses-array-sma',
      name: 'Kuis Interaktif Akses Array',
      description: 'Modul kuis pilihan ganda untuk menguji pemahaman kompleksitas akses indeks array.',
      source: ModuleSource.TEMPLATE,
      templateId: 'multiple_choice',
      status: ModuleStatus.ACTIVE,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.gameModuleQuiz1,
      slug: 'kuis-akses-array-sma',
      name: 'Kuis Interaktif Akses Array',
      description: 'Modul kuis pilihan ganda untuk menguji pemahaman kompleksitas akses indeks array.',
      source: ModuleSource.TEMPLATE,
      templateId: 'multiple_choice',
      status: ModuleStatus.ACTIVE,
      createdBy: '00000000-0000-4000-8000-000000000001',
    },
  });

  const quizVersion = await prisma.gameModuleVersion.upsert({
    where: { id: SEED_IDS.gameVersionQuiz1 },
    update: {
      gameModuleId: quizModule.id,
      version: '1.0.0',
      status: VersionStatus.PUBLISHED,
      config: {
        question: 'Berapakah kompleksitas waktu mengakses elemen array langsung melalui indeks ke-i?',
        options: ['O(1)', 'O(n)', 'O(log n)', 'O(n^2)'],
        answerIndex: 0,
        explanation: 'Akses langsung ke indeks array menggunakan perhitungan offset memori konstan O(1).',
      },
      manifest: {
        schema_version: 1,
        name: quizModule.name,
        slug: quizModule.slug,
        version: '1.0.0',
        source: 'template',
        template_id: 'multiple_choice',
        entry: { html: 'index.html', css: 'style.css', js: 'script.js' },
        max_score: 100,
      },
      publishedAt: new Date(),
      publishedBy: '00000000-0000-4000-8000-000000000001',
    },
    create: {
      id: SEED_IDS.gameVersionQuiz1,
      gameModuleId: quizModule.id,
      version: '1.0.0',
      status: VersionStatus.PUBLISHED,
      config: {
        question: 'Berapakah kompleksitas waktu mengakses elemen array langsung melalui indeks ke-i?',
        options: ['O(1)', 'O(n)', 'O(log n)', 'O(n^2)'],
        answerIndex: 0,
        explanation: 'Akses langsung ke indeks array menggunakan perhitungan offset memori konstan O(1).',
      },
      manifest: {
        schema_version: 1,
        name: quizModule.name,
        slug: quizModule.slug,
        version: '1.0.0',
        source: 'template',
        template_id: 'multiple_choice',
        entry: { html: 'index.html', css: 'style.css', js: 'script.js' },
        max_score: 100,
      },
      publishedAt: new Date(),
      publishedBy: '00000000-0000-4000-8000-000000000001',
    },
  });

  // Tautkan testPub1 ke quizVersion agar halaman 7. SMA - Quiz langsung memiliki GameModuleVersion aktif
  await prisma.test.update({
    where: { id: testPub1.id },
    data: { gameModuleVersionId: quizVersion.id },
  });

  const quizModuleDekomposisi = await prisma.gameModule.upsert({
    where: { id: SEED_IDS.gameModuleQuizDekomposisi },
    update: {
      slug: 'kuis-dekomposisi-berpikir-komputasional',
      name: 'Kuis Interaktif Dekomposisi',
      description: 'Modul kuis pilihan ganda untuk menguji pemahaman konsep dekomposisi dalam berpikir komputasional.',
      source: ModuleSource.TEMPLATE,
      templateId: 'multiple_choice',
      status: ModuleStatus.ACTIVE,
      deletedAt: null,
    },
    create: {
      id: SEED_IDS.gameModuleQuizDekomposisi,
      slug: 'kuis-dekomposisi-berpikir-komputasional',
      name: 'Kuis Interaktif Dekomposisi',
      description: 'Modul kuis pilihan ganda untuk menguji pemahaman konsep dekomposisi dalam berpikir komputasional.',
      source: ModuleSource.TEMPLATE,
      templateId: 'multiple_choice',
      status: ModuleStatus.ACTIVE,
      createdBy: '00000000-0000-4000-8000-000000000001',
    },
  });

  const quizVersionDekomposisi = await prisma.gameModuleVersion.upsert({
    where: { id: SEED_IDS.gameVersionQuizDekomposisi },
    update: {
      gameModuleId: quizModuleDekomposisi.id,
      version: '1.0.0',
      status: VersionStatus.PUBLISHED,
      config: {
        question: 'Dekomposisi dalam berpikir komputasional adalah...',
        options: [
          'Menunda penyelesaian',
          'Memecah masalah menjadi bagian kecil',
          'Menggabungkan masalah',
          'Menghindari masalah',
        ],
        answerIndex: 1,
        explanation:
          'Dekomposisi adalah proses memecah masalah kompleks menjadi bagian-bagian kecil yang lebih sederhana agar mudah dianalisis dan diselesaikan.',
      },
      manifest: {
        schema_version: 1,
        name: quizModuleDekomposisi.name,
        slug: quizModuleDekomposisi.slug,
        version: '1.0.0',
        source: 'template',
        template_id: 'multiple_choice',
        entry: { html: 'index.html', css: 'style.css', js: 'script.js' },
        max_score: 100,
      },
      publishedAt: new Date(),
      publishedBy: '00000000-0000-4000-8000-000000000001',
    },
    create: {
      id: SEED_IDS.gameVersionQuizDekomposisi,
      gameModuleId: quizModuleDekomposisi.id,
      version: '1.0.0',
      status: VersionStatus.PUBLISHED,
      config: {
        question: 'Dekomposisi dalam berpikir komputasional adalah...',
        options: [
          'Menunda penyelesaian',
          'Memecah masalah menjadi bagian kecil',
          'Menggabungkan masalah',
          'Menghindari masalah',
        ],
        answerIndex: 1,
        explanation:
          'Dekomposisi adalah proses memecah masalah kompleks menjadi bagian-bagian kecil yang lebih sederhana agar mudah dianalisis dan diselesaikan.',
      },
      manifest: {
        schema_version: 1,
        name: quizModuleDekomposisi.name,
        slug: quizModuleDekomposisi.slug,
        version: '1.0.0',
        source: 'template',
        template_id: 'multiple_choice',
        entry: { html: 'index.html', css: 'style.css', js: 'script.js' },
        max_score: 100,
      },
      publishedAt: new Date(),
      publishedBy: '00000000-0000-4000-8000-000000000001',
    },
  });

  await prisma.test.update({
    where: { id: testPubDekomposisi.id },
    data: { gameModuleVersionId: quizVersionDekomposisi.id },
  });

  // ==========================================
  // SEED KATALOG GAMIFIKASI (CHALLENGE & BADGE SMA)
  // ==========================================
  const badgeStreak = await prisma.badge.upsert({
    where: { code: 'STREAK_WARRIOR_3' },
    update: {
      name: 'Pejuang Konsisten',
      description: 'Berhasil mempertahankan streak belajar 3 hari berturut-turut (Baca Materi, Practice, atau Quiz).',
      targetValue: 3,
    },
    create: {
      id: SEED_IDS.badgeStreakBronze,
      code: 'STREAK_WARRIOR_3',
      name: 'Pejuang Konsisten',
      description: 'Berhasil mempertahankan streak belajar 3 hari berturut-turut (Baca Materi, Practice, atau Quiz).',
      targetValue: 3,
    },
  });

  const badgeTopic = await prisma.badge.upsert({
    where: { code: 'MASTER_ARRAY_SMA' },
    update: {
      name: 'Master Struktur Data Dasar',
      description: 'Menyelesaikan seluruh Materi, Practice Studi Kasus, dan Quiz pada topik Struktur Data & Algoritma Dasar.',
      targetValue: 1,
    },
    create: {
      id: SEED_IDS.badgeTopicMaster,
      code: 'MASTER_ARRAY_SMA',
      name: 'Master Struktur Data Dasar',
      description: 'Menyelesaikan seluruh Materi, Practice Studi Kasus, dan Quiz pada topik Struktur Data & Algoritma Dasar.',
      targetValue: 1,
    },
  });

  const chStreak = await prisma.challenge.upsert({
    where: { code: 'SMA_DAILY_STREAK' },
    update: {
      type: ChallengeType.STREAK,
      educationLevelId: sma.id,
      title: 'Tantangan Konsistensi Belajar Harian',
      description: 'Pertahankan streak dengan membaca materi, mengerjakan practice studi kasus, atau menyelesaikan quiz.',
      period: 'weekly',
      isActive: true,
    },
    create: {
      id: SEED_IDS.challengeStreakSma,
      code: 'SMA_DAILY_STREAK',
      type: ChallengeType.STREAK,
      educationLevelId: sma.id,
      title: 'Tantangan Konsistensi Belajar Harian',
      description: 'Pertahankan streak dengan membaca materi, mengerjakan practice studi kasus, atau menyelesaikan quiz.',
      period: 'weekly',
      isActive: true,
    },
  });

  const chTopic = await prisma.challenge.upsert({
    where: { code: 'SMA_TOPIC_1_COMPLETION' },
    update: {
      type: ChallengeType.TOPIC_COMPLETION,
      educationLevelId: sma.id,
      gameModuleVersionId: quizVersion.id,
      title: 'Tamatkan Topik Struktur Data & Algoritma Dasar',
      description: 'Selesaikan seluruh materi, practice studi kasus, dan quiz pada Topik 1 SMA.',
      period: 'permanent',
      maxScore: 100,
      isActive: true,
    },
    create: {
      id: SEED_IDS.challengeTopicSma,
      code: 'SMA_TOPIC_1_COMPLETION',
      type: ChallengeType.TOPIC_COMPLETION,
      educationLevelId: sma.id,
      gameModuleVersionId: quizVersion.id,
      title: 'Tamatkan Topik Struktur Data & Algoritma Dasar',
      description: 'Selesaikan seluruh materi, practice studi kasus, dan quiz pada Topik 1 SMA.',
      period: 'permanent',
      maxScore: 100,
      isActive: true,
    },
  });

  await prisma.challengeTier.deleteMany({
    where: { challengeId: { in: [chStreak.id, chTopic.id] } },
  });

  await prisma.challengeTier.createMany({
    data: [
      {
        challengeId: chStreak.id,
        tier: TierType.BRONZE,
        threshold: 3,
        rewardExp: 50,
        badgeId: badgeStreak.id,
      },
      {
        challengeId: chStreak.id,
        tier: TierType.SILVER,
        threshold: 7,
        rewardExp: 150,
        badgeId: null,
      },
      {
        challengeId: chTopic.id,
        tier: TierType.GOLD,
        threshold: 1,
        rewardExp: 200,
        badgeId: badgeTopic.id,
      },
    ],
  });

  console.log(
    `Seed learning-service selesai: jenjang=[${sd.code}, ${smp.code}, ${sma.code}], topikPublished=${topicPub.id}, soalPublished=[${testPub1.id}, ${testPubDekomposisi.id}], gameTemplates=${gameTemplates.length}`,
  );
}

const isMain =
  (typeof require !== 'undefined' && require.main === module) ||
  (typeof process !== 'undefined' && Boolean(process.argv[1]?.includes('seed')));

if (isMain) {
  main()
    .catch((err: unknown) => {
      console.error('Gagal menjalankan seed learning-service:', err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}