// This file contains type definitions for the analysis module, which are used to represent the structure of the analysis results and related data.

import type {
  SymbolKind,
  RelationshipKind,
  ResolutionStatus,
} from '../../generated/prisma/enums.js';

import type { SUPPORTED_EXTENSIONS } from '../constants/analysis.constants.js';

export type AnalysisLanguage = keyof typeof SUPPORTED_EXTENSIONS;

export interface SourceFileInput {
  fileId: string;
  analysisId: string;
  path: string;
  sha: string;
  content: string;
}

export interface SourcePosition {
  line: number;
  column: number;
}

export interface SourceRange {
  start: SourcePosition;
  end: SourcePosition;
}

export interface ExtractedParameter {
  name: string;
  type: string | null;
  optional: boolean;
  defaultValue: string | null;
  isRest: boolean;
}

export interface ExtractedDecorator {
  name: string;
  arguments: string[];
  range: SourceRange;
}

export interface ExtractedSymbol {
  id: string;

  fileId: string;

  parentId: string | null;

  name: string;

  qualifiedName: string;

  kind: SymbolKind;

  range: SourceRange;

  parameters: ExtractedParameter[];

  returnType: string | null;

  isExported: boolean;

  isAsync: boolean;

  isStatic: boolean;

  decorators: ExtractedDecorator[];

  metadata?: Record<string, unknown>;
}

export interface ImportBinding {
  importedName: string;
  localName: string;
  isTypeOnly: boolean;
}

export interface ExtractedImport {
  moduleSpecifier: string;

  bindings: ImportBinding[];

  isTypeOnly: boolean;

  isDynamic: boolean;

  range: SourceRange;
}

export interface ExtractedExport {
  name: string;

  exportedName: string;

  isDefault: boolean;

  isTypeOnly: boolean;

  moduleSpecifier: string | null;

  range: SourceRange;
}

export interface ExtractedCall {
  callerId: string;

  calleeName: string;

  expression: string;

  arguments: string[];

  range: SourceRange;

  isOptional: boolean;
}

export interface ExtractedRelationship {
  sourceId: string;

  targetId: string | null;

  targetName: string;

  kind: RelationshipKind;

  resolution: ResolutionStatus;

  range: SourceRange | null;

  metadata?: Record<string, unknown>;
}

export interface AnalysisDiagnostic {
  severity: 'ERROR' | 'WARNING' | 'INFO';

  message: string;

  line?: number;

  column?: number;
}

export interface FileAnalysisResult {
  routes?: RouteFact[];
  fileId: string;

  analysisId: string;

  path: string;

  language: AnalysisLanguage;

  parser: string;

  parserVersion: string;

  symbols: ExtractedSymbol[];

  imports: ExtractedImport[];

  exports: ExtractedExport[];

  calls: ExtractedCall[];

  relationships: ExtractedRelationship[];

  diagnostics: AnalysisDiagnostic[];
}
export interface RouteFact {
  framework:
    | 'NestJS'
    | 'Express'
    | 'Spring Boot'
    | 'Flask'
    | 'Django'
    | 'FastAPI'
    | 'Gin'
    | 'Echo'
    | 'Axum'
    | 'Rocket';
  method: string;
  path: string | null;
  scope: 'CONTROLLER' | 'APP' | 'ROUTER' | 'DYNAMIC';
  parameters: string[];
  controller: string | null;
  handlerId: string | null;
  handler: string;
  line: number;
  middleware: string[];
  decorators: string[];
}
