import {
  BadGatewayException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface TreeEntry {
  path: string;
  type: string;
  mode: string;
  sha: string;
  size?: number;
}

@Injectable()
export class GitHubService {
  constructor(private readonly config: ConfigService) { }

  private async createClient() {
    const { Octokit } = await import('@octokit/rest');

    return new Octokit({
      auth: this.config.get<string>('GITHUB_TOKEN') || undefined,
      userAgent: 'repository-explainer',
      request: { timeout: 15_000 },
    });
  }

  private client?: ReturnType<GitHubService['createClient']>;

  private getClient() {
    return (this.client ??= this.createClient());
  }

  private async request<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;

      const githubError = error as {
        status?: number;
        message?: string;
        response?: { headers?: Record<string, string | undefined> };
      };

      const headers = githubError.response?.headers ?? {};
      const rateLimited =
        githubError.status === 429 ||
        (githubError.status === 403 &&
          (headers['x-ratelimit-remaining'] === '0' ||
            Boolean(headers['retry-after']) ||
            /rate limit/i.test(githubError.message ?? '')));

      if (rateLimited) {
        throw new HttpException(
          {
            message: 'GitHub rate limit reached. Try again later.',
            retryAfterSeconds: headers['retry-after'] ?? null,
            resetAtUnixSeconds: headers['x-ratelimit-reset'] ?? null,
          },
          429,
        );
      }

      if (githubError.status === 404) {
        throw new NotFoundException('GitHub repository or object not found.');
      }

      if (githubError.status === 409) {
        throw new UnprocessableEntityException(
          'GitHub could not resolve a commit. The repository may be empty.',
        );
      }

      throw new BadGatewayException('Could not retrieve data from GitHub.');
    }
  }

  //	Repo ka naam, description, stars aur actual default branch laata hai
  async getRepository(owner: string, repo: string) {
    const client = await this.getClient();
    const { data } = await this.request(() =>
      client.rest.repos.get({ owner, repo }),
    );

    if (data.private || data.visibility === 'internal') {
      throw new NotFoundException('Public repository not found.');
    }

    return data;
  }

  // Default branch abhi kis commit par hai aur us commit ka root tree kya hai
  async getHead(owner: string, repo: string, branch: string) {
    const client = await this.getClient();
    const { data } = await this.request(() =>
      client.rest.repos.getCommit({ owner, repo, ref: branch }),
    );

    return { commitSha: data.sha, treeSha: data.commit.tree.sha };
  }

  //	GitHub ke repository-level language byte counts laata hai
  async getLanguages(owner: string, repo: string) {
    const client = await this.getClient();
    const { data } = await this.request(() =>
      client.rest.repos.listLanguages({ owner, repo }),
    );

    return data;
  }

  // lib, lib/application.js, package.json jaise paths laata hai
  async getTree(owner: string, repo: string, treeSha: string) {
    const client = await this.getClient();
    const { data } = await this.request(() =>
      client.rest.git.getTree({
        owner,
        repo,
        tree_sha: treeSha,
        recursive: '1',
      }),
    );

    if (data.truncated) {
      throw new UnprocessableEntityException(
        'GitHub returned an incomplete repository tree.',
      );
    }

    if (data.tree.length > 10_000) {
      throw new UnprocessableEntityException(
        `Repository contains ${data.tree.length} entries. Maximum supported is 10000.`,
      );
    }

    return data.tree.map((entry): TreeEntry => {
      if (!entry.path || !entry.sha || !entry.type || !entry.mode) {
        throw new BadGatewayException('GitHub returned an incomplete tree entry.');
      }

      return {
        path: entry.path,
        sha: entry.sha,
        type: entry.type,
        mode: entry.mode,
        size: entry.size,
      };
    });
  }

  //	Ek file ke blob SHA se Base64 content laata hai aur readable text banata hai
  async getText(owner: string, repo: string, sha: string) {
    const client = await this.getClient();
    const { data } = await this.request(() =>
      client.rest.git.getBlob({ owner, repo, file_sha: sha }),
    );

    const bytes = Buffer.from(data.content, 'base64');

    // PostgreSQL text cannot contain a zero byte.
    if (bytes.includes(0)) return null;

    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  }
}