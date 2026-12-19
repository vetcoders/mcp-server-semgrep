import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { dispatchTool, toolNames } from '../src/handlers.js';
import { ALLOWED_ROOTS_ENV } from '../src/security/paths.js';
import { LIMITS } from '../src/security/limits.js';

const previous = {
  roots: process.env[ALLOWED_ROOTS_ENV],
  path: process.env.PATH,
  token: process.env.SEMGREP_APP_TOKEN,
  loctree: process.env.LOCTREE_BIN,
};

afterEach(() => {
  restore('MCP_SERVER_SEMGREP_ALLOWED_ROOTS', previous.roots);
  restore('PATH', previous.path);
  restore('SEMGREP_APP_TOKEN', previous.token);
  restore('LOCTREE_BIN', previous.loctree);
});

function restore(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

function workspace(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'tools-'));
  mkdirSync(path.join(root, 'src'));
  process.env[ALLOWED_ROOTS_ENV] = root;
  process.env.PATH = '/nonexistent';
  delete process.env.LOCTREE_BIN;
  delete process.env.SEMGREP_APP_TOKEN;
  return root;
}

function textOf(result: { content: Array<{ text: string }> }): string {
  return result.content[0]?.text ?? '';
}

describe('dispatchTool', () => {
  it('lists the original tools plus ingest and enrich', () => {
    expect(toolNames()).toEqual([
      'scan_directory',
      'list_rules',
      'analyze_results',
      'create_rule',
      'filter_results',
      'export_results',
      'compare_results',
      'ingest_sarif',
      'enrich_findings',
    ]);
  });

  it('scans with a fake engine inside the allowed root', async () => {
    const root = workspace();
    const binDir = mkdtempSync(path.join(tmpdir(), 'fake-semgrep-'));
    const binary = path.join(binDir, 'semgrep');
    writeFileSync(binary, '#!/bin/sh\necho \'{"results":[]}\'\n', 'utf8');
    chmodSync(binary, 0o755);
    process.env.PATH = binDir;
    try {
      const result = await dispatchTool('scan_directory', {
        path: root,
        config: 'auto',
      });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain('"results"');
      await expect(dispatchTool('scan_directory', { path: 'relative' })).rejects.toThrow(McpError);
      await expect(dispatchTool('scan_directory', {
        path: root,
        config: 'p/../../etc/passwd',
      })).rejects.toThrow(McpError);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(binDir, { recursive: true, force: true });
    }
  });

  it('analyzes, filters, compares, and exports results', async () => {
    const root = workspace();
    const results = path.join(root, 'results.json');
    const older = path.join(root, 'old.json');
    const exported = path.join(root, 'out.txt');
    const payload = {
      results: [
        { check_id: 'keep', path: 'src/a.ts', extra: { severity: 'ERROR', message: 'alpha' } },
        { check_id: 'drop', path: 'src/b.ts', extra: { severity: 'INFO', message: 'beta' } },
      ],
    };
    writeFileSync(results, JSON.stringify(payload));
    writeFileSync(older, JSON.stringify({ results: [payload.results[0]] }));
    try {
      const analysis = JSON.parse(textOf(await dispatchTool('analyze_results', { results_file: results })));
      expect(analysis.total_findings).toBe(2);
      const filtered = JSON.parse(textOf(await dispatchTool('filter_results', {
        results_file: results,
        severity: 'ERROR',
        path_pattern: 'a\\.ts',
      })));
      expect(filtered.results).toHaveLength(1);
      await expect(dispatchTool('filter_results', {
        results_file: results,
        path_pattern: '(a+)+$',
      })).rejects.toThrow(/nested quantifier/);
      const compared = JSON.parse(textOf(await dispatchTool('compare_results', {
        old_results: older,
        new_results: results,
      })));
      expect(compared.summary.added).toBe(1);
      await dispatchTool('export_results', { results_file: results, output_file: exported, format: 'text' });
      expect(readFileSync(exported, 'utf8')).toContain('keep');
      await expect(dispatchTool('export_results', {
        results_file: results,
        output_file: exported,
        format: 'sh',
      })).rejects.toThrow(/format/);
      const huge = path.join(root, 'huge.json');
      writeFileSync(huge, Buffer.alloc(LIMITS.maxReadBytes + 1));
      await expect(dispatchTool('analyze_results', { results_file: huge })).rejects.toThrow(/exceeds/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('writes a quoted rule and ingests SARIF', async () => {
    const root = workspace();
    const rule = path.join(root, 'rule.yaml');
    const sarif = path.join(root, 'out.sarif');
    try {
      await dispatchTool('create_rule', {
        output_path: rule,
        pattern: 'eval(...)\n  - id: pwned',
        language: 'javascript',
        message: 'no\u2028eval',
        severity: 'ERROR',
        id: 'no_eval',
      });
      const yaml = readFileSync(rule, 'utf8');
      expect(yaml).toContain('\\n');
      expect(yaml).toContain('\\u2028');
      writeFileSync(sarif, JSON.stringify({
        version: '2.1.0',
        runs: [{
          tool: { driver: { name: 'semgrep' } },
          results: [{
            ruleId: 'r',
            level: 'error',
            message: { text: 'bad' },
            locations: [{ physicalLocation: { artifactLocation: { uri: 'src/a.ts' }, region: { startLine: 3 } } }],
          }],
        }],
      }));
      const ingested = JSON.parse(textOf(await dispatchTool('ingest_sarif', { results_file: sarif })));
      expect(ingested.findings[0].ruleId).toBe('r');
      await expect(dispatchTool('ingest_sarif', {})).rejects.toThrow(/exactly one/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('enriches without Loctree and rejects a bad language label', async () => {
    const root = workspace();
    try {
      const enriched = JSON.parse(textOf(await dispatchTool('enrich_findings', {
        root,
        findings: [{ path: 'src/a.ts', ruleId: 'demo.rule' }],
        depth: 2,
      })));
      expect(enriched.loctree).toBe('source-available');
      expect(enriched.license).toBe('BUSL-1.1');
      expect(enriched.findings[0].blastRadius.available).toBe(false);
      expect(enriched.findings[0].ruleId).toBe('demo.rule');
      const envelope = path.join(root, 'normalized.json');
      writeFileSync(envelope, JSON.stringify({
        format: 'sarif',
        findings: [
          { path: 'src/a.ts', ruleId: 'one' },
          { path: 'src/a.ts', ruleId: 'two' },
        ],
      }));
      const fromFile = JSON.parse(textOf(await dispatchTool('enrich_findings', {
        root,
        findings_file: envelope,
      })));
      expect(fromFile.findings.map((finding: { ruleId: string }) => finding.ruleId)).toEqual(['one', 'two']);
      const partial = path.join(root, 'partial.json');
      writeFileSync(partial, JSON.stringify({
        truncated: true,
        warnings: ['stopped early'],
        findings: [{ path: 'src/a.ts', ruleId: 'kept' }],
      }));
      const fromPartial = JSON.parse(textOf(await dispatchTool('enrich_findings', {
        root,
        findings_file: partial,
      })));
      expect(fromPartial.truncated).toBe(true);
      expect(fromPartial.warnings).toEqual(['stopped early']);
      expect(fromPartial.findings[0].ruleId).toBe('kept');
      const sarifCompare = path.join(root, 'compare.sarif');
      writeFileSync(sarifCompare, JSON.stringify({ version: '2.1.0', runs: [] }));
      await expect(dispatchTool('compare_results', {
        old_results: sarifCompare,
        new_results: sarifCompare,
      })).rejects.toThrow(/SARIF/);
      const clipped = path.join(root, 'clipped.json');
      writeFileSync(clipped, JSON.stringify({ truncated: true, results: [{ check_id: 'a', path: 'a.ts' }] }));
      await expect(dispatchTool('export_results', {
        results_file: clipped,
        output_file: path.join(root, 'clipped.txt'),
        format: 'text',
      })).rejects.toThrow(/partial scan/);
      const filteredPartial = path.join(root, 'filtered-partial.json');
      writeFileSync(filteredPartial, JSON.stringify({
        truncated: false,
        input_truncated: true,
        results: [{ check_id: 'a', path: 'a.ts' }],
      }));
      await expect(dispatchTool('compare_results', {
        old_results: filteredPartial,
        new_results: filteredPartial,
      })).rejects.toThrow(/partial scan/);
      await expect(dispatchTool('export_results', {
        results_file: filteredPartial,
        output_file: path.join(root, 'filtered-partial.txt'),
        format: 'text',
      })).rejects.toThrow(/partial scan/);
      const ingestedEnvelope = path.join(root, 'ingested.json');
      writeFileSync(ingestedEnvelope, JSON.stringify({
        format: 'sarif',
        findings: [{ path: 'src/a.ts', ruleId: 'one' }],
      }));
      await expect(dispatchTool('compare_results', {
        old_results: ingestedEnvelope,
        new_results: ingestedEnvelope,
      })).rejects.toThrow(/ingest_sarif/);
      const pathless = JSON.parse(textOf(await dispatchTool('enrich_findings', {
        root,
        findings: [{ path: '', ruleId: 'no-path' }],
      })));
      expect(pathless.findings[0].blastRadius.reason).toBe('finding has no path');
      const pathlessFile = path.join(root, 'pathless.json');
      writeFileSync(pathlessFile, JSON.stringify({
        findings: [{ path: '', ruleId: 'no-path' }],
      }));
      const fromPathless = JSON.parse(textOf(await dispatchTool('enrich_findings', {
        root,
        findings_file: pathlessFile,
      })));
      expect(fromPathless.findings[0].blastRadius.reason).toBe('finding has no path');
      const listed = textOf(await dispatchTool('list_rules', { language: 'python' }));
      expect(listed).toContain('python');
      await expect(dispatchTool('list_rules', { language: 'python;id' })).rejects.toThrow(McpError);
      await expect(dispatchTool('missing', {})).rejects.toThrow(/Unknown tool/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
