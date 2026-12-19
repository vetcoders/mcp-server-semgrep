import path from 'node:path';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { resolveAllowlistedBinary, runArgv } from './security/exec.js';
import { capText, commandTimeoutMs, LIMITS } from './security/limits.js';
import { redactSecrets } from './security/redact.js';

const ENGINES = ['semgrep', 'opengrep'] as const;
export type ScannerEngine = (typeof ENGINES)[number];

export function selectEngine(requested: string | undefined, env: NodeJS.ProcessEnv = process.env): ScannerEngine {
  const raw = requested ?? env.MCP_SAST_ENGINE ?? 'semgrep';
  if (!(ENGINES as readonly string[]).includes(raw)) {
    throw new McpError(ErrorCode.InvalidParams, 'engine must be semgrep or opengrep');
  }
  return raw as ScannerEngine;
}

export function boundScanJson(stdout: string, maxChars: number): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.results)) {
    return null;
  }
  const results = record.results;
  let kept = results.length;
  while (kept >= 0) {
    const text = JSON.stringify({
      ...record,
      results: results.slice(0, kept),
      truncated: kept < results.length,
    });
    if (text.length <= maxChars) {
      return text;
    }
    if (kept === 0) {
      return null;
    }
    kept = Math.floor(kept / 2);
  }
  return null;
}

export function buildScanArgs(config: string, scanPath: string): string[] {
  if (config.startsWith('-') || scanPath.startsWith('-')) {
    throw new McpError(ErrorCode.InvalidParams, 'refusing a flag-like scanner argument');
  }
  return ['scan', '--json', '--metrics=off', '--config', config, scanPath];
}

export async function executeScan(input: {
  engine: ScannerEngine;
  config: string;
  scanPath: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ ok: true; text: string } | { ok: false; text: string }> {
  const env = input.env ?? process.env;
  const override = typeof env.MCP_SAST_BIN === 'string' ? env.MCP_SAST_BIN : undefined;
  const bin = resolveAllowlistedBinary([input.engine], env, override);
  if (!bin) {
    return {
      ok: false,
      text: `${input.engine} was not found on PATH. Install that CLI yourself. This server does not install scanners.`,
    };
  }

  const args = buildScanArgs(input.config, input.scanPath);
  console.error(`Executing: ${redactSecrets(`${path.basename(bin)} ${args.join(' ')}`, env)}`);
  try {
    const output = await runArgv(bin, args, {
      timeoutMs: commandTimeoutMs(env),
      maxBuffer: LIMITS.maxStdoutBytes,
      env,
    });
    const stdout = redactSecrets(output.stdout, env);
    if ((output.code === 0 || output.code === 1) && stdout.trim().startsWith('{')) {
      if (stdout.length <= LIMITS.maxResponseChars) {
        return { ok: true, text: stdout };
      }
      const bounded = boundScanJson(stdout, LIMITS.maxResponseChars);
      if (!bounded) {
        return { ok: false, text: 'Error scanning: scanner JSON exceeded the response limit' };
      }
      return { ok: true, text: bounded };
    }
    const detail = redactSecrets(output.stderr || stdout || `scanner exited ${output.code}`, env);
    return { ok: false, text: capText(`Error scanning: ${detail.slice(0, 2000)}`) };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'scan failed';
    return { ok: false, text: `Error scanning: ${redactSecrets(message, env)}` };
  }
}
