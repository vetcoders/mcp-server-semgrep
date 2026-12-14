export type FindingSeverity = 'error' | 'warning' | 'info' | 'note' | 'unknown';
export type FindingEngine = 'semgrep' | 'opengrep' | 'sarif';
export type FindingFormat = 'sarif' | 'semgrep-json';

export interface CodeFinding {
  ruleId: string;
  message: string;
  severity: FindingSeverity;
  engine: FindingEngine;
  path: string;
  startLine: number;
  startColumn: number | null;
  endLine: number | null;
  endColumn: number | null;
  fingerprint: string;
}

export interface IngestedFindings {
  format: FindingFormat;
  engine: FindingEngine;
  findings: CodeFinding[];
  truncated: boolean;
  warnings: string[];
}

export class IngestError extends Error {
  readonly code: 'too-large' | 'invalid-json' | 'unsupported-format';

  constructor(code: IngestError['code'], message: string) {
    super(message);
    this.name = 'IngestError';
    this.code = code;
  }
}
