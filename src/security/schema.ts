import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { LIMITS } from './limits.js';
import type { ScannerEngine } from '../scan.js';
import { selectEngine } from '../scan.js';

export function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new McpError(ErrorCode.InvalidParams, `${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function requiredString(obj: Record<string, unknown>, key: string, max: number): string {
  const value = obj[key];
  if (typeof value !== 'string' || value.length === 0 || value.length > max) {
    throw new McpError(ErrorCode.InvalidParams, `${key} must be a non-empty string up to ${max} characters`);
  }
  return value;
}

export function optionalString(obj: Record<string, unknown>, key: string, max: number): string | undefined {
  if (obj[key] === undefined) {
    return undefined;
  }
  const value = obj[key];
  if (typeof value !== 'string' || value.length > max) {
    throw new McpError(ErrorCode.InvalidParams, `${key} must be a string up to ${max} characters`);
  }
  return value;
}

export function parseScanArgs(value: unknown, env: NodeJS.ProcessEnv): {
  path: string;
  config: string;
  engine: ScannerEngine;
} {
  const args = asRecord(value ?? {}, 'arguments');
  const scanPath = requiredString(args, 'path', LIMITS.maxPathLength);
  const config = optionalString(args, 'config', LIMITS.maxPathLength) ?? 'auto';
  if (config.length === 0) {
    throw new McpError(ErrorCode.InvalidParams, 'config must not be empty');
  }
  return {
    path: scanPath,
    config,
    engine: selectEngine(optionalString(args, 'engine', 32), env),
  };
}

export function parseResultsFile(value: unknown, key = 'results_file'): { args: Record<string, unknown>; file: string } {
  const args = asRecord(value ?? {}, 'arguments');
  return { args, file: requiredString(args, key, LIMITS.maxPathLength) };
}
