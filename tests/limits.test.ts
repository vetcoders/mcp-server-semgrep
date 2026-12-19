import { describe, expect, it } from 'vitest';
import { capText, commandTimeoutMs, LIMITS } from '../src/security/limits.js';

describe('limits', () => {
  it('clamps the scanner timeout and caps text', () => {
    expect(commandTimeoutMs({})).toBe(LIMITS.commandTimeoutMs);
    expect(commandTimeoutMs({ MCP_SAST_TIMEOUT_MS: 'nope' })).toBe(LIMITS.commandTimeoutMs);
    expect(commandTimeoutMs({ MCP_SAST_TIMEOUT_MS: '10' })).toBe(LIMITS.minCommandTimeoutMs);
    expect(commandTimeoutMs({ MCP_SAST_TIMEOUT_MS: '9999999' })).toBe(LIMITS.maxCommandTimeoutMs);
    expect(capText('abcdef', 3)).toBe('abc\n...[truncated 3 characters]');
    expect(capText('ab', 3)).toBe('ab');
  });
});
