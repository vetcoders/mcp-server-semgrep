import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SERVER_VERSION } from '../src/handlers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function source(relativePath: string): string {
  return readFileSync(path.join(root, relativePath), 'utf8');
}

describe('source guards', () => {
  it('does not install scanners, pass tokens on argv, or shell out', () => {
    const combined = [
      'src/index.ts',
      'src/handlers.ts',
      'src/scan.ts',
      'src/security/exec.ts',
      'scripts/check-semgrep.js',
    ].map(source).join('\n');
    expect(combined).not.toMatch(/pip3/);
    expect(combined).not.toMatch(/--oauth-token/);
    expect(combined).not.toMatch(/child_process\.exec\(/);
    expect(combined).not.toMatch(/execSync\(/);
    expect(source('Dockerfile')).not.toMatch(/curl[^\n]*\|/);
    expect(source('Dockerfile')).toContain('USER node');
    expect(source('src/security/regex.ts')).not.toContain('eval: true');
  });

  it('keeps the server version aligned with package.json', () => {
    const pkg = JSON.parse(source('package.json')) as { version: string };
    expect(pkg.version).toBe(SERVER_VERSION);
    expect(SERVER_VERSION).toBe('2.0.0');
    expect(source('src/loctree/client.ts')).toContain('version: SERVER_VERSION');
  });
});
