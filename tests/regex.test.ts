import { describe, expect, it } from 'vitest';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { matchBoundedRegex } from '../src/security/regex.js';

describe('matchBoundedRegex', () => {
  it('matches a bounded expression', async () => {
    await expect(matchBoundedRegex('src/app', ['src/app.ts', 'README.md'], 'path_pattern'))
      .resolves.toEqual([true, false]);
  });

  it('rejects a nested quantifier before it can hang', async () => {
    await expect(matchBoundedRegex('(a+)+$', [`${'a'.repeat(40)}!`], 'path_pattern'))
      .rejects.toThrow(/nested quantifier/);
  });

  it('rejects an invalid expression', async () => {
    await expect(matchBoundedRegex('(', ['a'], 'message_pattern')).rejects.toThrow(McpError);
  });

  it('rejects an empty expression and control characters', async () => {
    await expect(matchBoundedRegex('', ['a'], 'path_pattern')).rejects.toThrow(McpError);
    await expect(matchBoundedRegex('a\nb', ['a'], 'path_pattern')).rejects.toThrow(McpError);
  });
});
