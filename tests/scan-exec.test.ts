import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { boundScanJson, buildScanArgs, executeScan } from '../src/scan.js';
import { resolveAllowlistedBinary, runArgv } from '../src/security/exec.js';

function writeEngine(name: string, body: string): { directory: string; binary: string } {
  const directory = mkdtempSync(path.join(tmpdir(), 'scanner-'));
  const binary = path.join(directory, name);
  writeFileSync(binary, body, 'utf8');
  chmodSync(binary, 0o755);
  return { directory, binary };
}

describe('executeScan', () => {
  it('builds argv without the app token', () => {
    expect(buildScanArgs('auto', '/work/src')).toEqual([
      'scan',
      '--json',
      '--metrics=off',
      '--config',
      'auto',
      '/work/src',
    ]);
    expect(buildScanArgs('auto', '/work/src').join(' ')).not.toContain('oauth-token');
  });

  it('records argv and drops a non-zero JSON result', async () => {
    const capture = path.join(tmpdir(), `argv-${process.pid}.txt`);
    const engine = writeEngine('semgrep', [
      '#!/bin/sh',
      'printf "%s\\n" "$@" > "$CAPTURE_FILE"',
      'echo \'{"results":[{"check_id":"demo"}]}\'',
      'exit 1',
      '',
    ].join('\n'));
    try {
      const result = await executeScan({
        engine: 'semgrep',
        config: 'auto',
        scanPath: '/work/project',
        env: {
          PATH: engine.directory,
          CAPTURE_FILE: capture,
          SEMGREP_APP_TOKEN: 'super-secret-token-value',
        },
      });
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.text).toContain('demo');
        expect(result.text).not.toContain('super-secret-token-value');
      }
      expect(readFileSync(capture, 'utf8')).toBe([
        'scan',
        '--json',
        '--metrics=off',
        '--config',
        'auto',
        '/work/project',
        '',
      ].join('\n'));
    } finally {
      rmSync(engine.directory, { recursive: true, force: true });
      rmSync(capture, { force: true });
    }
  });

  it('redacts a token echoed by the scanner', async () => {
    const engine = writeEngine('semgrep', [
      '#!/bin/sh',
      'echo "leak $SEMGREP_APP_TOKEN" >&2',
      'exit 2',
      '',
    ].join('\n'));
    try {
      const result = await executeScan({
        engine: 'semgrep',
        config: 'p/security',
        scanPath: '/work/project',
        env: {
          PATH: engine.directory,
          SEMGREP_APP_TOKEN: 'super-secret-token-value',
        },
      });
      expect(result.ok).toBe(false);
      expect(result.text).not.toContain('super-secret-token-value');
      expect(result.text).toContain('[REDACTED]');
    } finally {
      rmSync(engine.directory, { recursive: true, force: true });
    }
  });

  it('kills a scanner that exceeds the timeout', async () => {
    const engine = writeEngine('semgrep', '#!/bin/sh\nsleep 30\n');
    try {
      const result = await executeScan({
        engine: 'semgrep',
        config: 'auto',
        scanPath: '/work/project',
        env: {
          PATH: `${engine.directory}${path.delimiter}${process.env.PATH ?? ''}`,
          MCP_SAST_TIMEOUT_MS: '1000',
        },
      });
      expect(result.ok).toBe(false);
      expect(result.text).toMatch(/timed out/i);
    } finally {
      rmSync(engine.directory, { recursive: true, force: true });
    }
  }, 10000);

  it('stops a scanner that writes more than the buffer', async () => {
    const engine = writeEngine('semgrep', '#!/bin/sh\nhead -c 4096 /dev/zero | tr \'\\0\' a\n');
    try {
      await expect(runArgv(engine.binary, ['scan'], {
        timeoutMs: 5000,
        maxBuffer: 128,
        env: process.env,
      })).rejects.toThrow(/size limit/);
    } finally {
      rmSync(engine.directory, { recursive: true, force: true });
    }
  });

  it('keeps oversized scanner JSON parseable', () => {
    const payload = JSON.stringify({
      results: [{ check_id: 'a', extra: { message: 'x'.repeat(80) } }, { check_id: 'b', extra: { message: 'y'.repeat(80) } }],
    });
    const bounded = boundScanJson(payload, 120);
    expect(bounded).toBeTruthy();
    const parsed = JSON.parse(bounded ?? '{}') as { results: unknown[]; truncated: boolean };
    expect(parsed.truncated).toBe(true);
    expect(parsed.results.length).toBeLessThan(2);
    expect(JSON.parse(payload).results).toHaveLength(2);
  });

  it('resolves semgrep.exe on Windows', () => {
    const engine = writeEngine('semgrep.exe', '#!/bin/sh\nexit 0\n');
    try {
      const found = resolveAllowlistedBinary(['semgrep'], { PATH: engine.directory }, undefined, 'win32');
      expect(found && path.basename(found)).toBe('semgrep.exe');
      expect(resolveAllowlistedBinary(['semgrep'], { PATH: engine.directory }, undefined, 'linux')).toBeNull();
    } finally {
      rmSync(engine.directory, { recursive: true, force: true });
    }
  });

  it('refuses a binary override whose name is not the engine', async () => {
    const result = await executeScan({
      engine: 'semgrep',
      config: 'auto',
      scanPath: '/work/project',
      env: { PATH: '/nonexistent', MCP_SAST_BIN: '/bin/sh' },
    });
    expect(result.ok).toBe(false);
    expect(result.text).toMatch(/not found on PATH/);
  });
});
