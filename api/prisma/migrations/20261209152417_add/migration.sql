/*
  Warnings:

  - You are about to drop the column `full_name` on the `repositories` table. All the data in the column will be lost.
  - You are about to drop the column `license` on the `repositories` table. All the data in the column will be lost.

*/
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "ExplanationLevel" AS ENUM ('BEGINNER', 'INTERMEDIATE', 'ADVANCED');

-- CreateEnum
CREATE TYPE "MessageRole" AS ENUM ('USER', 'ASSISTANT');

-- DropIndex
DROP INDEX "repositories_full_name_key";

-- AlterTable
ALTER TABLE "repositories" DROP COLUMN "full_name",
DROP COLUMN "license";

-- AlterTable
ALTER TABLE "repository_analyses" ADD COLUMN     "pipeline_key" TEXT,
ADD COLUMN     "scan_report" JSONB;

-- AlterTable
ALTER TABLE "repository_files" ADD COLUMN     "ast_facts" JSONB;

-- CreateTable
CREATE TABLE "explanations" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "target_key" TEXT NOT NULL,
    "level" "ExplanationLevel" NOT NULL,
    "generator_key" TEXT NOT NULL,
    "result" JSONB NOT NULL,

    CONSTRAINT "explanations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "code_chunks" (
    "id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "start_line" INTEGER NOT NULL,
    "end_line" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "index_key" TEXT NOT NULL,
    "embedding" vector NOT NULL,

    CONSTRAINT "code_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_users" (
    "id" UUID NOT NULL,
    "github_id" BIGINT,

    CONSTRAINT "app_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "analysis_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "role" "MessageRole" NOT NULL,
    "body" TEXT NOT NULL,
    "citations" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "explanations_analysis_id_target_key_level_generator_key_key" ON "explanations"("analysis_id", "target_key", "level", "generator_key");

-- CreateIndex
CREATE UNIQUE INDEX "code_chunks_file_id_index_key_ordinal_key" ON "code_chunks"("file_id", "index_key", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "app_users_github_id_key" ON "app_users"("github_id");

-- CreateIndex
CREATE INDEX "conversations_user_id_created_at_idx" ON "conversations"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "conversations_analysis_id_idx" ON "conversations"("analysis_id");

-- CreateIndex
CREATE UNIQUE INDEX "chat_messages_conversation_id_position_key" ON "chat_messages"("conversation_id", "position");

-- AddForeignKey
ALTER TABLE "explanations" ADD CONSTRAINT "explanations_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "repository_analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_chunks" ADD CONSTRAINT "code_chunks_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "repository_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "repository_analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
