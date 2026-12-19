import { describe, expect, it } from 'vitest';
import { ingestDocument } from '../src/findings/normalize.js';
import { IngestError } from '../src/findings/types.js';

describe('ingestDocument', () => {
  it('maps a Semgrep JSON finding', () => {
    const ingested = ingestDocument(JSON.stringify({
      results: [{
        check_id: 'javascript.lang.eval',
        path: 'src/app.ts',
        start: { line: 4, col: 2 },
        end: { line: 4, col: 8 },
        extra: { message: 'no eval', severity: 'ERROR', fingerprint: 'abc' },
      }],
    }));
    expect(ingested.format).toBe('semgrep-json');
    expect(ingested.engine).toBe('semgrep');
    expect(ingested.findings[0]).toMatchObject({
      ruleId: 'javascript.lang.eval',
      severity: 'error',
      path: 'src/app.ts',
      startLine: 4,
      startColumn: 2,
      fingerprint: 'abc',
    });
  });

  it('detects OpenGrep from the engine field and from a SARIF driver name', () => {
    const fromJson = ingestDocument(JSON.stringify({ engine: 'OpenGrep', results: [] }));
    expect(fromJson.engine).toBe('opengrep');
    expect(fromJson.findings).toEqual([]);
    const fromSarif = ingestDocument(JSON.stringify({
      version: '2.1.0',
      runs: [{
        tool: { driver: { name: 'opengrep' } },
        results: [{
          ruleId: 'rule',
          level: 'warning',
          message: { text: 'careful' },
          locations: [{
            physicalLocation: {
              artifactLocation: { uri: 'src/a.ts' },
              region: { startLine: 9, startColumn: 1 },
            },
          }],
        }],
      }],
    }));
    expect(fromSarif.format).toBe('sarif');
    expect(fromSarif.engine).toBe('opengrep');
    expect(fromSarif.findings[0]).toMatchObject({
      severity: 'warning',
      path: 'src/a.ts',
      startLine: 9,
    });
  });

  it('rejects invalid, non-object, unknown, and oversized documents', () => {
    expect(() => ingestDocument('{')).toThrow(IngestError);
    expect(() => ingestDocument('[]')).toThrow(/JSON object/);
    expect(() => ingestDocument('{"hello":true}')).toThrow(/neither SARIF/);
    expect(() => ingestDocument('{}', { maxBytes: 1 })).toThrow(/exceeds/);
  });

  it('keeps each run engine and the rule default level', () => {
    const ingested = ingestDocument(JSON.stringify({
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'semgrep',
              rules: [{ id: 'a', defaultConfiguration: { level: 'error' } }],
            },
          },
          results: [{
            ruleId: 'a',
            message: { text: 'bad' },
            locations: [{ physicalLocation: { artifactLocation: { uri: 'src/a.ts' }, region: { startLine: 1 } } }],
          }],
        },
        {
          tool: { driver: { name: 'opengrep' } },
          results: [{
            ruleId: 'b',
            level: 'note',
            message: { text: 'ok' },
            locations: [{ physicalLocation: { artifactLocation: { uri: 'src/b.ts' }, region: { startLine: 2 } } }],
          }],
        },
      ],
    }));
    expect(ingested.engine).toBe('sarif');
    expect(ingested.findings[0]).toMatchObject({ engine: 'semgrep', severity: 'error', ruleId: 'a' });
    expect(ingested.findings[1]).toMatchObject({ engine: 'opengrep', severity: 'note', ruleId: 'b' });
  });

  it('truncates and skips non-object results', () => {
    const ingested = ingestDocument(JSON.stringify({
      results: [null, { check_id: 'one', path: 'a', extra: { severity: 'INFO' } }, { check_id: 'two', path: 'b' }],
    }), { maxFindings: 1 });
    expect(ingested.findings).toHaveLength(1);
    expect(ingested.findings[0]?.ruleId).toBe('one');
    expect(ingested.truncated).toBe(true);
    expect(ingested.warnings.length).toBeGreaterThan(0);
    expect(ingested.findings[0]?.fingerprint).toBe('one:a:1:0');
  });

  it('keeps a scanner truncated flag and resolves artifact indexes', () => {
    const partial = ingestDocument(JSON.stringify({
      truncated: true,
      results: [{ check_id: 'one', path: 'a.ts', extra: { message: 'x' } }],
    }));
    expect(partial.truncated).toBe(true);
    expect(partial.findings).toHaveLength(1);

    const reloaded = ingestDocument(JSON.stringify({
      truncated: false,
      input_truncated: true,
      results: [{ check_id: 'one', path: 'a.ts', extra: { message: 'x' } }],
    }));
    expect(reloaded.truncated).toBe(true);

    const indexed = ingestDocument(JSON.stringify({
      version: '2.1.0',
      runs: [{
        tool: { driver: { name: 'semgrep' } },
        artifacts: [{ location: { uri: 'src/a.ts' } }],
        results: [{
          ruleId: 'r',
          level: 'warning',
          message: { text: 'indexed' },
          locations: [{
            physicalLocation: {
              artifactLocation: { index: 0 },
              region: { startLine: 4 },
            },
          }],
        }],
      }],
    }));
    expect(indexed.findings[0]?.path).toBe('src/a.ts');
    expect(indexed.warnings).toEqual([]);

    const missing = ingestDocument(JSON.stringify({
      version: '2.1.0',
      runs: [{
        tool: { driver: { name: 'semgrep' } },
        artifacts: [],
        results: [{
          ruleId: 'r',
          message: { text: 'gone' },
          locations: [{ physicalLocation: { artifactLocation: { index: 3 }, region: { startLine: 1 } } }],
        }],
      }],
    }));
    expect(missing.findings[0]?.path).toBe('');
    expect(missing.warnings).toContain('unresolved SARIF artifact index');
  });
});
