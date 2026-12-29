import { Module } from '@nestjs/common';
import { Cooldowns } from './fallback.js';

// One cooldown state for explanations and chat.
@Module({ providers: [Cooldowns], exports: [Cooldowns] })
export class AiStateModule {}