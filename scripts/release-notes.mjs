#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';

const version = process.argv[2];
const root = process.argv[3] ? path.resolve(process.argv[3]) : process.cwd();

if (typeof version !== 'string' || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) {
  console.error('version must look like X.Y.Z');
  process.exit(1);
}

const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
const lines = changelog.split(/\r?\n/);
const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
if (start < 0) {
  console.error(`CHANGELOG.md has no ## [${version}] section`);
  process.exit(1);
}
let end = lines.length;
for (let index = start + 1; index < lines.length; index += 1) {
  if (lines[index].startsWith('## ')) {
    end = index;
    break;
  }
}
process.stdout.write(`${lines.slice(start, end).join('\n').trim()}\n`);
