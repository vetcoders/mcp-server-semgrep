import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFile, writeFile, mkdir, chmod } from 'fs/promises';
import path from 'path';
import { spawn } from 'child_process';
import {
  collectInputs,
  formatHookDelivery,
  isInsideCwd,
  resolveScanTarget,
  scanChangedFiles,
} from '../agent/hooks/post-edit-scan.mjs';

const hookPath = path.join(process.cwd(), 'agent/hooks/post-edit-scan.mjs');

describe('post-edit-scan helpers', () => {
  it('isInsideCwd rejects paths that escape via ..', () => {
    const cwd = path.join(process.cwd(), 'agent', 'hooks');
    const outside = path.resolve(cwd, '..', '..', '..', 'etc', 'passwd');
    expect(isInsideCwd(outside, cwd)).toBe(false);
    expect(isInsideCwd(path.join(cwd, 'rules.yml'), cwd)).toBe(true);
    expect(isInsideCwd(path.join(cwd, '..cache', 'x.ts'), cwd)).toBe(true);
  });

  it('delivers Claude Code findings as hook JSON and strict findings on stderr', () => {
    const plain = formatHookDelivery('ERROR rule a.ts:1 bad', 0, undefined);
    expect(plain.stdout).toContain('ERROR rule');
    expect(plain.stderr).toBe('');
    const claude = formatHookDelivery('ERROR rule a.ts:1 bad', 0, 'PostToolUse');
    const parsed = JSON.parse(claude.stdout) as {
      hookSpecificOutput: { hookEventName: string; additionalContext: string };
    };
    expect(parsed.hookSpecificOutput.hookEventName).toBe('PostToolUse');
    expect(parsed.hookSpecificOutput.additionalContext).toContain('ERROR rule');
    const strict = formatHookDelivery('ERROR rule a.ts:1 bad', 2, 'PostToolUse');
    expect(strict.stdout).toBe('');
    expect(strict.stderr).toContain('ERROR rule');
    expect(strict.exitCode).toBe(2);
  });

  it('collectInputs reads argv and hook JSON shapes', () => {
    expect(collectInputs({ argv: ['node', 'script', '/tmp/a.ts'] }).files).toEqual(['/tmp/a.ts']);
    const payload = {
      file_path: 'src/a.ts',
      edits: [{ file_path: 'src/b.ts' }],
      tool_input: { file_path: 'src/c.ts' },
    };
    const fromStdin = collectInputs({ argv: ['node', 'script'], stdinData: payload });
    expect(fromStdin.files.sort()).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts']);
  });

  it('resolveScanTarget refuses paths outside cwd', () => {
    const cwd = path.join(process.cwd(), 'agent', 'hooks');
    const { file, note } = resolveScanTarget('../../../../etc/passwd', cwd);
    expect(file).toBeNull();
    expect(note).toMatch(/outside workspace/i);
  });
});

describe('scanChangedFiles', () => {
  it('returns exit code 2 in strict mode when findings exist', async () => {
    const fakeJson = JSON.stringify({
      results: [
        {
          check_id: 'mcp-server-semgrep.child-process-shell',
          path: 'evil.js',
          start: { line: 3 },
          extra: { severity: 'ERROR', message: 'use execFile' },
        },
      ],
    });
    const { exitCode, output, findingCount } = await scanChangedFiles({
      inputs: { files: ['src/index.ts'], source: 'argv' },
      cwd: process.cwd(),
      strict: true,
      engine: '/fake/semgrep',
      loctreeEnabled: false,
      scanRunner: async () => fakeJson,
    });
    expect(findingCount).toBe(1);
    expect(output).toContain('mcp-server-semgrep.child-process-shell');
    expect(exitCode).toBe(2);
  });

  it('redacts a token before truncating a long finding row', async () => {
    const token = 'super-secret-token-value';
    const previous = process.env.SEMGREP_APP_TOKEN;
    process.env.SEMGREP_APP_TOKEN = token;
    const prefix = 'x'.repeat(3980);
    try {
      const { output } = await scanChangedFiles({
        inputs: { files: ['src/index.ts'], source: 'argv' },
        cwd: process.cwd(),
        strict: false,
        engine: '/fake/semgrep',
        loctreeEnabled: false,
        scanRunner: async () => JSON.stringify({
          results: [{
            check_id: 'rule',
            path: 'a.ts',
            start: { line: 1 },
            extra: { severity: 'ERROR', message: `${prefix}${token}` },
          }],
        }),
      });
      expect(output).not.toContain(token);
      expect(output).not.toContain(token.slice(0, 12));
      expect(output).toMatch(/\[R/);
    } finally {
      if (previous === undefined) {
        delete process.env.SEMGREP_APP_TOKEN;
      } else {
        process.env.SEMGREP_APP_TOKEN = previous;
      }
    }
  });

  it('does not scan paths outside cwd via injected runner', async () => {
    const scanned: string[] = [];
    const { output, findingCount } = await scanChangedFiles({
      inputs: { files: [path.resolve('/etc/passwd'), 'package.json'], source: 'argv' },
      cwd: process.cwd(),
      strict: false,
      engine: '/fake/semgrep',
      loctreeEnabled: false,
      scanRunner: async (_engine, file) => {
        scanned.push(file);
        return JSON.stringify({ results: [] });
      },
    });
    expect(scanned).toEqual([path.resolve(process.cwd(), 'package.json')]);
    expect(findingCount).toBe(0);
    expect(output).toMatch(/outside workspace/i);
  });
});

describe('post-edit-scan integration', () => {
  const fakeBinDir = path.join(process.cwd(), 'tests', '.tmp-fake-semgrep');
  const fakeSemgrep = path.join(fakeBinDir, 'semgrep');

  beforeEach(async () => {
    await mkdir(fakeBinDir, { recursive: true });
    const script = `#!/bin/sh
if [ "$1" = "scan" ]; then
  printf '%s' '{"results":[{"check_id":"fake.hook.rule","path":"t.ts","start":{"line":9},"extra":{"severity":"ERROR","message":"hook test"}}]}'
  exit 0
fi
exit 0
`;
    await writeFile(fakeSemgrep, script, { mode: 0o755 });
    await chmod(fakeSemgrep, 0o755);
  });

  afterEach(async () => {
    await import('fs/promises').then((fs) => fs.rm(fakeBinDir, { recursive: true, force: true }));
  });

  it('spawns hook with fake engine and prints check_id', async () => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: `${fakeBinDir}${path.delimiter}${process.env.PATH ?? ''}`,
      MCP_SAST_BIN: fakeSemgrep,
    };
    const proc = spawn(process.execPath, [hookPath, 'README.md'], {
      cwd: process.cwd(),
      env,
    });
    const stdout = await new Promise<string>((resolve, reject) => {
      let buf = '';
      proc.stdout.on('data', (d) => {
        buf += d.toString();
      });
      proc.stderr.on('data', (d) => {
        buf += d.toString();
      });
      proc.on('error', reject);
      proc.on('close', () => resolve(buf));
    });
    expect(stdout).toContain('fake.hook.rule');
  });
});

describe('post-edit-scan source safety', () => {
  it('does not use shell exec or execSync APIs', async () => {
    const source = await readFile(hookPath, 'utf8');
    expect(source).not.toContain('exec(');
    expect(source).not.toContain('execSync');
    expect(source).not.toContain('shell: true');
  });
});