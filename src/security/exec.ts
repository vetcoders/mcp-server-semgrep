import { execFile } from 'node:child_process';
import { accessSync, constants, lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { redactSecrets } from './redact.js';

const execFileAsync = promisify(execFile);

const UNSAFE_EXTENSIONS = new Set(['.cmd', '.bat', '.com']);

export interface CommandOutput {
  stdout: string;
  stderr: string;
  code: number;
}

interface ExecFileFailure extends Error {
  code?: string | number;
  killed?: boolean;
  signal?: NodeJS.Signals | null;
  stdout?: string | Buffer;
  stderr?: string | Buffer;
}

function textOf(value: string | Buffer | undefined): string {
  if (typeof value === 'string') {
    return value;
  }
  if (Buffer.isBuffer(value)) {
    return value.toString('utf8');
  }
  return '';
}

export function resolveAllowlistedBinary(
  names: readonly string[],
  env: NodeJS.ProcessEnv,
  override?: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const allowed = new Set(names);
  if (typeof override === 'string' && override.length > 0) {
    const resolved = acceptBinary(override, allowed, platform);
    if (resolved) {
      return resolved;
    }
  }
  const directories = (env.PATH ?? '').split(path.delimiter);
  for (const name of names) {
    for (const directory of directories) {
      if (!directory) {
        continue;
      }
      const candidates = platform === 'win32' ? [name, `${name}.exe`] : [name];
      for (const candidate of candidates) {
        const resolved = acceptBinary(path.join(directory, candidate), allowed, platform);
        if (resolved) {
          return resolved;
        }
      }
    }
  }
  return null;
}

function acceptBinary(candidate: string, allowed: ReadonlySet<string>, platform: NodeJS.Platform): string | null {
  if (!path.isAbsolute(candidate)) {
    return null;
  }
  const base = path.basename(candidate);
  const extension = path.extname(base).toLowerCase();
  if (UNSAFE_EXTENSIONS.has(extension)) {
    return null;
  }
  const stem = extension === '.exe' ? base.slice(0, -4) : base;
  if (!allowed.has(stem) || base.includes(path.sep)) {
    return null;
  }
  try {
    const linkStat = lstatSync(candidate);
    if (!linkStat.isFile() && !linkStat.isSymbolicLink()) {
      return null;
    }
    const real = realpathSync(candidate);
    if (!statSync(real).isFile()) {
      return null;
    }
    if (platform !== 'win32') {
      accessSync(real, constants.X_OK);
    }
    return real;
  } catch {
    return null;
  }
}

export async function runArgv(
  bin: string,
  args: readonly string[],
  options: { timeoutMs: number; cwd?: string; maxBuffer: number; env?: NodeJS.ProcessEnv },
): Promise<CommandOutput> {
  for (const arg of args) {
    if (typeof arg !== 'string' || arg.includes('\0')) {
      throw new Error('invalid argv');
    }
  }
  try {
    const { stdout, stderr } = await execFileAsync(bin, [...args], {
      timeout: options.timeoutMs,
      maxBuffer: options.maxBuffer,
      cwd: options.cwd,
      env: options.env,
      shell: false,
      windowsHide: true,
      killSignal: 'SIGKILL',
    });
    return { stdout: textOf(stdout), stderr: textOf(stderr), code: 0 };
  } catch (error) {
    const failure = error as ExecFileFailure;
    if (failure.killed || failure.signal === 'SIGKILL' || failure.signal === 'SIGTERM') {
      throw new Error(`scanner timed out after ${options.timeoutMs}ms`);
    }
    if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw new Error('scanner output exceeded the size limit');
    }
    if (typeof failure.code === 'string') {
      throw new Error(`scanner could not be started (${failure.code})`);
    }
    const code = typeof failure.code === 'number' ? failure.code : 1;
    return {
      stdout: textOf(failure.stdout),
      stderr: textOf(failure.stderr),
      code,
    };
  }
}

export function redactCommandError(error: unknown, env: NodeJS.ProcessEnv): string {
  const message = error instanceof Error ? error.message : 'command failed';
  return redactSecrets(message, env);
}
