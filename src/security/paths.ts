import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { LIMITS } from './limits.js';

export const ALLOWED_ROOTS_ENV = 'MCP_SERVER_SEMGREP_ALLOWED_ROOTS';
export const BASE_ALLOWED_PATH = path.resolve(process.cwd());

const CONTROL_CHARACTERS = /[\0\n\r\t]/;
const REGISTRY_CONFIG_REF = /^(?:p|r)\/[A-Za-z0-9][A-Za-z0-9._-]{0,64}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,64}){0,8}$/;

export function validateNoShellMetacharacters(value: string, paramName: string): void {
  if (typeof value !== 'string' || CONTROL_CHARACTERS.test(value)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${paramName} contains control characters that are not allowed`,
    );
  }
}

function resolvePathForValidation(candidatePath: string): string {
  const absolutePath = path.resolve(candidatePath);
  let existingPath = absolutePath;
  const missingSegments: string[] = [];

  while (!existsSync(existingPath)) {
    const parentPath = path.dirname(existingPath);
    if (parentPath === existingPath) {
      break;
    }
    missingSegments.unshift(path.basename(existingPath));
    existingPath = parentPath;
  }

  const resolvedExistingPath = realpathSync.native(existingPath);
  return path.resolve(resolvedExistingPath, ...missingSegments);
}

export function isPathWithinRoot(rootPath: string, candidatePath: string): boolean {
  const relativePath = path.relative(rootPath, candidatePath);
  if (relativePath === '') {
    return true;
  }
  if (path.isAbsolute(relativePath)) {
    return false;
  }
  // `..cache` is a child name. `..` and `../x` leave the root.
  return relativePath !== '..' && !relativePath.startsWith(`..${path.sep}`);
}

export function formatAllowedRoots(allowedRoots: string[]): string {
  return allowedRoots.length === 1 ? allowedRoots[0] ?? '' : allowedRoots.join(', ');
}

export function getAllowedRoots(): string[] {
  const configuredRoots = process.env[ALLOWED_ROOTS_ENV]
    ?.split(path.delimiter)
    .map((rootPath) => rootPath.trim())
    .filter(Boolean)
    .map((rootPath) => resolvePathForValidation(rootPath));

  const allowedRoots = configuredRoots?.length
    ? configuredRoots
    : [resolvePathForValidation(BASE_ALLOWED_PATH)];

  return Array.from(new Set(allowedRoots));
}

function validateRegistryConfig(configValue: string): string {
  validateNoShellMetacharacters(configValue, 'config');
  if (!REGISTRY_CONFIG_REF.test(configValue)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      'config must be "auto", a registry id like "p/security" with no ".." segments, or an absolute path inside an allowed root',
    );
  }
  return configValue;
}

export function validateAbsolutePath(pathToValidate: string, paramName: string): string {
  if (typeof pathToValidate !== 'string') {
    throw new McpError(ErrorCode.InvalidParams, `${paramName} must be a string`);
  }
  if (pathToValidate.length === 0 || pathToValidate.length > LIMITS.maxPathLength) {
    throw new McpError(ErrorCode.InvalidParams, `${paramName} length is not allowed`);
  }

  if (paramName === 'config' && (
    pathToValidate.startsWith('p/') ||
    pathToValidate.startsWith('r/') ||
    pathToValidate === 'auto'
  )) {
    if (pathToValidate === 'auto') {
      return 'auto';
    }
    return validateRegistryConfig(pathToValidate);
  }

  validateNoShellMetacharacters(pathToValidate, paramName);

  if (!path.isAbsolute(pathToValidate)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${paramName} must be an absolute path. Received: ${pathToValidate}`,
    );
  }

  const normalizedPath = resolvePathForValidation(pathToValidate);
  if (!path.isAbsolute(normalizedPath)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${paramName} contains invalid path traversal sequences`,
    );
  }

  const allowedRoots = getAllowedRoots();
  const isWithinAllowedRoots = allowedRoots.some((allowedRoot) =>
    isPathWithinRoot(allowedRoot, normalizedPath),
  );
  if (!isWithinAllowedRoots) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${paramName} must be within an allowed workspace root (${formatAllowedRoots(allowedRoots)})`,
    );
  }

  return normalizedPath;
}

export function pathInsideRoot(root: string, candidate: string): string {
  const rootReal = validateAbsolutePath(root, 'root');
  const absolute = path.isAbsolute(candidate)
    ? path.resolve(candidate)
    : path.resolve(rootReal, candidate);
  const confined = validateAbsolutePath(absolute, 'path');
  if (!isPathWithinRoot(rootReal, confined)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      'path must stay inside the requested root',
    );
  }
  const relative = path.relative(rootReal, confined);
  if (relative.startsWith('-') || path.basename(relative).startsWith('-')) {
    throw new McpError(ErrorCode.InvalidParams, 'path must not look like a flag');
  }
  return confined;
}
