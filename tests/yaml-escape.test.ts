import { describe, expect, it } from 'vitest';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { buildRuleYaml } from '../src/security/yaml.js';

describe('buildRuleYaml', () => {
  it('quotes newlines and Unicode line separators inside the pattern', () => {
    const yaml = buildRuleYaml({
      id: 'custom_rule',
      pattern: 'foo\n  - id: pwned',
      language: 'javascript',
      message: 'hello\u2028there"quote\\slash',
      severity: 'warning',
    });
    expect(yaml).toContain('pattern: "foo\\n  - id: pwned"');
    expect(yaml).toContain('\\u2028');
    expect(yaml).toContain('\\"quote');
    expect(yaml).not.toMatch(/^ {2}- id: pwned$/m);
    expect(yaml).toContain('severity: "WARNING"');
  });

  it('rejects a rule id that breaks out of the scalar', () => {
    expect(() => buildRuleYaml({
      id: 'bad\nid',
      pattern: 'x',
      language: 'js',
      message: 'm',
      severity: 'INFO',
    })).toThrow(McpError);
  });
});
