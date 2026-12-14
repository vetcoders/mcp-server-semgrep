'use strict';

const { parentPort } = require('node:worker_threads');

parentPort.on('message', (msg) => {
  if (!msg || typeof msg.pattern !== 'string' || !Array.isArray(msg.samples)) {
    parentPort.postMessage({ ok: false, error: 'compile' });
    return;
  }
  let expression;
  try {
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
