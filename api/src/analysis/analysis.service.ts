import {
  repositoryPath,
  type ResolutionOptions,
} from './resolution/repository-program.js';
import type { CodeParser, ParserBatch } from './types/parser.interface.js';
import { validateFileResult } from './parsers/file-result.js';
// AnalysisService ka kaam hai:
// 1. getCapabilities() — Kaun-kaun se parsers aur extensions supported hain, batana.
// 2. supportsFile() — Check karna ki given file ke liye parser available hai ya nahi.
// 3. analyzeFile() —
//    - Registry se correct parser mangwana.
//    - Parser available nahi hai toh file skip karna.
//    - File size limit check karna.
//    - Actual parser ko call karna.
//    - Analysis ka result return karna.
// 4. analyzeRepository() —
//    - File list ko validate karna (duplicate paths, IDs, total size).
//    - Har file ke liye analyzeFile() call karna.
//    - Har parser ko uski files ka batch dena.
//    - Final parsed aur skipped results return karna.

import { Injectable } from '@nestjs/common';

import { Buffer } from 'node:buffer';

import {
  ANALYSIS_LIMITS,
  STATIC_ANALYSIS_VERSION,
} from './constants/analysis.constants.js';

import { ParserRegistryService } from './parsers/parser-registry.service.js';

import type {
  FileAnalysisResult,
  SourceFileInput,
} from './types/analysis.types.js';

export type AnalyzeFileResult =
  | {
      status: 'PARSED';
      result: FileAnalysisResult;
    }
  | {
      status: 'SKIPPED';
      reason: 'UNSUPPORTED_LANGUAGE' | 'FILE_TOO_LARGE';
    };

@Injectable()
export class AnalysisService {
  constructor(private readonly parserRegistry: ParserRegistryService) {}

  getCapabilities() {
    return {
      version: STATIC_ANALYSIS_VERSION,

      parsers: this.parserRegistry.getRegisteredParsers(),

      extensions: this.parserRegistry.getSupportedExtensions(),
    };
  }

  supportsFile(filePath: string): boolean {
    return this.parserRegistry.supports(filePath);
  }

  async analyzeFile(file: SourceFileInput): Promise<AnalyzeFileResult> {
    const parser = this.parserRegistry.getParser(file.path);

    if (!parser) {
      return {
        status: 'SKIPPED',
        reason: 'UNSUPPORTED_LANGUAGE',
      };
    }

    const size = Buffer.byteLength(file.content, 'utf8');

    if (size > ANALYSIS_LIMITS.MAX_FILE_SIZE) {
      return {
        status: 'SKIPPED',
        reason: 'FILE_TOO_LARGE',
      };
    }

    const result = await parser.parse(file);
    validateFileResult(parser, file, result);

    return {
      status: 'PARSED',
      result,
    };
  }

  async analyzeRepository(
    files: readonly SourceFileInput[],
    options: ResolutionOptions = {},
  ) {
    if (files.length > ANALYSIS_LIMITS.MAX_FILES_PER_ANALYSIS)
      throw new Error('Too many files');
    const paths = new Set<string>(),
      ids = new Set<string>();
    let bytes = 0;
    const parsed: FileAnalysisResult[] = [];
    const batches = new Map<CodeParser, ParserBatch>();
    const skipped: {
      path: string;
      fileId: string;
      reason: Extract<AnalyzeFileResult, { status: 'SKIPPED' }>['reason'];
    }[] = [];
    for (const file of files) {
      if (file.analysisId !== files[0].analysisId)
        throw new Error('Mixed analysis IDs');
      const path = repositoryPath(file.path);
      if (paths.has(path) || ids.has(file.fileId))
        throw new Error('Duplicate path or file ID');
      paths.add(path);
      ids.add(file.fileId);
      bytes += Buffer.byteLength(file.content, 'utf8');
      if (bytes > ANALYSIS_LIMITS.MAX_TOTAL_SOURCE_BYTES)
        throw new Error('Source byte limit exceeded');
      const input = { ...file, path };
      const output = await this.analyzeFile(input);
      if (output.status === 'SKIPPED') {
        skipped.push({ path, fileId: file.fileId, reason: output.reason });
        continue;
      }
      const parser = this.parserRegistry.getParser(path);
      if (!parser) throw new Error('Parser unavailable: ' + path);
      if (parser.resolve) {
        const batch: ParserBatch = batches.get(parser) ?? {
          inputs: [],
          results: [],
        };
        batch.inputs.push(input);
        batch.results.push(output.result);
        batches.set(parser, batch);
      }
      parsed.push(output.result);
    }
    for (const [parser, batch] of batches)
      await parser.resolve?.(batch, options);
    return { parsed, skipped };
  }
}