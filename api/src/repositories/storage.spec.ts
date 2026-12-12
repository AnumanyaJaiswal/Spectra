import { compactTree } from './file-policy.js';
import { blobCutoff } from './storage.js';
import { vi } from 'vitest';

describe('storage policy', () => {
  it('retains only readable files and ancestors, including nested packages', () => {
    const paths = ['src','src/a.ts','src/.env','src/dist','src/dist/out.js',
      'src/package.json','src/package-lock.json','vendor','vendor/file.js','photo.png'];
    const tree = paths.map(path => ({path, type: path.includes('.') ? 'blob' : 'tree',
      sha:'abc', mode:'100644', size:50}));
    expect(compactTree(tree).map(f => f.path)).toEqual(['src','src/a.ts','src/package.json']);
  });

  it('rejects an accidental zero TTL', () => {
    vi.stubEnv('BLOB_TTL_HOURS','0');
    try { expect(blobCutoff).toThrow(); } finally { vi.unstubAllEnvs(); }
  });
});