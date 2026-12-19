import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { LIMITS } from './limits.js';

const CONTROL_CHARACTERS = /[\0\n\r]/;
const NESTED_QUANTIFIER = /\((?:\\.|[^()\\])*[+*](?:\\.|[^()\\])*\)[+*{]/;
const WORKER_PATH = fileURLToPath(new URL('./regex-worker.cjs', import.meta.url));

interface RegexWorkerSuccess {
  ok: true;
  results: boolean[];
}

interface RegexWorkerFailure {
  ok: false;
  error?: string;
  timedOut?: boolean;
}

function runRegexWorker(
  pattern: string,
  samples: string[],
  timeoutMs: number,
): Promise<RegexWorkerSuccess | RegexWorkerFailure> {
  return new Promise((resolve) => {
    const worker = new Worker(WORKER_PATH);
    let settled = false;
    const finish = (value: RegexWorkerSuccess | RegexWorkerFailure): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => undefined);
      resolve(value);
    };
    const timer = setTimeout(() => finish({ ok: false, timedOut: true }), timeoutMs);
    worker.once('message', (message: RegexWorkerSuccess | RegexWorkerFailure) => {
      finish(message);
    });
    worker.once('error', () => finish({ ok: false, error: 'worker' }));
    worker.postMessage({ pattern, samples });
  });
}

export async function matchBoundedRegex(
  pattern: string,
  samples: string[],
  paramName: string,
): Promise<boolean[]> {
  if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > LIMITS.maxRegexLength) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${paramName} must be a regex of 1 to ${LIMITS.maxRegexLength} characters`,
    );
  }
  if (CONTROL_CHARACTERS.test(pattern)) {
    throw new McpError(ErrorCode.InvalidParams, `${paramName} contains control characters`);
  }
  if (NESTED_QUANTIFIER.test(pattern)) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${paramName} contains a nested quantifier and was rejected`,
    );
  }
  if (samples.length > LIMITS.maxRegexSamples) {
    throw new McpError(ErrorCode.InvalidParams, `${paramName} was applied to too many values`);
  }

  const boundedSamples = samples.map((sample) => sample.slice(0, LIMITS.maxSampleChars));
  const outcome = await runRegexWorker(pattern, boundedSamples, LIMITS.regexTimeoutMs);
  if (!outcome.ok && outcome.timedOut) {
    throw new McpError(
      ErrorCode.InvalidParams,
      `${paramName} took too long. Use a simpler expression.`,
    );
  }
  if (!outcome.ok || !Array.isArray(outcome.results)) {
    throw new McpError(ErrorCode.InvalidParams, `${paramName} is not a valid regular expression`);
  }
  return outcome.results;
}
