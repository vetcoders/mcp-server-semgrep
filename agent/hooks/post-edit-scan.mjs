#!/usr/bin/env node
/**
 * Post-edit SAST hook: scan changed files with local opengrep/semgrep.
 * Opt-in only; default exit 0 (surface findings, do not block).
 */
import { execFile } from 'node:child_process';
import { accessSync, constants, realpathSync } from 'node:fs';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RULES_PATH = path.join(__dirname, 'rules.yml');

const MAX_FINDINGS = 50;
const MAX_OUTPUT_CHARS = 100_000;
const SCAN_TIMEOUT_MS = 30_000;
const SCAN_MAX_BUFFER = 2_000_000;
const LOCT_TIMEOUT_MS = 15_000;
const MAX_LOCT_FILES = 10;

/**
 * @param {string} absPath
 * @param {string} [cwd]
 */
export function isInsideCwd(absPath, cwd = process.cwd()) {
  const resolved = path.resolve(absPath);
  const root = path.resolve(cwd);
  const rel = path.relative(root, resolved);
  if (rel === '') {
    return true;
  }
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return false;
  }
  return true;
}

/**
 * @param {unknown} payload
 * @param {string[]} out
 */
function extractPathsFromPayload(payload, out) {
  if (payload == null) {
    return;
  }
  if (typeof payload === 'string') {
    out.push(payload);
    return;
  }
  if (Array.isArray(payload)) {
    for (const item of payload) {
      extractPathsFromPayload(item, out);
    }
    return;
  }
  if (typeof payload !== 'object') {
    return;
  }
  const obj = /** @type {Record<string, unknown>} */ (payload);
  for (const key of ['file_path', 'filePath', 'path']) {
    if (typeof obj[key] === 'string') {
      out.push(obj[key]);
    }
  }
  if (obj.tool_input && typeof obj.tool_input === 'object') {
    extractPathsFromPayload(obj.tool_input, out);
  }
  if (Array.isArray(obj.edits)) {
    for (const edit of obj.edits) {
      extractPathsFromPayload(edit, out);
    }
  }
}

/**
 * @param {{ argv?: string[]; stdinData?: unknown }} input
 */
export function collectInputs({ argv = process.argv, stdinData = undefined } = {}) {
  const args = argv.slice(2).filter((a) => a.length > 0);
  if (args.length > 0) {
    return { files: args, source: 'argv' };
  }
  if (stdinData !== undefined && stdinData !== null) {
    const files = [];
    extractPathsFromPayload(stdinData, files);
    const unique = [...new Set(files)];
    return { files: unique, source: unique.length ? 'stdin' : 'stdin-empty' };
  }
  return { files: [], source: 'none' };
}

/**
 * @param {string} text
 */
function redactSecrets(text) {
  const token = process.env.SEMGREP_APP_TOKEN;
  if (typeof token === 'string' && token.length >= 8) {
    return text.split(token).join('[REDACTED]');
  }
  return text;
}

/**
 * @param {string} line
 * @param {string[]} lines
 * @param {{ count: number }} state
 */
function appendLine(line, lines, state) {
  const next = redactSecrets(line);
  const joined = lines.join('\n');
  if (joined.length + next.length + 1 > MAX_OUTPUT_CHARS) {
    return false;
  }
  lines.push(next);
  state.count += 1;
  return true;
}

/**
 * @param {string} basename
 */
function isBlockedShim(candidate) {
  const lower = candidate.toLowerCase();
  return lower.endsWith('.cmd') || lower.endsWith('.bat') || lower.endsWith('.com');
}

function engineStem(basename) {
  const lower = basename.toLowerCase();
  return lower.endsWith('.exe') ? lower.slice(0, -4) : lower;
}

function findExecutableOnPath(basename) {
  const pathEnv = process.env.PATH ?? '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  const names = process.platform === 'win32' ? [basename, `${basename}.exe`] : [basename];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isBlockedShim(candidate)) {
        continue;
      }
      try {
        accessSync(candidate, constants.X_OK);
        return candidate;
      } catch {
        // continue
      }
    }
  }
  return null;
}

function resolveEngine() {
  const override = process.env.MCP_SAST_BIN;
  if (override) {
    if (!path.isAbsolute(override) || isBlockedShim(override)) {
      return null;
    }
    const stem = engineStem(path.basename(override));
    if (stem !== 'opengrep' && stem !== 'semgrep') {
      return null;
    }
    try {
      accessSync(override, constants.X_OK);
      return override;
    } catch {
      return null;
    }
  }
  return findExecutableOnPath('opengrep') ?? findExecutableOnPath('semgrep');
}

function findLoctreeBinary() {
  return findExecutableOnPath('loct') ?? findExecutableOnPath('loctree');
}

