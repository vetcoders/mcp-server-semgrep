import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { ingestDocument } from './findings/normalize.js';
import { IngestError } from './findings/types.js';
import type { CodeFinding } from './findings/types.js';
import { queryBlastRadius, relativeImpactTarget } from './loctree/client.js';
import { executeScan } from './scan.js';
import { safeReadFile, safeWriteFile } from './security/io.js';
import { capText, LIMITS } from './security/limits.js';
import { pathInsideRoot, validateAbsolutePath } from './security/paths.js';
import { redactSecrets } from './security/redact.js';
import { matchBoundedRegex } from './security/regex.js';
import { getSemgrepFindings, parseSemgrepResults } from './security/results.js';
import type { SemgrepFinding, SemgrepResults } from './security/results.js';
import { asRecord, optionalString, parseResultsFile, parseScanArgs, requiredString } from './security/schema.js';
import { ALLOWED_LANGUAGE, ALLOWED_SEVERITY, buildRuleYaml } from './security/yaml.js';

export { SERVER_VERSION } from './version.js';

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
};

function textResult(text: string, isError = false): ToolResult {
  const redacted = redactSecrets(text);
  if (redacted.length <= LIMITS.maxResponseChars) {
    return {
      content: [{ type: 'text', text: redacted }],
      ...(isError ? { isError: true } : {}),
    };
  }
  const trimmed = redacted.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          error: `response exceeded ${LIMITS.maxResponseChars} characters`,
          truncated: true,
        }),
      }],
      isError: true,
    };
  }
  return {
    content: [{ type: 'text', text: capText(redacted) }],
    ...(isError ? { isError: true } : {}),
  };
}

function findingKey(finding: SemgrepFinding): string {
  return `${finding.check_id ?? ''}:${finding.path ?? ''}:${finding.start?.line ?? ''}:${finding.start?.col ?? ''}`;
}

