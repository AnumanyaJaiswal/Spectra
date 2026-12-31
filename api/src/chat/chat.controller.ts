import {
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { AnswerService } from './answer.service.js';

export class ChatQuestionDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  question!: string;

  @IsOptional()
  @IsUUID()
  conversationId?: string;
}

@Controller('repositories/:repo/analyses/:analysis/chat')
export class ChatController {
  constructor(private readonly answers: AnswerService) {}

  @Post()
  @HttpCode(200)
  ask(
    @Param('repo', ParseUUIDPipe) repo: string,
    @Param('analysis', ParseUUIDPipe) analysis: string,
    @Body() dto: ChatQuestionDto,
  ) {
    return this.answers.answer(
      repo,
      analysis,
      dto.question,
      dto.conversationId,
    );
  }
}