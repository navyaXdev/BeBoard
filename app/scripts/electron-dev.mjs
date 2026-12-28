import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild, createServer } from 'vite';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

function killProcessTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {}
    }
  }
}

function prefixPipe(stream, prefix, target) {
  if (!stream) return;
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) target.write(`${prefix} ${buffer}\n`);
  });
}

let viteServer = null;
let electronChild = null;
let shuttingDown = false;

async function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  if (electronChild && electronChild.exitCode === null) {
    const pid = electronChild.pid;
    killProcessTree(pid);
    await new Promise((r) => setTimeout(r, 300));
  }

  if (viteServer) {
    try {
      await viteServer.close();
    } catch {
      // Ignore close error
    }
    viteServer = null;
  }

  process.exit(exitCode);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));
process.on('uncaughtException', (err) => {
  process.stderr.write(`[electron-dev] Fatal error: ${err?.message ?? err}\n`);
  void shutdown(1);
});

async function main() {
  // 1. Build main, preload, and smoke bundles into app/dist-electron/
  const electronConfig = path.join(rootDir, 'app', 'config', 'vite.electron.config.ts');
  for (const target of ['main', 'preload', 'smoke']) {
    process.env.BEBOARD_ELECTRON_TARGET = target;
    process.stdout.write(`[electron] Bundling ${target}.cjs...\n`);
    await viteBuild({ configFile: electronConfig });
  }

  // 2. Start Vite through its JS API and capture the real listening URL
  viteServer = await createServer({
    root: rootDir,
    configFile: path.join(rootDir, 'vite.config.ts'),
  });
  await viteServer.listen();

  const resolved = viteServer.resolvedUrls?.local?.[0];
  if (!resolved) {
    throw new Error('Vite did not report a local listening URL.');
  }
  process.stdout.write(`[vite] Listening at ${resolved}\n`);

  // 3. Spawn installed Electron binary pointing at the real loopback dev URL
  const electronBinary = require('electron');
  const mainEntry = path.join(rootDir, 'app', 'dist-electron', 'main.cjs');

  const electronEnv = {
    ...process.env,
    VITE_DEV_SERVER_URL: resolved,
  };
  delete electronEnv.ELECTRON_RUN_AS_NODE;

  electronChild = spawn(electronBinary, [mainEntry], {
    cwd: rootDir,
    env: electronEnv,
    stdio: ['inherit', 'pipe', 'pipe'],
  });

  prefixPipe(electronChild.stdout, '[electron]', process.stdout);
  prefixPipe(electronChild.stderr, '[electron]', process.stderr);

  electronChild.on('exit', (code) => {
    void shutdown(code ?? 0);
  });
  electronChild.on('error', (err) => {
    process.stderr.write(`[electron] Failed to launch: ${err.message}\n`);
    void shutdown(1);
  });
}

void main().catch((err) => {
  process.stderr.write(`[electron-dev] ${err?.message ?? err}\n`);
  void shutdown(1);
});