export const toolDefinitions = [
  {
    name: 'scan_directory',
    description: 'Scans a directory with the local semgrep or opengrep CLI. Does not install either engine.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path inside an allowed workspace root' },
        config: { type: 'string', description: 'auto, a registry id such as p/security, or an absolute rule file' },
        engine: { type: 'string', enum: ['semgrep', 'opengrep'], description: 'CLI to execute. Defaults to semgrep.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_rules',
    description: 'Lists well-known Semgrep registry collections. It does not contact the network.',
    inputSchema: {
      type: 'object',
      properties: {
        language: { type: 'string', description: 'Optional language name used only as a label' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'analyze_results',
    description: 'Summarizes a Semgrep JSON results file by severity and rule.',
    inputSchema: {
      type: 'object',
      properties: {
        results_file: { type: 'string', description: 'Absolute path to a JSON results file inside an allowed root' },
      },
      required: ['results_file'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_rule',
    description: 'Writes one Semgrep rule YAML file. Pattern and message are emitted as quoted scalars.',
    inputSchema: {
      type: 'object',
      properties: {
        output_path: { type: 'string' },
        pattern: { type: 'string' },
        language: { type: 'string' },
        message: { type: 'string' },
        severity: { type: 'string', enum: ['ERROR', 'WARNING', 'INFO'] },
        id: { type: 'string' },
      },
      required: ['output_path', 'pattern', 'language', 'message'],
      additionalProperties: false,
    },
  },
  {
    name: 'filter_results',
    description: 'Filters a Semgrep JSON results file. Regular expressions run with a hard time limit.',
    inputSchema: {
      type: 'object',
      properties: {
        results_file: { type: 'string' },
        severity: { type: 'string', enum: ['ERROR', 'WARNING', 'INFO'] },
        rule_id: { type: 'string' },
        path_pattern: { type: 'string' },
        language: { type: 'string' },
        message_pattern: { type: 'string' },
      },
      required: ['results_file'],
      additionalProperties: false,
    },
  },
  {
    name: 'export_results',
    description: 'Writes Semgrep JSON results as json, sarif, or text.',
    inputSchema: {
      type: 'object',
      properties: {
        results_file: { type: 'string' },
        output_file: { type: 'string' },
        format: { type: 'string', enum: ['json', 'sarif', 'text'] },
      },
      required: ['results_file', 'output_file'],
      additionalProperties: false,
    },
  },
  {
    name: 'compare_results',
    description: 'Compares two Semgrep JSON result files (a top-level results array, not SARIF) and reports added, removed, and unchanged findings.',
    inputSchema: {
      type: 'object',
      properties: {
        old_results: { type: 'string' },
        new_results: { type: 'string' },
      },
      required: ['old_results', 'new_results'],
      additionalProperties: false,
    },
  },
  {
    name: 'ingest_sarif',
    description: 'Normalizes SARIF 2.1.0 or Semgrep/OpenGrep JSON into one finding list. Paths in the document are data and are not opened.',
    inputSchema: {
      type: 'object',
      properties: {
        results_file: { type: 'string', description: 'Absolute path to a SARIF or Semgrep JSON file' },
        document: { type: 'string', description: 'Inline JSON document, mutually exclusive with results_file' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'enrich_findings',
    description: 'Attaches Loctree blast radius to findings by running the loct or loctree CLI (or its MCP stdio server) when installed. Loctree is source-available (BUSL-1.1). When it is absent, each finding is returned with available: false.',
    inputSchema: {
      type: 'object',
      properties: {
        root: { type: 'string', description: 'Absolute repository root inside an allowed workspace root' },
        findings_file: { type: 'string', description: 'Absolute path to normalized findings JSON or SARIF/Semgrep JSON' },
        findings: { type: 'array', description: 'Inline findings with at least a path' },
        depth: { type: 'integer', minimum: 1, maximum: 5 },
      },
      required: ['root'],
      additionalProperties: false,
    },
  },
];

export async function dispatchTool(name: string, rawArgs: unknown): Promise<ToolResult> {
  switch (name) {
    case 'scan_directory':
      return handleScanDirectory(rawArgs);
    case 'list_rules':
      return handleListRules(rawArgs);
    case 'analyze_results':
      return handleAnalyzeResults(rawArgs);
    case 'create_rule':
      return handleCreateRule(rawArgs);
    case 'filter_results':
      return handleFilterResults(rawArgs);
    case 'export_results':
      return handleExportResults(rawArgs);
    case 'compare_results':
      return handleCompareResults(rawArgs);
    case 'ingest_sarif':
      return handleIngest(rawArgs);
    case 'enrich_findings':
      return handleEnrich(rawArgs);
    default:
      throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${name}`);
  }
}

async function handleScanDirectory(rawArgs: unknown): Promise<ToolResult> {
  const args = parseScanArgs(rawArgs, process.env);
  const scanPath = validateAbsolutePath(args.path, 'path');
  const config = validateAbsolutePath(args.config, 'config');
  const result = await executeScan({ engine: args.engine, config, scanPath });
  return textResult(result.text, !result.ok);
}

function handleListRules(rawArgs: unknown): ToolResult {
  const args = asRecord(rawArgs ?? {}, 'arguments');
  const language = optionalString(args, 'language', 32);
  if (language !== undefined && !ALLOWED_LANGUAGE.test(language)) {
    throw new McpError(ErrorCode.InvalidParams, 'language contains invalid characters or exceeds allowed format');
  }
  const languageNote = language ? `\n(Filter requested for language: ${language})\n` : '';
  const pro = process.env.SEMGREP_APP_TOKEN
    ? `
Pro rule collections can be selected with an r/ registry id when SEMGREP_APP_TOKEN is set in the server environment. The token is not printed.
`
    : '';
  return textResult(`Available Semgrep registry collections:
${languageNote}
- p/ci
- p/security
- p/performance
- p/best-practices
${pro}
Pass one of these as scan_directory.config. This list is static and is not fetched from the network.`);
}

interface LoadedSemgrep {
  findings: SemgrepFinding[];
  inputTruncated: boolean;
  document: SemgrepResults;
}

function documentIsPartial(document: SemgrepResults): boolean {
  return document.truncated === true || document.input_truncated === true;
}

function loadSemgrep(content: string): LoadedSemgrep {
  const document = parseSemgrepResults(content);
  return {
    findings: getSemgrepFindings(document),
    inputTruncated: documentIsPartial(document),
    document,
  };
}

async function readResults(filePath: string): Promise<LoadedSemgrep> {
  const confined = validateAbsolutePath(filePath, 'results_file');
  const content = await safeReadFile(confined, LIMITS.maxReadBytes);
  return loadSemgrep(content);
}

function assertComparable(loaded: LoadedSemgrep, label: string): void {
  const record = loaded.document as Record<string, unknown>;
  const schema = typeof record.$schema === 'string' ? record.$schema.toLowerCase() : '';
  const version = typeof record.version === 'string' ? record.version : '';
  if ((schema.includes('sarif') || version.startsWith('2.1')) && Array.isArray(record.runs)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${label} is SARIF. compare_results reads Semgrep JSON with a top-level results array.`,
    );
  }
  if (Array.isArray(record.findings) && !Array.isArray(record.results)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${label} is an ingest_sarif findings envelope. compare_results reads Semgrep JSON with a top-level results array.`,
    );
  }
  if (!Array.isArray(record.results)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${label} is not Semgrep JSON. compare_results reads a top-level results array.`,
    );
  }
  if (loaded.inputTruncated) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${label} is a partial scan (truncated: true). compare_results refuses a summary that would hide missing findings.`,
    );
  }
}

async function handleAnalyzeResults(rawArgs: unknown): Promise<ToolResult> {
  const { file } = parseResultsFile(rawArgs);
  const { findings, inputTruncated } = await readResults(file);
  const bySeverity: Record<string, number> = {};
  const byRule: Record<string, number> = {};
  for (const finding of findings) {
    const severity = finding.extra?.severity || 'unknown';
    const rule = finding.check_id || 'unknown';
    bySeverity[severity] = (bySeverity[severity] ?? 0) + 1;
    byRule[rule] = (byRule[rule] ?? 0) + 1;
  }
  return textResult(JSON.stringify({
    total_findings: findings.length,
    input_truncated: inputTruncated,
    by_severity: bySeverity,
    by_rule: byRule,
  }, null, 2));
}

async function handleCreateRule(rawArgs: unknown): Promise<ToolResult> {
  const args = asRecord(rawArgs ?? {}, 'arguments');
  const outputPath = validateAbsolutePath(requiredString(args, 'output_path', LIMITS.maxPathLength), 'output_path');
  const yaml = buildRuleYaml({
    id: optionalString(args, 'id', 128) ?? 'custom_rule',
    pattern: requiredString(args, 'pattern', LIMITS.maxPatternLength),
    language: requiredString(args, 'language', 32),
    message: requiredString(args, 'message', LIMITS.maxMessageLength),
    severity: optionalString(args, 'severity', 16) ?? 'WARNING',
  });
  await safeWriteFile(outputPath, yaml);
  return textResult(`Rule successfully created at ${outputPath}`);
}

async function handleFilterResults(rawArgs: unknown): Promise<ToolResult> {
  const { args, file } = parseResultsFile(rawArgs);
  const loaded = await readResults(file);
  let findings = loaded.findings;
  const severity = optionalString(args, 'severity', 16);
  if (severity !== undefined) {
    const upper = severity.toUpperCase();
    if (!ALLOWED_SEVERITY.has(upper)) {
      throw new McpError(ErrorCode.InvalidParams, 'severity must be one of: ERROR, WARNING, INFO');
    }
    findings = findings.filter((finding) => {
      const value = finding.extra?.severity;
      return typeof value === 'string' && value.toUpperCase() === upper;
    });
  }
  const ruleId = optionalString(args, 'rule_id', LIMITS.maxRuleIdLength);
  if (ruleId !== undefined) {
    if (/[\0\n\r]/.test(ruleId)) {
      throw new McpError(ErrorCode.InvalidParams, 'rule_id contains control characters');
    }
    findings = findings.filter((finding) => finding.check_id === ruleId);
  }
  const language = optionalString(args, 'language', 32);
  if (language !== undefined) {
    if (!ALLOWED_LANGUAGE.test(language)) {
      throw new McpError(ErrorCode.InvalidParams, 'language contains invalid characters or exceeds allowed format');
    }
    findings = findings.filter((finding) => finding.extra?.metadata?.language === language);
  }
  findings = await filterByPattern(findings, optionalString(args, 'path_pattern', LIMITS.maxRegexLength), 'path_pattern', (finding) => finding.path ?? '');
  findings = await filterByPattern(findings, optionalString(args, 'message_pattern', LIMITS.maxRegexLength), 'message_pattern', (finding) => finding.extra?.message ?? '');
  const truncated = findings.length > LIMITS.maxReturnedFindings;
  return textResult(JSON.stringify({
    results: findings.slice(0, LIMITS.maxReturnedFindings),
    truncated,
    input_truncated: loaded.inputTruncated,
  }, null, 2));
}

async function filterByPattern(
  findings: SemgrepFinding[],
  pattern: string | undefined,
  paramName: string,
  read: (finding: SemgrepFinding) => string,
): Promise<SemgrepFinding[]> {
  if (pattern === undefined || pattern.length === 0) {
    return findings;
  }
  const samples = findings.map(read);
  const matches: boolean[] = [];
  for (let offset = 0; offset < samples.length; offset += LIMITS.maxRegexSamples) {
    const batch = samples.slice(offset, offset + LIMITS.maxRegexSamples);
    const batchMatches = await matchBoundedRegex(pattern, batch, paramName);
    matches.push(...batchMatches);
  }
  return findings.filter((_, index) => matches[index] === true);
}

async function handleExportResults(rawArgs: unknown): Promise<ToolResult> {
  const args = asRecord(rawArgs ?? {}, 'arguments');
  const resultsFile = validateAbsolutePath(requiredString(args, 'results_file', LIMITS.maxPathLength), 'results_file');
  const outputFile = validateAbsolutePath(requiredString(args, 'output_file', LIMITS.maxPathLength), 'output_file');
  const format = optionalString(args, 'format', 16) ?? 'text';
  if (format !== 'json' && format !== 'sarif' && format !== 'text') {
    throw new McpError(ErrorCode.InvalidParams, 'format must be json, sarif, or text');
  }
  const content = await safeReadFile(resultsFile, LIMITS.maxReadBytes);
  const loaded = loadSemgrep(content);
  const { document: results, findings } = loaded;
  if (loaded.inputTruncated && format !== 'json') {
    throw new McpError(
      ErrorCode.InvalidParams,
      'refusing to export a partial scan as sarif or text. Export json to keep truncated: true.',
    );
  }
  if (findings.length > LIMITS.maxFindings) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `refusing to export ${findings.length} findings; the limit is ${LIMITS.maxFindings}`,
    );
  }
  let output = '';
  if (format === 'json') {
    output = JSON.stringify({ ...results, results: findings }, null, 2);
  } else if (format === 'sarif') {
    output = JSON.stringify(toSarif(findings), null, 2);
  } else {
    output = findings.map((finding) => (
      `[${finding.extra?.severity ?? 'unknown'}] ${finding.check_id ?? ''}\n` +
      `File: ${finding.path ?? ''}\n` +
      `Lines: ${finding.start?.line ?? ''}-${finding.end?.line ?? ''}\n` +
      `Message: ${finding.extra?.message ?? ''}\n` +
      '-------------------'
    )).join('\n');
  }
  await safeWriteFile(outputFile, output);
  return textResult(`Results successfully exported to ${outputFile}`);
}

function sarifLevel(severity: unknown): 'error' | 'warning' | 'note' {
  const label = typeof severity === 'string' ? severity.toUpperCase() : '';
  switch (label) {
    case 'ERROR':
      return 'error';
    case 'INFO':
      return 'note';
    default:
      return 'warning';
  }
}

function toSarif(findings: SemgrepFinding[]): Record<string, unknown> {
  return {
    $schema: 'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'semgrep',
          rules: findings.map((finding) => ({
            id: finding.check_id ?? 'unknown',
            name: finding.check_id ?? 'unknown',
            shortDescription: { text: finding.extra?.message ?? '' },
            defaultConfiguration: {
              level: finding.extra?.severity === 'ERROR' ? 'error' : 'warning',
            },
          })),
        },
      },
      results: findings.map((finding) => ({
        ruleId: finding.check_id ?? 'unknown',
        level: sarifLevel(finding.extra?.severity),
        message: { text: finding.extra?.message ?? '' },
        locations: [{
          physicalLocation: {
            artifactLocation: { uri: finding.path ?? '' },
            region: {
              startLine: finding.start?.line,
              startColumn: finding.start?.col,
              endLine: finding.end?.line,
              endColumn: finding.end?.col,
            },
          },
        }],
      })),
    }],
  };
}

async function handleCompareResults(rawArgs: unknown): Promise<ToolResult> {
  const args = asRecord(rawArgs ?? {}, 'arguments');
  const oldFile = validateAbsolutePath(requiredString(args, 'old_results', LIMITS.maxPathLength), 'old_results');
  const newFile = validateAbsolutePath(requiredString(args, 'new_results', LIMITS.maxPathLength), 'new_results');
  const [oldContent, newContent] = await Promise.all([
    safeReadFile(oldFile, LIMITS.maxReadBytes),
    safeReadFile(newFile, LIMITS.maxReadBytes),
  ]);
  const oldLoaded = loadSemgrep(oldContent);
  const newLoaded = loadSemgrep(newContent);
  assertComparable(oldLoaded, 'old_results');
  assertComparable(newLoaded, 'new_results');
  const oldFindings = oldLoaded.findings;
  const newFindings = newLoaded.findings;
  const oldKeys = new Set(oldFindings.map(findingKey));
  const newKeys = new Set(newFindings.map(findingKey));
  const added = newFindings.filter((finding) => !oldKeys.has(findingKey(finding)));
  const removed = oldFindings.filter((finding) => !newKeys.has(findingKey(finding)));
  const unchanged = newFindings.filter((finding) => oldKeys.has(findingKey(finding)));
  const cap = LIMITS.maxReturnedFindings;
  return textResult(JSON.stringify({
    summary: {
      old_findings: oldFindings.length,
      new_findings: newFindings.length,
      added: added.length,
      removed: removed.length,
      unchanged: unchanged.length,
    },
    truncated: added.length > cap || removed.length > cap || unchanged.length > cap,
    details: {
      added: added.slice(0, cap),
      removed: removed.slice(0, cap),
      unchanged: unchanged.slice(0, cap),
    },
  }, null, 2));
}

async function handleIngest(rawArgs: unknown): Promise<ToolResult> {
  const args = asRecord(rawArgs ?? {}, 'arguments');
  const file = optionalString(args, 'results_file', LIMITS.maxPathLength);
  const document = optionalString(args, 'document', LIMITS.maxInlineDocumentChars);
  if ((file && document) || (!file && !document)) {
    throw new McpError(ErrorCode.InvalidParams, 'provide exactly one of results_file or document');
  }
  const text = file
    ? await safeReadFile(validateAbsolutePath(file, 'results_file'), LIMITS.maxReadBytes)
    : document ?? '';
  try {
    return textResult(JSON.stringify(ingestDocument(text), null, 2));
  } catch (error) {
    if (error instanceof IngestError) {
      throw new McpError(ErrorCode.InvalidParams, error.message);
    }
    throw error;
  }
}

async function handleEnrich(rawArgs: unknown): Promise<ToolResult> {
  const args = asRecord(rawArgs ?? {}, 'arguments');
  const root = validateAbsolutePath(requiredString(args, 'root', LIMITS.maxPathLength), 'root');
  const findingsFile = optionalString(args, 'findings_file', LIMITS.maxPathLength);
  const inline = args.findings;
  if ((findingsFile && inline !== undefined) || (!findingsFile && inline === undefined)) {
    throw new McpError(ErrorCode.InvalidParams, 'provide exactly one of findings or findings_file');
  }
  const depth = parseDepth(args.depth);
  const loaded = findingsFile
    ? await findingsFromFile(findingsFile)
    : { findings: inlineFindings(inline), inputTruncated: false, warnings: [] as string[] };
  const findings = loaded.findings;
  const cache = new Map<string, Awaited<ReturnType<typeof queryBlastRadius>>>();
  let unavailableReason: string | null = null;
  const enriched = [];
  for (const finding of findings) {
    if (finding.path.trim().length === 0) {
      enriched.push({
        ...finding,
        blastRadius: {
          available: false,
          source: 'none',
          target: '',
          directDependents: [],
          transitiveDependentCount: null,
          summary: null,
          reason: 'finding has no path',
        },
      });
      continue;
    }
    const absolute = pathInsideRoot(root, finding.path);
    const relative = relativeImpactTarget(root, absolute);
    let blastRadius = cache.get(absolute);
    if (!blastRadius) {
      if (cache.size >= LIMITS.maxImpactFiles) {
        throw new McpError(
          ErrorCode.InvalidParams,
          `at most ${LIMITS.maxImpactFiles} distinct files can be enriched`,
        );
      }
      if (unavailableReason) {
        blastRadius = {
          available: false,
          source: 'none',
          target: relative,
          directDependents: [],
          transitiveDependentCount: null,
          summary: null,
          reason: unavailableReason,
        };
      } else {
        blastRadius = await queryBlastRadius({ target: relative, root, depth });
        if (!blastRadius.available && blastRadius.reason === 'loctree CLI not found') {
          unavailableReason = blastRadius.reason;
        }
      }
      cache.set(absolute, blastRadius);
    }
    enriched.push({ ...finding, path: relative, blastRadius });
  }
  return textResult(JSON.stringify({
    root,
    loctree: 'source-available',
    license: 'BUSL-1.1',
    truncated: loaded.inputTruncated,
    warnings: loaded.warnings,
    findings: enriched,
  }, null, 2));
}

function parseDepth(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new McpError(ErrorCode.InvalidParams, 'depth must be an integer from 1 to 5');
  }
  if (value < 1 || value > LIMITS.maxImpactDepth) {
    throw new McpError(ErrorCode.InvalidParams, 'depth must be an integer from 1 to 5');
  }
  return value;
}

type EnrichableFinding = Record<string, unknown> & { path: string };

interface LoadedEnrichment {
  findings: EnrichableFinding[];
  inputTruncated: boolean;
  warnings: string[];
}

async function findingsFromFile(file: string): Promise<LoadedEnrichment> {
  const text = await safeReadFile(validateAbsolutePath(file, 'findings_file'), LIMITS.maxReadBytes);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new McpError(ErrorCode.InvalidParams, 'findings file is not JSON');
  }
  const normalized = normalizedFindings(parsed);
  if (normalized) {
    const record = parsed as Record<string, unknown>;
    const warnings = Array.isArray(record.warnings)
      ? record.warnings.filter((item): item is string => typeof item === 'string').slice(0, 50)
      : [];
    return {
      findings: normalized,
      inputTruncated: record.truncated === true || record.input_truncated === true,
      warnings,
    };
  }
  try {
    const ingested = ingestDocument(text);
    return {
      findings: ingested.findings.map((finding: CodeFinding) => ({ ...finding })),
      inputTruncated: ingested.truncated,
      warnings: ingested.warnings,
    };
  } catch (error) {
    if (error instanceof IngestError) {
      throw new McpError(ErrorCode.InvalidParams, error.message);
    }
    throw error;
  }
}

function normalizedFindings(parsed: unknown): EnrichableFinding[] | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const findings = (parsed as Record<string, unknown>).findings;
  if (!Array.isArray(findings)) {
    return null;
  }
  return coerceFindings(findings, 'findings');
}

function inlineFindings(value: unknown): EnrichableFinding[] {
  if (!Array.isArray(value)) {
    throw new McpError(ErrorCode.InvalidParams, `findings must be an array of at most ${LIMITS.maxFindings} objects`);
  }
  return coerceFindings(value, 'findings');
}

function coerceFindings(value: unknown[], label: string): EnrichableFinding[] {
  if (value.length > LIMITS.maxFindings) {
    throw new McpError(ErrorCode.InvalidParams, `${label} must contain at most ${LIMITS.maxFindings} objects`);
  }
  return value.map((entry) => {
    const record = asRecord(entry, 'finding');
    return { ...record, path: findingPath(record) };
  });
}

function findingPath(record: Record<string, unknown>): string {
  const value = record.path;
  if (typeof value !== 'string' || value.length > LIMITS.maxPathLength) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `path must be a string up to ${LIMITS.maxPathLength} characters`,
    );
  }
  return value;
}

export function toolNames(): string[] {
  return toolDefinitions.map((tool) => tool.name);
}
