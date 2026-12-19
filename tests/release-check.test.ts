import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkScript = path.join(root, 'scripts/release-check.mjs');
const notesScript = path.join(root, 'scripts/release-notes.mjs');

function fixture(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'release-'));
  writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ version: '1.2.3' }));
  writeFileSync(path.join(directory, 'CHANGELOG.md'), [
    '# Changelog',
    '',
    '## [Unreleased]',
    '',
    'pending',
    '',
    '## [1.2.3] - 2026-12-14',
    '',
    '- shipped',
    '',
    '## [1.2.2] - 2026-01-01',
    '',
    '- older',
    '',
  ].join('\n'));
  return directory;
}

describe('release scripts', () => {
  it('accepts a tag that matches package.json and the changelog', () => {
    const directory = fixture();
    try {
      const version = execFileSync(process.execPath, [checkScript, 'v1.2.3', directory], { encoding: 'utf8' });
      expect(version.trim()).toBe('1.2.3');
      const notes = execFileSync(process.execPath, [notesScript, '1.2.3', directory], { encoding: 'utf8' });
      expect(notes).toContain('shipped');
      expect(notes).not.toContain('older');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('rejects a mismatched version and a non-release tag', () => {
    const directory = fixture();
    try {
      expect(() => execFileSync(process.execPath, [checkScript, 'v9.9.9', directory], { encoding: 'utf8' }))
        .toThrow(/does not match/);
      expect(() => execFileSync(process.execPath, [checkScript, 'v1.2.3-rc.1', directory], { encoding: 'utf8' }))
        .toThrow(/vX\.Y\.Z/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('the repository changelog still documents 1.0.1', () => {
    const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toMatch(/^## \[1\.0\.1\]/m);
  });

  it('the repository changelog documents 2.0.0', () => {
    const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toMatch(/^## \[2\.0\.0\]/m);
  });
});
