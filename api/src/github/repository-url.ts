// User ke URL se owner aur repo nikalo

import { BadRequestException } from '@nestjs/common';

export function parseRepositoryUrl(input: string) {
  const pattern = /^https?:\/\/github\.com\/([a-z\d-]+)\/([a-z\d._-]+)\/?$/i;
  const match = pattern.exec(input.trim());

  if (!match) {
    throw new BadRequestException(
      'Enter a repository URL such as https://github.com/expressjs/express',
    );
  }

  const owner = match[1];
  const repo = match[2].replace(/\.git$/i, '');

  if (!repo || repo === '.' || repo === '..') {
    throw new BadRequestException('Invalid repository name.');
  }

  return { owner, repo };
}