/**
 * @param {string} cwd
 * @param {string} filePath
 * @returns {{ file: string | null; note?: string }}
 */
export function resolveScanTarget(filePath, cwd = process.cwd()) {
  const resolved = path.resolve(cwd, filePath);
  if (!isInsideCwd(resolved, cwd)) {
    return { file: null, note: `Skipping path outside workspace: ${filePath}` };
  }
  if (path.basename(resolved).startsWith('-') || resolved.startsWith('-')) {
    return { file: null, note: `Skipping suspicious path (leading dash): ${filePath}` };
  }
  try {
    const real = realpathSync.native(resolved);
    if (!isInsideCwd(real, cwd)) {
      return { file: null, note: `Skipping symlink escaping workspace: ${filePath}` };
    }
    return { file: real };
  } catch {
    return { file: resolved };
  }
}

/**
 * @param {unknown} parsed
 * @returns {string[]}
 */
function directConsumersFromLoctJson(parsed) {
  const paths = [];
  if (!parsed || typeof parsed !== 'object') {
    return paths;
  }
  const o = /** @type {Record<string, unknown>} */ (parsed);
  const candidates = [
    o.direct_consumers,
    o.directConsumers,
    o.consumers,
    o.direct,
  ];
  for (const c of candidates) {
    if (Array.isArray(c)) {
      for (const item of c) {
        if (typeof item === 'string') {
          paths.push(item);
        } else if (item && typeof item === 'object' && typeof item.path === 'string') {
          paths.push(item.path);
        }
      }
    }
  }
  if (o.impact && typeof o.impact === 'object') {
    const impact = /** @type {Record<string, unknown>} */ (o.impact);
    if (Array.isArray(impact.direct)) {
      for (const item of impact.direct) {
        if (typeof item === 'string') {
          paths.push(item);
        } else if (item && typeof item === 'object' && typeof item.path === 'string') {
          paths.push(item.path);
        }
      }
    }
  }
  return paths;
}

/**
 * @param {string} engine
 * @param {string} file
 * @param {string} rulesPath
 * @param {(cmd: string, args: string[], opts: object) => Promise<{ stdout: string }>} runExec
 */
async function runSemgrepScan(engine, file, rulesPath, runExec) {
  const args = [
    'scan',
    '--quiet',
    '--metrics=off',
    '--json',
    '--config',
    rulesPath,
    file,
  ];
  const { stdout } = await runExec(engine, args, {
    timeout: SCAN_TIMEOUT_MS,
    maxBuffer: SCAN_MAX_BUFFER,
    killSignal: 'SIGKILL',
    shell: false,
  });
  return stdout;
}

/**
 * @param {string} stdout
 * @returns {Array<{ severity: string; check_id: string; path: string; line: number; message: string }>}
 */
function parseSemgrepResults(stdout) {
  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    return [];
  }
  const results = Array.isArray(data?.results) ? data.results : [];
  return results.map((r) => {
    const extra = r?.extra ?? {};
    return {
      severity: String(extra.severity ?? r?.severity ?? 'UNKNOWN'),
      check_id: String(r?.check_id ?? 'unknown'),
      path: String(r?.path ?? ''),
      line: Number(r?.start?.line ?? 0),
      message: String(extra.message ?? r?.message ?? ''),
    };
  });
}

/**
 * @param {object} [options]
 * @param {{ files: string[]; source: string }} [options.inputs]
 * @param {string} [options.cwd]
 * @param {boolean} [options.strict]
 * @param {string} [options.rulesPath]
 * @param {(engine: string, file: string) => Promise<string>} [options.scanRunner]
 * @param {string} [options.engine]
 * @param {boolean} [options.loctreeEnabled]
 */
