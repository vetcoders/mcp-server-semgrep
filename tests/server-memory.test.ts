import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { SemgrepServer } from '../src/index.js';
import { ALLOWED_ROOTS_ENV } from '../src/security/paths.js';

describe('in-memory server', () => {
  it('lists tools and analyzes a file without stdio', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'memory-server-'));
    const results = path.join(root, 'results.json');
    writeFileSync(results, JSON.stringify({
      results: [{ check_id: 'demo.rule', extra: { severity: 'WARNING' } }],
    }));
    const previous = process.env[ALLOWED_ROOTS_ENV];
    process.env[ALLOWED_ROOTS_ENV] = root;
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = new SemgrepServer();
    const client = new Client({ name: 'memory-test', version: '1.0.0' });
    try {
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toContain('ingest_sarif');
      const analysis = await client.callTool({
        name: 'analyze_results',
        arguments: { results_file: results },
      });
      const content = analysis.content;
      if (!Array.isArray(content)) {
        throw new Error('missing content');
      }
      const first = content[0] as { type?: string; text?: string };
      expect(first.type).toBe('text');
      expect(first.text ?? '').toContain('"total_findings": 1');
    } finally {
      await client.close();
      if (previous === undefined) {
        delete process.env[ALLOWED_ROOTS_ENV];
      } else {
        process.env[ALLOWED_ROOTS_ENV] = previous;
      }
      rmSync(root, { recursive: true, force: true });
    }
  });
});
