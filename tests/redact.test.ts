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
});
