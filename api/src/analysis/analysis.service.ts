// AnalysisService ka kaam hai:
// 1. getCapabilities() — Kaun-kaun se parsers aur extensions supported hain, batana.
// 2. supportsFile() — Check karna ki given file ke liye parser available hai ya nahi.
// 3. analyzeFile() —
//    - Registry se correct parser mangwana.
//    - Parser available nahi hai toh file skip karna.
//    - File size limit check karna.
//    - Actual parser ko call karna.
//    - Analysis ka result return karna.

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
  constructor(
    private readonly parserRegistry: ParserRegistryService,
  ) {}

  getCapabilities() {
    return {
      version: STATIC_ANALYSIS_VERSION,

      parsers: this.parserRegistry.getRegisteredParsers(),

      extensions:
        this.parserRegistry.getSupportedExtensions(),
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

    return {
      status: 'PARSED',
      result,
    };
  }
}