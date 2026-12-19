import { spawn } from 'node:child_process';
import path from 'node:path';
import { resolveAllowlistedBinary, runArgv } from '../security/exec.js';
import { LIMITS } from '../security/limits.js';
import { SERVER_VERSION } from '../version.js';

const BINARIES = ['loct', 'loctree'] as const;
const LIST_CAP = 200;
const SUMMARY_CAP = 500;
const TEXT_CAP = 4000;
const CLI_TIMEOUT_MS = 20_000;
const MCP_TIMEOUT_MS = 15_000;
const IMPACT_TOOLS = new Set(['impact', 'loctree_impact', 'get_impact']);
const CONTROL_CHARACTERS = /[\0\n\r]/;

export interface BlastRadius {
  available: boolean;
  source: 'cli' | 'mcp' | 'none';
  target: string;
  directDependents: string[];
  transitiveDependentCount: number | null;
  summary: string | null;
  reason: string | null;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  code: number;
}

export interface CommandRunner {
  (bin: string, args: string[], opts: { timeoutMs: number; cwd: string }): Promise<CommandResult>;
}

const ABSENT: Omit<BlastRadius, 'target'> = {
  available: false,
  source: 'none',
  directDependents: [],
  transitiveDependentCount: null,
  summary: null,
  reason: 'loctree CLI not found',
};

export function clampImpactDepth(depth: number | undefined): number {
  if (typeof depth !== 'number' || !Number.isInteger(depth)) {
    return 2;
  }
  return Math.min(LIMITS.maxImpactDepth, Math.max(1, depth));
}

export async function queryBlastRadius(input: {
  target: string;
  root: string;
  depth?: number;
  env?: NodeJS.ProcessEnv;
  run?: CommandRunner;
  resolveBinary?: (names: readonly string[]) => string | null;
}): Promise<BlastRadius> {
  const target = input.target;
  const root = input.root;
  if (!isSafePathArg(target) || !isSafePathArg(root) || target.startsWith('-')) {
    return {
      ...ABSENT,
      target: typeof target === 'string' ? target.slice(0, 200) : '',
      reason: 'target or root was rejected',
    };
  }

  const depth = clampImpactDepth(input.depth);
  const env = input.env ?? process.env;
  const resolveBinary = input.resolveBinary ?? ((names: readonly string[]) => {
    const override = typeof env.LOCTREE_BIN === 'string' ? env.LOCTREE_BIN : undefined;
    return resolveAllowlistedBinary(names, env, override);
  });
  const bin = resolveBinary(BINARIES);
  if (!bin) {
    return { ...ABSENT, target };
  }

  const run = input.run ?? defaultRunner(env);
  const args = ['impact', target, '--root', root, '--depth', String(depth), '--json'];
  let first: CommandResult;
  try {
    first = await run(bin, args, { timeoutMs: CLI_TIMEOUT_MS, cwd: root });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'loctree command failed';
    return { ...ABSENT, target, reason: message.slice(0, 300) };
  }

  if (first.code === 0) {
    return fromCliStdout(target, first.stdout);
  }
  if (first.code === 124) {
    return { ...ABSENT, target, reason: 'loctree impact timed out' };
  }

  const combined = `${first.stderr}\n${first.stdout}`;
  if (/unknown|unrecognized|unexpected argument|unexpected flag/i.test(combined)) {
    let second: CommandResult;
    try {
      second = await run(bin, args.slice(0, -1), { timeoutMs: CLI_TIMEOUT_MS, cwd: root });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'loctree command failed';
      return { ...ABSENT, target, reason: message.slice(0, 300) };
    }
    if (second.code === 0) {
      return {
        available: true,
        source: 'cli',
        target,
        directDependents: [],
        transitiveDependentCount: null,
        summary: clip(second.stdout.trim(), TEXT_CAP) || null,
        reason: null,
      };
    }
  }

  if (!input.run) {
    const viaMcp = await queryViaMcp(bin, target, root, depth);
    if (viaMcp) {
      return viaMcp;
    }
  }

  return {
    ...ABSENT,
    target,
    reason: clip(first.stderr || first.stdout || 'loctree impact failed', 300),
  };
}

function isSafePathArg(value: string): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= LIMITS.maxPathLength
    && !CONTROL_CHARACTERS.test(value);
}

