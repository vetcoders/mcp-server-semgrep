// Stop before quotes and JSON delimiters so redaction cannot slice a document in half.
const SECRET_VALUE = String.raw`[^\s"'\\,}\]]+`;
const QUOTED_SECRET = String.raw`(?:\\?")([^"\\]+)(?:\\?")|(?:\\?')([^'\\]+)(?:\\?')`;
const OAUTH_FLAG = new RegExp(`--oauth-token(?:=|\\s+)(?:${QUOTED_SECRET}|${SECRET_VALUE})`, 'gi');
const TOKEN_ASSIGNMENT = new RegExp(`SEMGREP_APP_TOKEN\\s*[=:]\\s*(?:${QUOTED_SECRET}|${SECRET_VALUE})`, 'gi');

export function redactSecrets(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text;
  const token = env.SEMGREP_APP_TOKEN;
  if (typeof token === 'string' && token.length >= 8 && token.length <= 4096) {
    out = out.split(token).join('[REDACTED]');
  }
  return out
    .replace(OAUTH_FLAG, (match) => redactMatchedSecret(match, '--oauth-token'))
    .replace(TOKEN_ASSIGNMENT, (match) => redactMatchedSecret(match, 'SEMGREP_APP_TOKEN'));
}

function redactMatchedSecret(match: string, label: string): string {
  const separator = match.startsWith(`${label}=`)
    ? '='
    : match.startsWith(`${label}: `)
      ? ': '
      : match.startsWith(`${label}:`)
        ? ':'
        : ' ';
  if (match.includes('\\"')) {
    return `${label}${separator}\\"[REDACTED]\\"`;
  }
  if (match.includes('"')) {
    return `${label}${separator}"[REDACTED]"`;
  }
  if (match.includes("'")) {
    return `${label}${separator}'[REDACTED]'`;
  }
  return `${label}${separator}[REDACTED]`;
}
