import { describe, expect, it } from 'vitest';
import { redactSecrets } from '../src/security/redact.js';

describe('redactSecrets', () => {
  it('removes the Semgrep token and oauth flag values', () => {
    const env = { SEMGREP_APP_TOKEN: 'super-secret-token-value' };
    const raw = 'failed SEMGREP_APP_TOKEN=super-secret-token-value --oauth-token super-secret-token-value';
    const redacted = redactSecrets(raw, env);
    expect(redacted).not.toContain('super-secret-token-value');
    expect(redacted).toContain('[REDACTED]');
    expect(redacted).toContain('--oauth-token [REDACTED]');
  });

  it('keeps JSON valid when a finding quotes a token assignment', () => {
    const raw = JSON.stringify({
      message: 'SEMGREP_APP_TOKEN=example-token-value',
      flag: '--oauth-token example-token-value',
    });
    const redacted = redactSecrets(raw, {});
    const parsed = JSON.parse(redacted) as { message: string; flag: string };
    expect(parsed.message).toBe('SEMGREP_APP_TOKEN=[REDACTED]');
    expect(parsed.flag).toBe('--oauth-token [REDACTED]');
    expect(redacted).not.toContain('example-token-value');
  });

  it('redacts quoted token values in raw text and JSON', () => {
    const raw = 'SEMGREP_APP_TOKEN="quoted-secret-value" --oauth-token "quoted-secret-value"';
    const redacted = redactSecrets(raw, {});
    expect(redacted).toBe('SEMGREP_APP_TOKEN="[REDACTED]" --oauth-token "[REDACTED]"');

    const json = JSON.stringify({
      message: 'SEMGREP_APP_TOKEN="quoted-secret-value"',
      flag: '--oauth-token "quoted-secret-value"',
    });
    const redactedJson = redactSecrets(json, {});
    const parsed = JSON.parse(redactedJson) as { message: string; flag: string };
    expect(parsed.message).toBe('SEMGREP_APP_TOKEN="[REDACTED]"');
    expect(parsed.flag).toBe('--oauth-token "[REDACTED]"');
    expect(redactedJson).not.toContain('quoted-secret-value');
  });
});
