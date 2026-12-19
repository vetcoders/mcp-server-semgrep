import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts/drop-sarif-suppressions.py');

describe('drop-sarif-suppressions', () => {
  it('removes results that carry in-source suppressions', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'sarif-'));
    const sarifPath = path.join(directory, 'semgrep.sarif');
    writeFileSync(sarifPath, JSON.stringify({
      version: '2.1.0',
      runs: [{
        results: [
          { ruleId: 'kept.rule', message: { text: 'keep' } },
          {
            ruleId: 'javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp',
            message: { text: 'suppressed' },
            suppressions: [{ kind: 'inSource' }],
          },
        ],
      }],
    }));

    try {
      execFileSync('python3', [script, sarifPath], { encoding: 'utf8' });
      const document = JSON.parse(readFileSync(sarifPath, 'utf8')) as {
        runs: Array<{ results: Array<{ ruleId: string }> }>;
      };
      expect(document.runs[0]?.results.map((result) => result.ruleId)).toEqual(['kept.rule']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
