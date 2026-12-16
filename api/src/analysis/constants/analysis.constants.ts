// Is file mein hum analysis se related configuration ek jagah maintain karenge

export const STATIC_ANALYSIS_VERSION = '1.0.0';

export const ANALYSIS_LIMITS = {
  MAX_FILE_SIZE: 256 * 1024,

  MAX_FILES_PER_ANALYSIS: 500,

  MAX_TOTAL_SOURCE_BYTES: 20 * 1024 * 1024,

  FILE_CONCURRENCY: 5,

  DATABASE_BATCH_SIZE: 250,
} as const;

export const SUPPORTED_EXTENSIONS = {
  TYPESCRIPT: ['.ts', '.tsx', '.mts', '.cts'],

  JAVASCRIPT: ['.js', '.jsx', '.mjs', '.cjs'],

  PYTHON: ['.py'],

  JAVA: ['.java'],
  KOTLIN: ['.kt', '.kts'],

  CPP: ['.cpp', '.cc', '.cxx', '.hpp', '.hxx', '.hh'],

  C: ['.c', '.h'],

  GO: ['.go'],

  RUST: ['.rs'],

  PHP: ['.php'],

  CSHARP: ['.cs'],

  RUBY: ['.rb'],
} as const;