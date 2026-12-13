/*
  Warnings:

  - A unique constraint covering the columns `[analysis_id,id]` on the table `repository_files` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "symbol_kind" AS ENUM ('FILE', 'CLASS', 'FUNCTION', 'METHOD', 'CONSTRUCTOR', 'INTERFACE', 'TYPE_ALIAS', 'ENUM', 'VARIABLE', 'CONSTANT', 'PROPERTY', 'NAMESPACE');

-- CreateEnum
CREATE TYPE "relationship_kind" AS ENUM ('IMPORTS', 'EXPORTS', 'CALLS', 'EXTENDS', 'IMPLEMENTS', 'CONTAINS', 'INSTANTIATES', 'DEPENDS_ON', 'REFERENCES');

-- CreateEnum
CREATE TYPE "resolution_status" AS ENUM ('RESOLVED', 'INFERRED', 'EXTERNAL', 'UNRESOLVED');

-- CreateEnum
CREATE TYPE "static_analysis_status" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED');

-- AlterTable
ALTER TABLE "repository_analyses" ADD COLUMN     "static_analysis_completed_at" TIMESTAMPTZ(6),
ADD COLUMN     "static_analysis_error" TEXT,
ADD COLUMN     "static_analysis_started_at" TIMESTAMPTZ(6),
ADD COLUMN     "static_analysis_status" "static_analysis_status" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "static_analysis_summary" JSONB,
ADD COLUMN     "static_analysis_version" TEXT;

-- CreateTable
CREATE TABLE "code_symbols" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "qualified_name" TEXT NOT NULL,
    "kind" "symbol_kind" NOT NULL,
    "start_line" INTEGER NOT NULL,
    "end_line" INTEGER NOT NULL,
    "start_column" INTEGER NOT NULL,
    "end_column" INTEGER NOT NULL,
    "parameters" JSONB,
    "return_type" TEXT,
    "is_exported" BOOLEAN NOT NULL DEFAULT false,
    "is_async" BOOLEAN NOT NULL DEFAULT false,
    "is_static" BOOLEAN NOT NULL DEFAULT false,
    "decorators" JSONB,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "code_symbols_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "code_relationships" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "target_id" UUID,
    "kind" "relationship_kind" NOT NULL,
    "resolution" "resolution_status" NOT NULL DEFAULT 'UNRESOLVED',
    "target_name" TEXT NOT NULL,
    "line" INTEGER,
    "column" INTEGER,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "code_relationships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "code_symbols_analysis_id_file_id_idx" ON "code_symbols"("analysis_id", "file_id");

-- CreateIndex
CREATE INDEX "code_symbols_analysis_id_kind_idx" ON "code_symbols"("analysis_id", "kind");

-- CreateIndex
CREATE INDEX "code_symbols_analysis_id_name_idx" ON "code_symbols"("analysis_id", "name");

-- CreateIndex
CREATE INDEX "code_symbols_analysis_id_parent_id_idx" ON "code_symbols"("analysis_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "code_symbols_analysis_id_id_key" ON "code_symbols"("analysis_id", "id");

-- CreateIndex
CREATE INDEX "code_relationships_analysis_id_source_id_kind_idx" ON "code_relationships"("analysis_id", "source_id", "kind");

-- CreateIndex
CREATE INDEX "code_relationships_analysis_id_target_id_kind_idx" ON "code_relationships"("analysis_id", "target_id", "kind");

-- CreateIndex
CREATE INDEX "code_relationships_analysis_id_kind_idx" ON "code_relationships"("analysis_id", "kind");

-- CreateIndex
CREATE INDEX "code_relationships_analysis_id_resolution_idx" ON "code_relationships"("analysis_id", "resolution");

-- CreateIndex
CREATE UNIQUE INDEX "repository_files_analysis_id_id_key" ON "repository_files"("analysis_id", "id");

-- AddForeignKey
ALTER TABLE "code_symbols" ADD CONSTRAINT "code_symbols_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "repository_analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_symbols" ADD CONSTRAINT "code_symbols_analysis_id_file_id_fkey" FOREIGN KEY ("analysis_id", "file_id") REFERENCES "repository_files"("analysis_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_symbols" ADD CONSTRAINT "code_symbols_analysis_id_parent_id_fkey" FOREIGN KEY ("analysis_id", "parent_id") REFERENCES "code_symbols"("analysis_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "code_relationships" ADD CONSTRAINT "code_relationships_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "repository_analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_relationships" ADD CONSTRAINT "code_relationships_analysis_id_source_id_fkey" FOREIGN KEY ("analysis_id", "source_id") REFERENCES "code_symbols"("analysis_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_relationships" ADD CONSTRAINT "code_relationships_analysis_id_target_id_fkey" FOREIGN KEY ("analysis_id", "target_id") REFERENCES "code_symbols"("analysis_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
