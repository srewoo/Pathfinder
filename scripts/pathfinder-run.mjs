#!/usr/bin/env node
/**
 * Entry point for the unattended runner (`npm run test:ci -- plans.json`).
 *
 * The runner itself is TypeScript under src/cli, so it is typechecked and
 * tested with everything else and shares the extension's verdict rules. This
 * file bundles it in memory and runs it; nothing is written to the repository.
 */
import { build } from 'esbuild';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');

const bundle = await build({
  entryPoints: [resolve(root, 'src/cli/run.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['playwright'],
  logLevel: 'error',
});

// Written inside the repository's node_modules so `playwright` resolves from it.
const dir = await mkdtemp(join(root, 'node_modules', '.pathfinder-run-'));
let code = 1;
try {
  const file = join(dir, 'run.mjs');
  await writeFile(file, bundle.outputFiles[0].text);
  const { main } = await import(pathToFileURL(file).href);
  code = await main(process.argv.slice(2));
} catch (err) {
  console.error(err instanceof Error ? err.stack : String(err));
} finally {
  await rm(dir, { recursive: true, force: true });
}
process.exit(code);
