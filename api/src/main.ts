import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule, ObserveInstrument } from './app.module.js';

function getFrontendOrigins(): string[] {
  const configured = process.env.FRONTEND_ORIGINS;

  if (!configured?.trim()) {
    throw new Error('FRONTEND_ORIGINS must contain the frontend origin.');
  }

  return configured.split(',').map((value) => {
    const url = new URL(value.trim());

    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    ) {
      throw new Error(`Invalid frontend origin: ${value}`);
    }

    if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
      throw new Error('Production frontend origins must use HTTPS.');
    }

    return url.origin;
  });
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  app.enableShutdownHooks();

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  app.enableCors({
    origin: getFrontendOrigins(),
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Accept', 'Content-Type'],
  });

  const port = Number(process.env.PORT || 3000);
  await app.listen(port, '0.0.0.0');
}

await bootstrap();