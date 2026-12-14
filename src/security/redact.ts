const OAUTH_FLAG = /--oauth-token(?:=|\s+)\S+/gi;
const TOKEN_ASSIGNMENT = /SEMGREP_APP_TOKEN\s*[=:]\s*\S+/gi;

export function redactSecrets(text: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = text;
  const token = env.SEMGREP_APP_TOKEN;
  if (typeof token === 'string' && token.length >= 8 && token.length <= 4096) {
    out = out.split(token).join('[REDACTED]');
  }
  return out
    .replace(OAUTH_FLAG, '--oauth-token [REDACTED]')
    .replace(TOKEN_ASSIGNMENT, 'SEMGREP_APP_TOKEN=[REDACTED]');
}
