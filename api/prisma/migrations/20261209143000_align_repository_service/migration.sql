ALTER TABLE "repositories"
  ADD COLUMN "license_spdx" TEXT;

ALTER TABLE "repository_analyses"
  ADD COLUMN "branch" TEXT,
  ADD COLUMN "languages" JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE "repository_files"
  ADD COLUMN "type" TEXT NOT NULL DEFAULT 'blob',
  ADD COLUMN "mode" TEXT,
  ADD COLUMN "skip_reason" TEXT;
