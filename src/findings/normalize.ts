import type { CodeFinding, FindingEngine, FindingSeverity, IngestedFindings } from './types.js';
import { IngestError } from './types.js';

const DEFAULT_MAX_BYTES = 5_000_000;
const DEFAULT_MAX_FINDINGS = 2000;
const MAX_FIELD = 4000;

interface IngestLimits {
  maxFindings?: number;
  maxBytes?: number;
}

export function ingestDocument(text: string, limits?: IngestLimits): IngestedFindings {
  const maxBytes = limits?.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxFindings = limits?.maxFindings ?? DEFAULT_MAX_FINDINGS;
  if (text.length > maxBytes) {
    throw new IngestError('too-large', `document exceeds ${maxBytes} characters`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new IngestError('invalid-json', 'document is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new IngestError('unsupported-format', 'document must be a JSON object');
  }

  const record = parsed as Record<string, unknown>;
  if (isSarif(record)) {
    return ingestSarif(record, maxFindings);
  }
  if (Array.isArray(record.results)) {
    return ingestSemgrep(record, maxFindings);
  }
  throw new IngestError('unsupported-format', 'document is neither SARIF 2.1.0 nor Semgrep JSON');
}

function isSarif(record: Record<string, unknown>): boolean {
  const schema = typeof record.$schema === 'string' ? record.$schema.toLowerCase() : '';
  const version = typeof record.version === 'string' ? record.version : '';
  return (schema.includes('sarif') || version.startsWith('2.1')) && Array.isArray(record.runs);
}

function clip(value: string): string {
  return value.length > MAX_FIELD ? value.slice(0, MAX_FIELD) : value;
}

function severityOf(value: unknown): FindingSeverity {
  if (typeof value !== 'string') {
    return 'unknown';
  }
  switch (value.toLowerCase()) {
    case 'error':
      return 'error';
    case 'warning':
      return 'warning';
    case 'info':
      return 'info';
    case 'note':
    case 'none':
      return 'note';
    default:
      return 'unknown';
  }
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function engineFromName(name: unknown, fallback: FindingEngine): FindingEngine {
  if (typeof name !== 'string') {
    return fallback;
  }
  const lower = name.toLowerCase();
  if (lower.includes('opengrep')) {
    return 'opengrep';
  }
  if (lower.includes('semgrep')) {
    return 'semgrep';
  }
  return fallback;
}

function fingerprintFor(ruleId: string, filePath: string, line: number, column: number | null, explicit: unknown): string {
  if (typeof explicit === 'string' && explicit.length > 0) {
    return clip(explicit);
  }
  return clip(`${ruleId}:${filePath}:${line}:${column ?? 0}`);
}

function ingestSemgrep(record: Record<string, unknown>, maxFindings: number): IngestedFindings {
  const warnings: string[] = [];
  const findings: CodeFinding[] = [];
  let truncated = record.truncated === true || record.input_truncated === true;
  const engine = engineFromName(record.engine ?? nestedEngine(record.version), 'semgrep');
  const results = record.results as unknown[];
  for (const entry of results) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      warnings.push('skipped a non-object semgrep result');
      continue;
    }
    if (findings.length >= maxFindings) {
      truncated = true;
      warnings.push(`stopped after ${maxFindings} findings`);
      break;
    }
    const item = entry as Record<string, unknown>;
    const extra = item.extra && typeof item.extra === 'object' && !Array.isArray(item.extra)
      ? item.extra as Record<string, unknown>
      : {};
    const start = item.start && typeof item.start === 'object' && !Array.isArray(item.start)
      ? item.start as Record<string, unknown>
      : {};
    const end = item.end && typeof item.end === 'object' && !Array.isArray(item.end)
      ? item.end as Record<string, unknown>
      : {};
    const ruleId = clip(typeof item.check_id === 'string' ? item.check_id : 'unknown');
    const filePath = clip(typeof item.path === 'string' ? item.path : '');
    const startLine = finiteNumber(start.line) ?? 1;
    const startColumn = finiteNumber(start.col);
    findings.push({
      ruleId,
      message: clip(typeof extra.message === 'string' ? extra.message : ''),
      severity: severityOf(extra.severity),
      engine,
      path: filePath,
      startLine,
      startColumn,
      endLine: finiteNumber(end.line),
      endColumn: finiteNumber(end.col),
      fingerprint: fingerprintFor(ruleId, filePath, startLine, startColumn, extra.fingerprint),
    });
  }
  return { format: 'semgrep-json', engine, findings, truncated, warnings };
}

function nestedEngine(version: unknown): unknown {
  if (!version || typeof version !== 'object' || Array.isArray(version)) {
    return undefined;
  }
  return (version as Record<string, unknown>).engine;
}

function driverOf(run: Record<string, unknown>): Record<string, unknown> | undefined {
  const tool = run.tool && typeof run.tool === 'object' && !Array.isArray(run.tool)
    ? run.tool as Record<string, unknown>
    : undefined;
  const driver = tool?.driver && typeof tool.driver === 'object' && !Array.isArray(tool.driver)
    ? tool.driver as Record<string, unknown>
    : undefined;
  return driver;
}

function defaultRuleLevel(driver: Record<string, unknown> | undefined, ruleId: string): unknown {
  if (!driver || !Array.isArray(driver.rules)) {
    return undefined;
  }
  for (const rule of driver.rules) {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) {
      continue;
    }
    const record = rule as Record<string, unknown>;
    if (record.id !== ruleId) {
      continue;
    }
    const config = record.defaultConfiguration;
    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return undefined;
    }
    return (config as Record<string, unknown>).level;
  }
  return undefined;
}

