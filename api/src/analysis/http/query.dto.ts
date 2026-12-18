// Controller mein query parameters ki allowed values check karta hai.

import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ResolutionStatus,
  RelationshipKind,
  SymbolKind,
} from '../../generated/prisma/enums.js';
import type { View } from '../graph/build-graph.js';

class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 50;
  @IsOptional() @IsUUID() after?: string;
}
export class SymbolQuery extends PageQuery {
  @IsOptional() @IsEnum(SymbolKind) kind?: SymbolKind;
  @IsOptional() @IsUUID() fileId?: string;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}
export class EdgeQuery extends PageQuery {
  @IsOptional() @IsEnum(ResolutionStatus) resolution?: ResolutionStatus;
  @IsOptional() @IsIn(['application', 'testing', 'configuration']) jvmRole?:
    'application' | 'testing' | 'configuration';
  @IsOptional() @IsEnum(RelationshipKind) kind?: RelationshipKind;
  @IsOptional() @IsUUID() sourceId?: string;
  @IsOptional() @IsUUID() targetId?: string;
}
export class GraphQuery {
  @IsOptional() @IsIn(['files', 'calls', 'inheritance']) view: View = 'files';
  @IsOptional() @IsUUID() focus?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(10) depth = 2;
  @IsOptional() @IsIn(['in', 'out', 'both']) direction: 'in' | 'out' | 'both' = 'out';
  @IsOptional() @IsIn(['json', 'mermaid', 'summary']) format: 'json' | 'mermaid' | 'summary' = 'json';
}