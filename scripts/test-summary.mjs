// Runs the contract tests and writes docs/assets/test-summary.json, which the README's test badge reads.
// Usage: node scripts/test-summary.mjs          -> run the tests and write the summary
//        node scripts/test-summary.mjs --check  -> run the tests and fail if the count differs from the committed summary (CI)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const OUT = 'docs/assets/test-summary.json';
const check = process.argv.includes('--check');

const run = spawnSync('npx', ['hardhat', 'test'], { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
const out = (run.stdout || '') + (run.stderr || '');
process.stdout.write(out);

const passing = Number(out.match(/(\d+) passing/)?.[1] ?? 0);
const failing = Number(out.match(/(\d+) failing/)?.[1] ?? 0);
const tests = [...out.matchAll(/^\s+✔ (.+?)(?: \(\d+ms\))?$/gm)].map((m) => m[1]);

if (run.status !== 0 || failing > 0 || passing === 0) {
  console.error(`\ntests failed: ${passing} passing, ${failing} failing`);
  process.exit(1);
}

if (check) {
  const committed = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  if (committed.passing !== passing) {
    console.error(`\n${OUT} says ${committed.passing} passing, the suite has ${passing}: run npm run test:summary and commit it`);
    process.exit(1);
  }
  console.log(`\n${OUT} matches: ${passing} passing`);
} else {
  fs.mkdirSync('docs/assets', { recursive: true });
  const summary = { passing, failing, suite: 'test/Surplus.ts on the local FHEVM mock (hardhat test)', generated: new Date().toISOString().slice(0, 10), tests };
  fs.writeFileSync(OUT, JSON.stringify(summary, null, 2) + '\n');
  console.log(`\nwrote ${OUT}: ${passing} passing`);
}
