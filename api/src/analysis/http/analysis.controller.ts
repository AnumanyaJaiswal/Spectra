import {
  Controller,
  Get,
  Post,
  Param,
  ParseUUIDPipe,
  Query,
  HttpCode,
  Header,
} from '@nestjs/common';
import { AnalysisQueue } from './analysis-queue.js';
import { AnalysisReader } from './analysis-reader.js';
import { SymbolQuery, EdgeQuery, GraphQuery } from './query.dto.js';

@Controller('repositories/:repositoryId/analyses/:analysisId/static')
export class AnalysisController {
  constructor(
    private readonly queue: AnalysisQueue,
    private readonly reader: AnalysisReader,
  ) {}
  @Post()
  @HttpCode(202)
  run(
    @Param('repositoryId', ParseUUIDPipe) repo: string,
    @Param('analysisId', ParseUUIDPipe) id: string,
  ) {
    return this.queue.request(repo, id);
  }
  @Get()
  @Header('Cache-Control', 'no-store')
  status(
    @Param('repositoryId', ParseUUIDPipe) repo: string,
    @Param('analysisId', ParseUUIDPipe) id: string,
  ) {
    return this.reader.status(repo, id);
  }
  @Get('symbols')
  symbols(
    @Param('repositoryId', ParseUUIDPipe) repo: string,
    @Param('analysisId', ParseUUIDPipe) id: string,
    @Query() q: SymbolQuery,
  ) {
    return this.reader.symbols(repo, id, q);
  }
  @Get('relationships')
  edges(
    @Param('repositoryId', ParseUUIDPipe) repo: string,
    @Param('analysisId', ParseUUIDPipe) id: string,
    @Query() q: EdgeQuery,
  ) {
    return this.reader.edges(repo, id, q);
  }
  @Get('graph')
  graph(
    @Param('repositoryId', ParseUUIDPipe) repo: string,
    @Param('analysisId', ParseUUIDPipe) id: string,
    @Query() q: GraphQuery,
  ) {
    return this.reader.graph(repo, id, q);
  }
  @Get('routes')
  routes(
    @Param('repositoryId', ParseUUIDPipe) repo: string,
    @Param('analysisId', ParseUUIDPipe) id: string,
  ) {
    return this.reader.routes(repo, id);
  }
}