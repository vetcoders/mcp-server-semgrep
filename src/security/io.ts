import { constants, open, type FileHandle } from 'node:fs/promises';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';

function noFollowFlag(): number {
  if (process.platform === 'win32') {
    return 0;
  }
  return constants.O_NOFOLLOW;
}

function nonBlockFlag(): number {
  if (process.platform === 'win32') {
    return 0;
  }
  return constants.O_NONBLOCK;
}

function describeOpenError(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : '';
  if (code === 'ELOOP' || code === 'EPERM') {
    return 'refusing to follow a symlink';
  }
  if (code === 'ENOENT') {
    return 'file does not exist';
  }
  if (code === 'ENXIO' || code === 'EAGAIN') {
    return 'path is not a regular file';
  }
  return 'file could not be opened';
}

export async function safeReadFile(filePath: string, maxBytes: number): Promise<string> {
  let handle: FileHandle;
  try {
    handle = await open(filePath, constants.O_RDONLY | noFollowFlag() | nonBlockFlag());
  } catch (error) {
    throw new McpError(ErrorCode.InvalidParams, describeOpenError(error));
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new McpError(ErrorCode.InvalidParams, 'path is not a regular file');
    }
    if (stat.size > maxBytes) {
      throw new McpError(ErrorCode.InvalidParams, `file exceeds ${maxBytes} bytes`);
    }
    const buffer = Buffer.alloc(stat.size);
    if (stat.size > 0) {
      const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
      if (bytesRead !== stat.size) {
        throw new McpError(ErrorCode.InvalidParams, 'file could not be read completely');
      }
    }
    return buffer.subarray(0, stat.size).toString('utf8');
  } finally {
    await handle.close();
  }
}

export async function safeWriteFile(filePath: string, contents: string): Promise<void> {
  const byteLength = Buffer.byteLength(contents);
  if (byteLength > 5 * 1024 * 1024) {
    throw new McpError(ErrorCode.InvalidParams, 'output exceeds the size limit');
  }
  let handle: FileHandle;
  try {
    handle = await open(
      filePath,
      constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | noFollowFlag(),
      0o644,
    );
  } catch (error) {
    throw new McpError(ErrorCode.InvalidParams, describeOpenError(error));
  }
  try {
    await handle.writeFile(contents, 'utf8');
  } finally {
    await handle.close();
  }
}
