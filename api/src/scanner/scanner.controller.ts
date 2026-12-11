import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ScannerService } from './scanner.service.js';

@Controller('repositories/:repositoryId/analyses/:analysisId/scan')
export class ScannerController {
  constructor(private readonly scanner: ScannerService) {}

  @Post()
  run(
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
    @Param('analysisId', ParseUUIDPipe) analysisId: string,
  ) {
    return this.scanner.scan(repositoryId, analysisId);
  }

  @Get()
  get(
    @Param('repositoryId', ParseUUIDPipe) repositoryId: string,
    @Param('analysisId', ParseUUIDPipe) analysisId: string,
  ) {
    return this.scanner.get(repositoryId, analysisId);
  }
}