export async function scanChangedFiles(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const strict =
    options.strict ??
    (process.env.SECURITY_HOOK_STRICT === '1' || process.env.SECURITY_HOOK_STRICT === 'true');
  const rulesPath = options.rulesPath ?? RULES_PATH;
  const inputs = options.inputs ?? collectInputs({ argv: process.argv, stdinData: undefined });

  const lines = [];
  const lineState = { count: 0 };
  let findingCount = 0;

  const defaultRunExec = async (cmd, args, opts) => execFileAsync(cmd, args, opts);

  const scanRunner =
    options.scanRunner ??
    (async (engine, file) => {
      const stdout = await runSemgrepScan(engine, file, rulesPath, defaultRunExec);
      return stdout;
    });

  if (inputs.source === 'none' || (inputs.files.length === 0 && inputs.source !== 'argv')) {
    if (inputs.source === 'none') {
      appendLine('post-edit-scan: no file paths in argv or stdin; nothing to scan.', lines, lineState);
      return { exitCode: 0, output: lines.join('\n') };
    }
  }

  const engine = options.engine ?? resolveEngine();
  if (!engine) {
    appendLine('post-edit-scan: no opengrep/semgrep scanner found on PATH.', lines, lineState);
    return { exitCode: 0, output: lines.join('\n') };
  }

  const scanTargets = [];
  for (const raw of inputs.files) {
    const { file, note } = resolveScanTarget(raw, cwd);
    if (note) {
      appendLine(note, lines, lineState);
    }
    if (file) {
      scanTargets.push(file);
    }
  }

  const distinctFiles = [...new Set(scanTargets)];

  for (const file of distinctFiles) {
    if (file.startsWith('-')) {
      appendLine(`Skipping suspicious scan target (leading dash): ${file}`, lines, lineState);
      continue;
    }
    try {
      const stdout = await scanRunner(engine, file);
      const findings = parseSemgrepResults(stdout);
      for (const f of findings) {
        if (findingCount >= MAX_FINDINGS) {
          appendLine('(additional findings omitted; limit 50)', lines, lineState);
          break;
        }
        let row = redactSecrets(`${f.severity} ${f.check_id} ${f.path}:${f.line} ${f.message}`.trim());
        if (row.length > 4000) {
          row = `${row.slice(0, 4000)}…`;
        }
        if (!appendLine(row, lines, lineState)) {
          appendLine('(additional findings omitted; output limit)', lines, lineState);
          findingCount += 1;
          break;
        }
        findingCount += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLine(`Scan failed for ${file}: ${msg}`, lines, lineState);
    }
  }

  const loctreeBin = options.loctreeEnabled === false ? null : findLoctreeBinary();
  if (loctreeBin && distinctFiles.length > 0) {
    const forLoct = distinctFiles.slice(0, MAX_LOCT_FILES);
    for (const absFile of forLoct) {
      const rel = path.relative(cwd, absFile) || absFile;
      try {
        const { stdout } = await execFileAsync(
          loctreeBin,
          ['impact', rel, '--root', cwd, '--depth', '2', '--json'],
          { timeout: LOCT_TIMEOUT_MS, shell: false, cwd },
        );
        const consumers = directConsumersFromLoctJson(JSON.parse(stdout));
        if (consumers.length) {
          for (const p of consumers) {
            if (!appendLine(`blast-radius ${absFile}: ${p}`, lines, lineState)) {
              break;
            }
          }
        }
      } catch {
        appendLine(`blast-radius unavailable for ${rel}`, lines, lineState);
      }
    }
  }

  const output = lines.join('\n');
  const exitCode = strict && findingCount > 0 ? 2 : 0;
  return { exitCode, output, findingCount };
}

/**
 * Claude Code reads PostToolUse stdout only as hookSpecificOutput JSON.
 * Exit 2 delivers stderr, not stdout. A direct CLI run stays plain text.
 * @param {string} output
 * @param {number} exitCode
 * @param {string | undefined} hookEventName
 * @returns {{ stdout: string; stderr: string; exitCode: number }}
 */
export function formatHookDelivery(output, exitCode, hookEventName) {
  const text = redactSecrets(output);
  const body = text.length === 0 || text.endsWith('\n') ? text : `${text}\n`;
  if (exitCode === 2) {
    return { stdout: '', stderr: body, exitCode };
  }
  if (hookEventName === 'PostToolUse') {
    return {
      stdout: `${JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          additionalContext: body,
        },
      })}\n`,
      stderr: '',
      exitCode,
    };
  }
  return { stdout: body, stderr: '', exitCode };
}

/**
 * @param {unknown} stdinData
 * @returns {string | undefined}
 */
function hookEventNameOf(stdinData) {
  if (!stdinData || typeof stdinData !== 'object' || Array.isArray(stdinData)) {
    return undefined;
  }
  const name = /** @type {Record<string, unknown>} */ (stdinData).hook_event_name;
  return typeof name === 'string' ? name : undefined;
}

async function readStdinJson() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function main() {
  const argvFiles = process.argv.slice(2).filter(Boolean);
  let stdinData = undefined;
  if (argvFiles.length === 0) {
    stdinData = await readStdinJson();
  }
  const inputs = collectInputs({ argv: process.argv, stdinData });
  const { exitCode, output } = await scanChangedFiles({ inputs });
  const delivery = formatHookDelivery(output, exitCode, hookEventNameOf(stdinData));
  if (delivery.stdout) {
    process.stdout.write(delivery.stdout);
  }
  if (delivery.stderr) {
    process.stderr.write(delivery.stderr);
  }
  process.exitCode = delivery.exitCode;
}

const entry = process.argv[1];
const isMain =
  entry &&
  (import.meta.url === pathToFileURL(path.resolve(entry)).href ||
    fileURLToPath(import.meta.url) === path.resolve(entry));

if (isMain) {
  main().catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(redactSecrets(msg) + '\n');
    process.exitCode = 1;
  });
}