#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatchTool, SERVER_VERSION, toolDefinitions } from './handlers.js';
import { formatAllowedRoots, getAllowedRoots } from './security/paths.js';
import { redactSecrets } from './security/redact.js';

export {
  ALLOWED_ROOTS_ENV,
  BASE_ALLOWED_PATH,
  getAllowedRoots,
  validateAbsolutePath,
  validateNoShellMetacharacters,
} from './security/paths.js';
export { parseSemgrepResults } from './security/results.js';
export { validateRuleField, validateRuleSeverity } from './security/yaml.js';
export { SERVER_VERSION };

const entrypoint = fileURLToPath(import.meta.url);

class SemgrepServer {
  private server: Server;

  constructor() {
    this.server = new Server(
      { name: 'mcp-server-semgrep', version: SERVER_VERSION },
      { capabilities: { tools: {} } },
    );
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: toolDefinitions,
    }));
    this.server.setRequestHandler(CallToolRequestSchema, async (request) => (
      dispatchTool(request.params.name, request.params.arguments)
    ));
    this.server.onerror = (error) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[MCP Error]', redactSecrets(message));
    };
    process.on('SIGINT', () => {
      void this.server.close().finally(() => process.exit(0));
    });
  }

  async connect(transport: Transport): Promise<void> {
    await this.server.connect(transport);
  }

  async run(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error(`MCP Server Semgrep running on stdio (allowed roots: ${formatAllowedRoots(getAllowedRoots())})`);
  }
}

const isEntrypoint = (() => {
  try {
    return Boolean(process.argv[1] && path.resolve(process.argv[1]) === entrypoint);
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  const server = new SemgrepServer();
  server.run().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(redactSecrets(message));
  });
}

export { SemgrepServer };
