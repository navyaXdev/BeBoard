import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const configFile = path.join(rootDir, 'app', 'config', 'vite.electron.config.ts');

for (const target of ['main', 'preload', 'smoke']) {
  process.env.BEBOARD_ELECTRON_TARGET = target;
  process.stdout.write(`[build-electron] Bundling app/dist-electron/${target}.cjs...\n`);
  await viteBuild({ configFile });
}
process.stdout.write('[build-electron] Done.\n');
