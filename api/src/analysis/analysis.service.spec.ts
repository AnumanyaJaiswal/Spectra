import { Test, TestingModule } from '@nestjs/testing';

import {
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import { AnalysisService } from './analysis.service.js';

import { AnalysisModule } from './analysis.module.js';

describe('AnalysisService', () => {
  let service: AnalysisService;

  beforeEach(async () => {
    const module: TestingModule =
      await Test.createTestingModule({
        imports: [AnalysisModule],
      }).compile();

    service = module.get<AnalysisService>(
      AnalysisService,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should support TypeScript files', () => {
    expect(service.supportsFile('main.ts')).toBe(true);
  });

  it('should support JavaScript files', () => {
    expect(service.supportsFile('app.js')).toBe(true);
  });

  it('registers Python in Nest', () => {
    expect(service.supportsFile('main.py')).toBe(true);
  });

  it('registers Java and Kotlin in Nest', () => {
    for (const path of ['App.java', 'Main.kt', 'script.kts'])
      expect(service.supportsFile(path)).toBe(true);
  });

  it('should reject unsupported files', () => {
    expect(service.supportsFile('main.unknown')).toBe(false);
  });
});