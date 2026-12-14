export const LIMITS = {
  maxPathLength: 4096,
  maxReadBytes: 5 * 1024 * 1024,
  maxWriteBytes: 5 * 1024 * 1024,
  maxStdoutBytes: 4 * 1024 * 1024,
  maxResponseChars: 200_000,
  maxFindings: 2000,
  maxReturnedFindings: 200,
  maxPatternLength: 8000,
  maxMessageLength: 2000,
  maxRegexLength: 200,
  maxRegexSamples: 2000,
  maxSampleChars: 4096,
  regexTimeoutMs: 200,
  commandTimeoutMs: 120_000,
  minCommandTimeoutMs: 1_000,
  maxCommandTimeoutMs: 600_000,
  maxImpactFiles: 25,
  maxImpactDepth: 5,
  maxRuleIdLength: 512,
  maxInlineDocumentChars: 1_000_000,
} as const;

export function commandTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.MCP_SAST_TIMEOUT_MS;
  if (typeof raw !== 'string' || raw.length === 0) {
    return LIMITS.commandTimeoutMs;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    return LIMITS.commandTimeoutMs;
  }
  return Math.min(
    LIMITS.maxCommandTimeoutMs,
    Math.max(LIMITS.minCommandTimeoutMs, parsed),
  );
}

export function capText(text: string, max: number = LIMITS.maxResponseChars): string {
  if (text.length <= max) {
    return text;
  }
  const omitted = text.length - max;
  return `${text.slice(0, max)}\n...[truncated ${omitted} characters]`;
}
