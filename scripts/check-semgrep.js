#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { accessSync, constants, lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

const NAMES = ['semgrep', 'opengrep'];

function accept(candidate) {
  if (!path.isAbsolute(candidate)) {
    return null;
  }
  const base = path.basename(candidate);
  const extension = path.extname(base).toLowerCase();
  if (extension === '.cmd' || extension === '.bat' || extension === '.com') {
    return null;
  }
  const stem = extension === '.exe' ? base.slice(0, -4) : base;
  if (!NAMES.includes(stem)) {
    return null;
  }
  try {
    const stat = lstatSync(candidate);
    if (!stat.isFile() && !stat.isSymbolicLink()) {
      return null;
    }
    const real = realpathSync(candidate);
    if (!statSync(real).isFile()) {
      return null;
    }
    if (process.platform !== 'win32') {
      accessSync(real, constants.X_OK);
    }
    return real;
  } catch {
    return null;
  }
}

function findScanner() {
  const directories = (process.env.PATH ?? '').split(path.delimiter);
  for (const name of NAMES) {
    for (const directory of directories) {
      if (!directory) {
        continue;
      }
      const candidates = process.platform === 'win32' ? [name, `${name}.exe`] : [name];
      const resolved = candidates.map((candidate) => accept(path.join(directory, candidate))).find(Boolean);
      if (resolved) {
        return resolved;
      }
    }
  }
  return null;
}

function versionOf(scannerPath) {
  try {
    return execFileSync(scannerPath, ['--version'], {
      encoding: 'utf8',
      shell: false,
      timeout: 10000,
      killSignal: 'SIGKILL',
      windowsHide: true,
    }).trim();
  } catch {
    return null;
  }
}

const scanner = findScanner();
if (scanner) {
  const version = versionOf(scanner);
  console.log(`Found ${path.basename(scanner)} at: ${scanner}${version ? ` (${version})` : ''}`);
  console.log('mcp-server-semgrep is ready to call it. This package does not install a scanner.');
} else {
  console.warn('No semgrep or opengrep binary was found on PATH.');
  console.warn('Install one yourself if you want scan_directory. ingest_sarif does not need a scanner.');
  console.warn('Examples: pip install semgrep, or install opengrep from its upstream project.');
}

process.exit(0);
