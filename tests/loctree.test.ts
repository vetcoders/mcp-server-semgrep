import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { queryBlastRadius } from '../src/loctree/client.js';
import type { CommandResult, CommandRunner } from '../src/loctree/client.js';

function runnerOf(handler: (args: string[]) => CommandResult | Promise<CommandResult>): {
  run: CommandRunner;
  calls: string[][];
} {
  const calls: string[][] = [];
  const run: CommandRunner = async (_bin, args) => {
    calls.push(args);
    return handler(args);
  };
  return { run, calls };
}

describe('queryBlastRadius', () => {
  it('does not call the runner when no binary exists', async () => {
    const { run, calls } = runnerOf(() => ({ stdout: '', stderr: '', code: 0 }));
    const result = await queryBlastRadius({
      target: 'src/app.ts',
      root: '/work',
      resolveBinary: () => null,
      run,
    });
    expect(result.available).toBe(false);
    expect(result.reason).toMatch(/not found/);
    expect(calls).toEqual([]);
  });

  it('parses direct and transitive consumers', async () => {
    const { run, calls } = runnerOf(() => ({
      stdout: JSON.stringify({
        direct_consumers: [{ path: 'src/main.ts' }],
        transitive_consumers: ['src/cli.ts', 'src/web.ts'],
      }),
      stderr: '',
      code: 0,
    }));
    const result = await queryBlastRadius({
      target: 'src/app.ts',
      root: '/work',
      resolveBinary: () => '/usr/bin/loct',
      run,
    });
    expect(calls[0]).toEqual(['impact', 'src/app.ts', '--root', '/work', '--depth', '2', '--json']);
    expect(result.available).toBe(true);
    expect(result.source).toBe('cli');
    expect(result.directDependents).toEqual(['src/main.ts']);
    expect(result.transitiveDependentCount).toBe(2);
  });

  it('reads the agent_context structure shape', async () => {
    const { run } = runnerOf(() => ({
      stdout: JSON.stringify({
        agent_context: { structure: { direct_consumers: ['src/a.ts'], transitive_consumers: 5 } },
      }),
      stderr: '',
      code: 0,
    }));
    const result = await queryBlastRadius({
      target: 'src/app.ts',
      root: '/work',
      resolveBinary: () => '/usr/bin/loct',
      run,
    });
    expect(result.directDependents).toEqual(['src/a.ts']);
    expect(result.transitiveDependentCount).toBe(5);
  });

  it('retries without --json when the flag is rejected', async () => {
    const { run, calls } = runnerOf((args) => {
      if (args.includes('--json')) {
        return { stdout: '', stderr: 'unexpected argument --json', code: 2 };
      }
      return { stdout: 'plain impact text', stderr: '', code: 0 };
    });
    const result = await queryBlastRadius({
      target: 'src/app.ts',
      root: '/work',
      resolveBinary: () => '/usr/bin/loct',
      run,
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toContain('--json');
    expect(result.available).toBe(true);
    expect(result.summary).toContain('plain impact text');
    expect(result.directDependents).toEqual([]);
  });

  it('rejects a flag-like target before invoking the binary', async () => {
    const { run, calls } = runnerOf(() => ({ stdout: '', stderr: '', code: 0 }));
    const result = await queryBlastRadius({
      target: '--help',
      root: '/work',
      resolveBinary: () => '/usr/bin/loct',
      run,
    });
    expect(result.available).toBe(false);
    expect(calls).toEqual([]);
  });

  it('clamps depth and caps long consumer lists', async () => {
    const { run, calls } = runnerOf(() => ({
      stdout: JSON.stringify({ direct_consumers: Array.from({ length: 250 }, (_, index) => `f${index}.ts`) }),
      stderr: '',
      code: 0,
    }));
    const result = await queryBlastRadius({
      target: 'src/app.ts',
      root: '/work',
      depth: 99,
      resolveBinary: () => '/usr/bin/loct',
      run,
    });
    expect(calls[0]).toContain('5');
    expect(result.directDependents).toHaveLength(200);
  });

  it('resolves loct from PATH and reports a timeout', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'loct-bin-'));
    const binary = path.join(directory, 'loct');
    writeFileSync(binary, '#!/bin/sh\nexit 0\n');
    chmodSync(binary, 0o755);
    try {
      const found = await queryBlastRadius({
        target: 'src/app.ts',
        root: '/work',
        env: { PATH: directory },
        run: async () => ({ stdout: '{"direct_consumers":["z.ts"]}', stderr: '', code: 0 }),
      });
      expect(found.directDependents).toEqual(['z.ts']);
      const timedOut = await queryBlastRadius({
        target: 'src/app.ts',
        root: '/work',
        resolveBinary: () => binary,
        run: async () => ({ stdout: '', stderr: 'timeout', code: 124 }),
      });
      expect(timedOut.reason).toMatch(/timed out/);
      const text = await queryBlastRadius({
        target: 'src/app.ts',
        root: '/work',
        resolveBinary: () => binary,
        run: async () => ({ stdout: 'not-json', stderr: '', code: 0 }),
      });
      expect(text.reason).toMatch(/not JSON/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('reads blast radius from the loct MCP stdio server when impact fails', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'loct-mcp-'));
    const binary = path.join(directory, 'loct');
    writeFileSync(binary, [
      '#!/usr/bin/env node',
      'if (process.argv[2] === "impact") { process.stderr.write("no snapshot\\n"); process.exit(1); }',
      'let buf = "";',
      'process.stdin.on("data", (chunk) => {',
      '  buf += chunk.toString();',
      '  let nl = buf.indexOf("\\n");',
      '  while (nl >= 0) {',
      '    const line = buf.slice(0, nl);',
      '    buf = buf.slice(nl + 1);',
      '    nl = buf.indexOf("\\n");',
      '    if (!line.trim()) continue;',
      '    const msg = JSON.parse(line);',
      '    if (msg.method === "initialize") {',
      '      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "loct", version: "0" } } }) + "\\n");',
      '    } else if (msg.method === "tools/list") {',
      '      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "impact" }] } }) + "\\n");',
      '    } else if (msg.method === "tools/call") {',
      '      const body = JSON.stringify({ direct_consumers: ["src/main.ts"], transitive_consumers: 1 });',
      '      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: body }] } }) + "\\n");',
      '    }',
      '  }',
      '});',
      '',
    ].join('\n'));
    chmodSync(binary, 0o755);
    const root = mkdtempSync(path.join(tmpdir(), 'loct-root-'));
    try {
      const result = await queryBlastRadius({
        target: 'src/app.ts',
        root,
        resolveBinary: () => binary,
      });
      expect(result.available).toBe(true);
      expect(result.source).toBe('mcp');
      expect(result.directDependents).toEqual(['src/main.ts']);
      expect(result.transitiveDependentCount).toBe(1);
    } finally {
      rmSync(directory, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  }, 20000);

  it('keeps a UTF-8 consumer path intact across the MCP stdout stream', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'loct-utf8-'));
    const binary = path.join(directory, 'loct');
    writeFileSync(binary, [
      '#!/usr/bin/env node',
      'if (process.argv[2] === "impact") { process.stderr.write("no snapshot\\n"); process.exit(1); }',
      'let buf = "";',
      'process.stdin.on("data", (chunk) => {',
      '  buf += chunk.toString();',
      '  let nl = buf.indexOf("\\n");',
      '  while (nl >= 0) {',
      '    const line = buf.slice(0, nl);',
      '    buf = buf.slice(nl + 1);',
      '    nl = buf.indexOf("\\n");',
      '    if (!line.trim()) continue;',
      '    const msg = JSON.parse(line);',
      '    if (msg.method === "initialize") {',
      '      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "loct", version: "0" } } }) + "\\n");',
      '    } else if (msg.method === "tools/list") {',
      '      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "impact" }] } }) + "\\n");',
      '    } else if (msg.method === "tools/call") {',
      '      const body = JSON.stringify({ direct_consumers: ["src/café.ts"], transitive_consumers: 0 });',
      '      const payload = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: body }] } }) + "\\n";',
      '      const bytes = Buffer.from(payload, "utf8");',
      '      const split = bytes.indexOf(Buffer.from("é", "utf8")) + 1;',
      '      process.stdout.write(bytes.subarray(0, split));',
      '      process.stdout.write(bytes.subarray(split));',
      '    }',
      '  }',
      '});',
      '',
    ].join('\n'));
    chmodSync(binary, 0o755);
    const root = mkdtempSync(path.join(tmpdir(), 'loct-root-'));
    try {
      const result = await queryBlastRadius({
        target: 'src/app.ts',
        root,
        resolveBinary: () => binary,
      });
      expect(result.available).toBe(true);
      expect(result.directDependents).toEqual(['src/café.ts']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  }, 20000);

  it('does not crash when the Loctree MCP child closes stdin', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'loct-epipe-'));
    const binary = path.join(directory, 'loct');
    writeFileSync(binary, [
      '#!/usr/bin/env node',
      'if (process.argv[2] === "impact") { process.stderr.write("no snapshot\\n"); process.exit(1); }',
      'process.stdin.on("data", () => {',
      '  process.stdin.destroy();',
      '});',
      '',
    ].join('\n'));
    chmodSync(binary, 0o755);
    const root = mkdtempSync(path.join(tmpdir(), 'loct-root-'));
    try {
      const result = await queryBlastRadius({
        target: 'src/app.ts',
        root,
        resolveBinary: () => binary,
      });
      expect(result.available).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
      rmSync(root, { recursive: true, force: true });
    }
  }, 20000);

  it('turns a runner failure into an unavailable result', async () => {
    const run: CommandRunner = async () => {
      throw new Error('boom');
    };
    const result = await queryBlastRadius({
      target: 'src/app.ts',
      root: '/work',
      resolveBinary: () => '/usr/bin/loct',
      run,
    });
    expect(result.available).toBe(false);
    expect(result.reason).toContain('boom');
  });
});
