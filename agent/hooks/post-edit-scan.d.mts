export function isInsideCwd(absPath: string, cwd?: string): boolean;

export function formatHookDelivery(
  output: string,
  exitCode: number,
  hookEventName?: string,
): { stdout: string; stderr: string; exitCode: number };

export function collectInputs(input?: {
  argv?: string[];
  stdinData?: unknown;
}): { files: string[]; source: string };

export function resolveScanTarget(
  filePath: string,
  cwd?: string,
): { file: string | null; note?: string };

export function scanChangedFiles(options?: {
  inputs?: { files: string[]; source: string };
  cwd?: string;
  strict?: boolean;
  rulesPath?: string;
  scanRunner?: (engine: string, file: string) => Promise<string>;
  engine?: string;
  loctreeEnabled?: boolean;
}): Promise<{ exitCode: number; output: string; findingCount?: number }>;
