import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { safeReadFile, safeWriteFile } from '../src/security/io.js';
import { LIMITS } from '../src/security/limits.js';

describe('safe file IO', () => {
  it('does not follow a symlink on write', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'semgrep-io-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'semgrep-io-out-'));
    const secret = path.join(outside, 'secret.txt');
    const link = path.join(root, 'link.txt');
    writeFileSync(secret, 'original');
    symlinkSync(secret, link);

    try {
      await expect(safeWriteFile(link, 'pwned')).rejects.toThrow(/symlink/);
      expect(readFileSync(secret, 'utf8')).toBe('original');
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('refuses to read a symlink or an oversized file', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'semgrep-read-'));
    const target = path.join(root, 'target.txt');
    const link = path.join(root, 'link.txt');
    const huge = path.join(root, 'huge.txt');
    writeFileSync(target, 'ok');
    symlinkSync(target, link);
    writeFileSync(huge, Buffer.alloc(64));

    try {
      await expect(safeReadFile(link, 1024)).rejects.toThrow(McpError);
      await expect(safeReadFile(huge, 16)).rejects.toThrow(/exceeds 16 bytes/);
      await expect(safeReadFile(target, LIMITS.maxReadBytes)).resolves.toBe('ok');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects a FIFO without waiting for a writer', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'semgrep-fifo-'));
    const fifo = path.join(root, 'pipe');
    execFileSync('mkfifo', [fifo]);
    try {
      const read = safeReadFile(fifo, 1024);
      const result = await Promise.race([
        read.then(() => 'opened').catch((error: unknown) => error),
        new Promise((resolve) => setTimeout(() => resolve('blocked'), 500)),
      ]);
      expect(result).not.toBe('blocked');
      expect(result).toBeInstanceOf(Error);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