function ingestSarif(record: Record<string, unknown>, maxFindings: number): IngestedFindings {
  const warnings: string[] = [];
  const findings: CodeFinding[] = [];
  let truncated = false;
  const runs = record.runs as unknown[];
  const engines = new Set<FindingEngine>();

  for (const run of runs) {
    if (!run || typeof run !== 'object' || Array.isArray(run)) {
      warnings.push('skipped a non-object SARIF run');
      continue;
    }
    const runRecord = run as Record<string, unknown>;
    const driver = driverOf(runRecord);
    const runEngine = engineFromName(driver?.name, 'sarif');
    engines.add(runEngine);
    const results = runRecord.results;
    if (!Array.isArray(results)) {
      continue;
    }
    const artifacts = Array.isArray(runRecord.artifacts) ? runRecord.artifacts : [];
    for (const entry of results) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        warnings.push('skipped a non-object SARIF result');
        continue;
      }
      if (findings.length >= maxFindings) {
        truncated = true;
        warnings.push(`stopped after ${maxFindings} findings`);
        break;
      }
      const result = entry as Record<string, unknown>;
      const ruleId = typeof result.ruleId === 'string' ? result.ruleId : 'unknown';
      const level = result.level ?? defaultRuleLevel(driver, ruleId) ?? 'warning';
      findings.push(sarifFinding(result, runEngine, level, artifacts, warnings));
    }
  }

  const engine = engines.size === 1 ? [...engines][0] : 'sarif';
  return { format: 'sarif', engine, findings, truncated, warnings };
}

function artifactUri(
  artifact: Record<string, unknown>,
  artifacts: unknown[],
  warnings: string[],
): string {
  if (typeof artifact.uri === 'string' && artifact.uri.length > 0) {
    return artifact.uri;
  }
  if (artifact.index === undefined) {
    return '';
  }
  const index = artifact.index;
  const referenced = typeof index === 'number' && Number.isInteger(index) && index >= 0
    ? artifacts[index]
    : undefined;
  const location = referenced && typeof referenced === 'object' && !Array.isArray(referenced)
    ? (referenced as Record<string, unknown>).location
    : undefined;
  const uri = location && typeof location === 'object' && !Array.isArray(location)
    ? (location as Record<string, unknown>).uri
    : undefined;
  if (typeof uri === 'string' && uri.length > 0) {
    return uri;
  }
  warnings.push('unresolved SARIF artifact index');
  return '';
}

function sarifFinding(
  entry: Record<string, unknown>,
  engine: FindingEngine,
  level: unknown,
  artifacts: unknown[],
  warnings: string[],
): CodeFinding {
  const ruleId = clip(typeof entry.ruleId === 'string' ? entry.ruleId : 'unknown');
  const messageRecord = entry.message && typeof entry.message === 'object' && !Array.isArray(entry.message)
    ? entry.message as Record<string, unknown>
    : {};
  const message = typeof messageRecord.text === 'string'
    ? messageRecord.text
    : typeof messageRecord.markdown === 'string'
      ? messageRecord.markdown
      : '';
  const locations = Array.isArray(entry.locations) ? entry.locations : [];
  const location = locations[0] && typeof locations[0] === 'object' && !Array.isArray(locations[0])
    ? locations[0] as Record<string, unknown>
    : {};
  const physical = location.physicalLocation && typeof location.physicalLocation === 'object'
    && !Array.isArray(location.physicalLocation)
    ? location.physicalLocation as Record<string, unknown>
    : {};
  const artifact = physical.artifactLocation && typeof physical.artifactLocation === 'object'
    && !Array.isArray(physical.artifactLocation)
    ? physical.artifactLocation as Record<string, unknown>
    : {};
  const region = physical.region && typeof physical.region === 'object' && !Array.isArray(physical.region)
    ? physical.region as Record<string, unknown>
    : {};
  const filePath = clip(artifactUri(artifact, artifacts, warnings));
  const startLine = finiteNumber(region.startLine) ?? 1;
  const startColumn = finiteNumber(region.startColumn);
  const fingerprints = entry.partialFingerprints && typeof entry.partialFingerprints === 'object'
    && !Array.isArray(entry.partialFingerprints)
    ? entry.partialFingerprints as Record<string, unknown>
    : {};
  return {
    ruleId,
    message: clip(message),
    severity: severityOf(level),
    engine,
    path: filePath,
    startLine,
    startColumn,
    endLine: finiteNumber(region.endLine),
    endColumn: finiteNumber(region.endColumn),
    fingerprint: fingerprintFor(ruleId, filePath, startLine, startColumn, fingerprints.primaryLocationLineHash),
  };
}
