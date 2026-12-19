export interface SemgrepFinding {
  check_id?: string;
  path?: string;
  start?: { line?: number; col?: number };
  end?: { line?: number; col?: number };
  extra?: {
    severity?: string;
    message?: string;
    fingerprint?: string;
    metadata?: { language?: string };
  };
}

export interface SemgrepResults {
  results?: SemgrepFinding[];
  [key: string]: unknown;
}

export function parseSemgrepResults(fileContent: string): SemgrepResults {
  const parsedContent: unknown = JSON.parse(fileContent);
  if (!parsedContent || typeof parsedContent !== 'object' || Array.isArray(parsedContent)) {
    return {};
  }
  return parsedContent as SemgrepResults;
}

export function getSemgrepFindings(results: SemgrepResults): SemgrepFinding[] {
  return Array.isArray(results.results) ? results.results : [];
}
