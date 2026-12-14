import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { LIMITS } from './limits.js';

const ALLOWED_SEVERITY = new Set(['ERROR', 'WARNING', 'INFO']);
const ALLOWED_LANGUAGE = /^[a-zA-Z][a-zA-Z0-9_+-]{0,31}$/;
const ALLOWED_RULE_ID = /^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/;

export function validateRuleField(
  value: string,
  paramName: string,
  pattern: RegExp,
): string {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${paramName} contains invalid characters or exceeds allowed format`,
    );
  }
  return value;
}

export function validateRuleSeverity(value: string): string {
  const upper = String(value).toUpperCase();
  if (!ALLOWED_SEVERITY.has(upper)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `severity must be one of: ${Array.from(ALLOWED_SEVERITY).join(', ')}`,
    );
  }
  return upper;
}

export function yamlDoubleQuoted(value: string): string {
  let out = '"';
  for (const ch of value) {
    const codePoint = ch.codePointAt(0) ?? 0;
    if (ch === '\\' || ch === '"') {
      out += `\\${ch}`;
    } else if (ch === '\n') {
      out += '\\n';
    } else if (ch === '\r') {
      out += '\\r';
    } else if (ch === '\t') {
      out += '\\t';
    } else if (
      codePoint < 0x20
      || codePoint === 0x7f
      || (codePoint >= 0x80 && codePoint <= 0x9f)
      || codePoint === 0x2028
      || codePoint === 0x2029
    ) {
      out += `\\u${codePoint.toString(16).padStart(4, '0')}`;
    } else {
      out += ch;
    }
  }
  return `${out}"`;
}

export interface RuleYamlInput {
  id: string;
  pattern: string;
  language: string;
  message: string;
  severity: string;
}

export function buildRuleYaml(input: RuleYamlInput): string {
  if (input.pattern.length > LIMITS.maxPatternLength) {
    throw new McpError(ErrorCode.InvalidParams, 'pattern exceeds the length limit');
  }
  if (input.message.length > LIMITS.maxMessageLength) {
    throw new McpError(ErrorCode.InvalidParams, 'message exceeds the length limit');
  }
  const id = validateRuleField(input.id, 'id', ALLOWED_RULE_ID);
  const language = validateRuleField(input.language, 'language', ALLOWED_LANGUAGE);
  const severity = validateRuleSeverity(input.severity);
  return [
    'rules:',
    `  - id: ${yamlDoubleQuoted(id)}`,
    `    pattern: ${yamlDoubleQuoted(input.pattern)}`,
    `    message: ${yamlDoubleQuoted(input.message)}`,
    `    languages: [${yamlDoubleQuoted(language)}]`,
    `    severity: ${yamlDoubleQuoted(severity)}`,
    '',
  ].join('\n');
}

export function assertPlainToken(value: string, paramName: string, pattern: RegExp): string {
  return validateRuleField(value, paramName, pattern);
}

export { ALLOWED_LANGUAGE, ALLOWED_RULE_ID, ALLOWED_SEVERITY };