function defaultRunner(env: NodeJS.ProcessEnv): CommandRunner {
  return async (bin, args, opts) => {
    try {
      return await runArgv(bin, args, {
        timeoutMs: opts.timeoutMs,
        cwd: opts.cwd,
        maxBuffer: 1_048_576,
        env,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'timeout';
      if (/timed out/i.test(message)) {
        return { stdout: '', stderr: 'timeout', code: 124 };
      }
      throw error;
    }
  };
}

function fromCliStdout(target: string, stdout: string): BlastRadius {
  const parsed = parseImpactPayload(stdout);
  if (!parsed) {
    return {
      available: true,
      source: 'cli',
      target,
      directDependents: [],
      transitiveDependentCount: null,
      summary: clip(stdout.trim(), TEXT_CAP) || null,
      reason: 'impact output was not JSON',
    };
  }
  return {
    available: true,
    source: 'cli',
    target,
    directDependents: parsed.directDependents,
    transitiveDependentCount: parsed.transitiveDependentCount,
    summary: summaryOf(parsed.directDependents.length, parsed.transitiveDependentCount),
    reason: null,
  };
}

function summaryOf(direct: number, transitive: number | null): string {
  const transitiveText = transitive === null ? 'unknown transitive' : `${transitive} transitive`;
  return clip(`${direct} direct, ${transitiveText}`, SUMMARY_CAP);
}

interface ParsedImpact {
  directDependents: string[];
  transitiveDependentCount: number | null;
}

export function parseImpactPayload(stdout: string): ParsedImpact | null {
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
  const structure = nestedStructure(record);
  const directValue = record.direct_consumers ?? record.directConsumers ?? structure?.direct_consumers
    ?? structure?.directConsumers;
  const transitiveValue = record.transitive_consumers ?? record.transitiveConsumers
    ?? structure?.transitive_consumers ?? structure?.transitiveConsumers;
  const directDependents = asPathList(directValue);
  const transitiveDependents = asPathList(transitiveValue);
  const transitiveDependentCount = typeof transitiveValue === 'number' && Number.isFinite(transitiveValue)
    ? transitiveValue
    : Array.isArray(transitiveValue)
      ? transitiveValue.length
      : transitiveDependents.length > 0
        ? transitiveDependents.length
        : null;
  if (directValue === undefined && transitiveValue === undefined) {
    return null;
  }
  return { directDependents, transitiveDependentCount };
}

function nestedStructure(record: Record<string, unknown>): Record<string, unknown> | undefined {
  const agent = record.agent_context;
  if (!agent || typeof agent !== 'object' || Array.isArray(agent)) {
    return undefined;
  }
  const structure = (agent as Record<string, unknown>).structure;
  if (!structure || typeof structure !== 'object' || Array.isArray(structure)) {
    return undefined;
  }
  return structure as Record<string, unknown>;
}

function asPathList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= LIST_CAP) {
      break;
    }
    if (typeof item === 'string' && item.length > 0 && item.length <= LIMITS.maxPathLength) {
      out.push(item);
      continue;
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    const candidate = record.path ?? record.file ?? record.target;
    if (typeof candidate === 'string' && candidate.length > 0 && candidate.length <= LIMITS.maxPathLength) {
      out.push(candidate);
    }
  }
  return out;
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

interface RpcMessage {
  id?: number;
  result?: {
    tools?: Array<{ name?: string }>;
    content?: Array<{ type?: string; text?: string }>;
  };
}

async function queryViaMcp(bin: string, target: string, root: string, depth: number): Promise<BlastRadius | null> {
  return new Promise((resolve) => {
    const child = spawn(bin, ['mcp'], {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: root,
      windowsHide: true,
    });
    let buffer = '';
    let settled = false;
    const pending = new Map<number, (message: RpcMessage) => void>();
    const requestTimers = new Set<ReturnType<typeof setTimeout>>();
    let nextId = 1;
    const finish = (value: BlastRadius | null): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      for (const requestTimer of requestTimers) {
        clearTimeout(requestTimer);
      }
      requestTimers.clear();
      pending.clear();
      child.kill('SIGKILL');
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), MCP_TIMEOUT_MS);
    child.on('error', () => finish(null));
    child.on('close', () => finish(null));
    child.stdin?.on('error', () => finish(null));
    child.stderr?.resume();
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 1_048_576) {
        finish(null);
        return;
      }
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf('\n');
        if (!line.startsWith('{')) {
          continue;
        }
        try {
          const message = JSON.parse(line) as RpcMessage;
          if (typeof message.id === 'number') {
            const callback = pending.get(message.id);
            if (callback) {
              pending.delete(message.id);
              callback(message);
            }
          }
        } catch {
          // Ignore non-JSON log lines from the child.
        }
      }
    });

    const request = (method: string, params: Record<string, unknown>): Promise<RpcMessage> => new Promise(
      (resolveRequest, rejectRequest) => {
        if (settled) {
          rejectRequest(new Error('mcp closed'));
          return;
        }
        const id = nextId;
        nextId += 1;
        const requestTimer = setTimeout(() => {
          pending.delete(id);
          requestTimers.delete(requestTimer);
          rejectRequest(new Error('mcp timeout'));
        }, 10_000);
        requestTimers.add(requestTimer);
        pending.set(id, (message) => {
          clearTimeout(requestTimer);
          requestTimers.delete(requestTimer);
          resolveRequest(message);
        });
        child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      },
    );

    void (async () => {
      try {
        await request('initialize', {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'mcp-server-semgrep', version: SERVER_VERSION },
        });
        child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
        const listed = await request('tools/list', {});
        const tool = listed.result?.tools?.find((entry) => typeof entry.name === 'string' && IMPACT_TOOLS.has(entry.name));
        if (!tool?.name) {
          finish(null);
          return;
        }
        const called = await request('tools/call', {
          name: tool.name,
          arguments: { target, root, depth },
        });
        const text = called.result?.content?.find((item) => item.type === 'text')?.text ?? '';
        const parsed = parseImpactPayload(text);
        if (!parsed) {
          finish(null);
          return;
        }
        finish({
          available: true,
          source: 'mcp',
          target,
          directDependents: parsed.directDependents,
          transitiveDependentCount: parsed.transitiveDependentCount,
          summary: summaryOf(parsed.directDependents.length, parsed.transitiveDependentCount),
          reason: null,
        });
      } catch {
        finish(null);
      }
    })();
  });
}

export function relativeImpactTarget(root: string, absolutePath: string): string {
  const relative = path.relative(root, absolutePath);
  return relative.length === 0 ? absolutePath : relative;
}
