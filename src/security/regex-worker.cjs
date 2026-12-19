'use strict';

const { parentPort } = require('node:worker_threads');

parentPort.on('message', (msg) => {
  if (!msg || typeof msg.pattern !== 'string' || !Array.isArray(msg.samples)) {
    parentPort.postMessage({ ok: false, error: 'compile' });
    return;
  }
  let expression;
  try {
    // filter_results compiles a caller pattern here, off the main thread.
    // Nested quantifiers are rejected first, and the worker is killed on timeout.
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
    expression = new RegExp(msg.pattern);
  } catch {
    parentPort.postMessage({ ok: false, error: 'compile' });
    return;
  }
  const results = [];
  for (const sample of msg.samples) {
    results.push(expression.test(typeof sample === 'string' ? sample : ''));
  }
  parentPort.postMessage({ ok: true, results });
});
