#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';

const tag = process.argv[2];
const root = process.argv[3] ? path.resolve(process.argv[3]) : process.cwd();

if (typeof tag !== 'string' || !/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(tag)) {
  console.error('release tag must look like vX.Y.Z');
  process.exit(1);
}

const version = tag.slice(1);
const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
if (packageJson.version !== version) {
  console.error(`package.json version ${packageJson.version} does not match ${version}`);
  process.exit(1);
}

const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
const heading = `## [${version}]`;
const documented = changelog.split(/\r?\n/).some((line) => line === heading || line.startsWith(`${heading} `));
if (!documented) {
  console.error(`CHANGELOG.md has no ## [${version}] section`);
  process.exit(1);
}

console.log(version);
