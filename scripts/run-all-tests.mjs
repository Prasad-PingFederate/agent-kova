#!/usr/bin/env node
/**
 * Discovers and runs every *.test.ts unit and integration suite across src/ and server/.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

async function findTestFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await findTestFiles(full)));
    } else if (entry.name.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results;
}

const roots = ['src', 'server'];
const discovered = [];
for (const root of roots) {
  discovered.push(...(await findTestFiles(path.resolve(process.cwd(), root))));
}
discovered.sort();

if (discovered.length === 0) {
  console.error('No *.test.ts files found.');
  process.exit(1);
}

console.log(`Running ${discovered.length} TypeScript test files via tsx --test...`);
const tsxCli = path.resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs');
const child = spawn(process.execPath, [tsxCli, '--test', ...discovered], {
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
