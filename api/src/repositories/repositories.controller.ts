import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ImportRepositoryDto } from './dto/import-repository.dto.js';
import { RepositoriesService } from './repositories.service.js';

@Controller('repositories')
export class RepositoriesController {
  constructor(private readonly repositories: RepositoriesService) {}

  @Post('import')
  importRepository(@Body() body: ImportRepositoryDto) {
    return this.repositories.importRepository(body.url);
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
