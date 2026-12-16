import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { AnalysisQueue } from '../analysis/http/analysis-queue.js';
import { ImportRepositoryDto } from './dto/import-repository.dto.js';
import { RepositoriesService } from './repositories.service.js';

@Controller('repositories')
export class RepositoriesController {
  constructor(
    private readonly repositories: RepositoriesService,
    private readonly queue: AnalysisQueue,
  ) {}

  @Post('import')
  async importRepository(@Body() body: ImportRepositoryDto) {
    const saved = await this.repositories.importRepository(body.url);
    const analysis = await this.queue.request(
      saved.repositoryId,
      saved.analysisId,
    );
    return { ...saved, analysis };
  }

  @Get(':id')
  getOverview(
    @Param('id') repositoryId: string,
    @Query('analysisId') analysisId?: string,
  ) {
    return this.repositories.getOverview(repositoryId, analysisId);
  }

  @Get(':id/tree')
  getTree(
    @Param('id') repositoryId: string,
    @Query('analysisId') analysisId?: string,
  ) {
    return this.repositories.getTree(repositoryId, analysisId);
  }

  @Get(':id/files/:fileId')
  getFile(
    @Param('id') repositoryId: string,
    @Param('fileId') fileId: string,
    @Query('analysisId') analysisId?: string,
  ) {
    return this.repositories.getFile(repositoryId, fileId, analysisId);
  }
}