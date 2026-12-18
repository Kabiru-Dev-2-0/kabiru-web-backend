-- Sinkronisasi schema.prisma progress-service dengan migrasi awal (202611210001_init_progress_service)
-- yang sebelumnya membuat kolom enum sebagai TEXT dan kolom opsional sebagai NOT NULL.

-- 1. Buat tipe ENUM PostgreSQL secara idempotent
DO $$
BEGIN
  CREATE TYPE "exp_source" AS ENUM ('read_material', 'case_study', 'quiz', 'challenge', 'daily_login');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "mastery_level" AS ENUM ('novice', 'beginner', 'advance_beginner', 'advance', 'competent', 'expert');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "progress_status" AS ENUM ('not_started', 'in_progress', 'completed', 'failed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Konversi kolom TEXT -> ENUM dengan pemetaan defensif untuk data legacy (misal "test_completion" -> "quiz")
ALTER TABLE "exp_transaction"
  ALTER COLUMN "source_type" TYPE "exp_source"
  USING (
    CASE lower("source_type"::text)
      WHEN 'read_material' THEN 'read_material'::"exp_source"
      WHEN 'case_study' THEN 'case_study'::"exp_source"
      WHEN 'quiz' THEN 'quiz'::"exp_source"
      WHEN 'challenge' THEN 'challenge'::"exp_source"
      WHEN 'daily_login' THEN 'daily_login'::"exp_source"
      ELSE 'quiz'::"exp_source"
    END
  );

-- Bersihkan baris legacy / duplikat case-insensitive pada tabel referensi mastery_rule
-- agar tidak bentrok dengan unique index mastery_rule_mastery_key saat konversi ke ENUM.
DELETE FROM "mastery_rule"
WHERE "id" IN (
  SELECT "id"
  FROM (
    SELECT
      "id",
      lower("mastery"::text) AS norm_mastery,
      ROW_NUMBER() OVER (
        PARTITION BY lower("mastery"::text)
        ORDER BY "id" ASC
      ) AS rn
    FROM "mastery_rule"
  ) ranked
  WHERE norm_mastery NOT IN ('novice', 'beginner', 'advance_beginner', 'advance', 'competent', 'expert')
     OR rn > 1
);

ALTER TABLE "mastery_rule"
  ALTER COLUMN "mastery" TYPE "mastery_level"
  USING (
    CASE lower("mastery"::text)
      WHEN 'novice' THEN 'novice'::"mastery_level"
      WHEN 'beginner' THEN 'beginner'::"mastery_level"
      WHEN 'advance_beginner' THEN 'advance_beginner'::"mastery_level"
      WHEN 'advance' THEN 'advance'::"mastery_level"
      WHEN 'competent' THEN 'competent'::"mastery_level"
      WHEN 'expert' THEN 'expert'::"mastery_level"
      ELSE 'novice'::"mastery_level"
    END
  );

ALTER TABLE "progress_test"
  ALTER COLUMN "best_mastery" TYPE "mastery_level"
  USING (
    CASE lower("best_mastery"::text)
      WHEN 'novice' THEN 'novice'::"mastery_level"
      WHEN 'beginner' THEN 'beginner'::"mastery_level"
      WHEN 'advance_beginner' THEN 'advance_beginner'::"mastery_level"
      WHEN 'advance' THEN 'advance'::"mastery_level"
      WHEN 'competent' THEN 'competent'::"mastery_level"
      WHEN 'expert' THEN 'expert'::"mastery_level"
      ELSE 'novice'::"mastery_level"
    END
  ),
  ALTER COLUMN "status" TYPE "progress_status"
  USING (
    CASE lower("status"::text)
      WHEN 'not_started' THEN 'not_started'::"progress_status"
      WHEN 'in_progress' THEN 'in_progress'::"progress_status"
      WHEN 'completed' THEN 'completed'::"progress_status"
      WHEN 'failed' THEN 'failed'::"progress_status"
      ELSE 'in_progress'::"progress_status"
    END
  );

ALTER TABLE "submission"
  ALTER COLUMN "mastery" TYPE "mastery_level"
  USING (
    CASE lower("mastery"::text)
      WHEN 'novice' THEN 'novice'::"mastery_level"
      WHEN 'beginner' THEN 'beginner'::"mastery_level"
      WHEN 'advance_beginner' THEN 'advance_beginner'::"mastery_level"
      WHEN 'advance' THEN 'advance'::"mastery_level"
      WHEN 'competent' THEN 'competent'::"mastery_level"
      WHEN 'expert' THEN 'expert'::"mastery_level"
      ELSE 'novice'::"mastery_level"
    END
  );

-- 3. Selaraskan nullability kolom opsional agar sesuai schema.prisma
ALTER TABLE "score"
  ALTER COLUMN "ai_score" DROP NOT NULL,
  ALTER COLUMN "ai_suggestion" DROP NOT NULL;

ALTER TABLE "level"
  ALTER COLUMN "icon_asset_id" DROP NOT NULL;

ALTER TABLE "submission_code"
  ALTER COLUMN "compile_status" DROP NOT NULL,
  ALTER COLUMN "execution_status" DROP NOT NULL,
  ALTER COLUMN "execution_time_ms" DROP NOT NULL;
