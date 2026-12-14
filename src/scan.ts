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
      return { ok: true, text: capText(stdout) };
    }
    const detail = redactSecrets(output.stderr || stdout || `scanner exited ${output.code}`, env);
    return { ok: false, text: capText(`Error scanning: ${detail.slice(0, 2000)}`) };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'scan failed';
    return { ok: false, text: `Error scanning: ${redactSecrets(message, env)}` };
  }
}
