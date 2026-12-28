import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');
const electronBin = require('electron');
const smokeEntry = path.join(rootDir, 'app', 'dist-electron', 'smoke.cjs');
const tempDir = path.join(rootDir, 'app', 'temp');
const userDataDir = path.join(tempDir, `electron-smoke-userdata-${Date.now()}`);
const pass1File = path.join(userDataDir, 'pass1-result.json');
const pass2File = path.join(userDataDir, 'pass2-result.json');

fs.mkdirSync(userDataDir, { recursive: true });

function runPass(pass, outFile) {
  const env = {
    ...process.env,
    BEBOARD_SMOKE_PASS: String(pass),
    BEBOARD_SMOKE_USER_DATA: userDataDir,
    BEBOARD_SMOKE_OUT: outFile,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const res = spawnSync(electronBin, [smokeEntry], { env, encoding: 'utf8' });
  let parsed = null;
  try {
    if (fs.existsSync(outFile)) {
      parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    }
  } catch {
    parsed = null;
  }
  return { status: res.status, parsed, stderr: res.stderr };
}

try {
  const p1 = runPass(1, pass1File);
  // Pass 1 has fully exited here, releasing all Windows Chromium LevelDB/IndexedDB locks
  const p2 = runPass(2, pass2File);

  const expectedKeys = [
    'checkForUpdates',
    'confirmClose',
    'createProject',
    'downloadUpdate',
    'exportProject',
    'getAppInfo',
    'getRecentProjects',
    'getUpdateStatus',
    'importProject',
    'installUpdate',
    'isDesktop',
    'onMenuCommand',
    'onUpdateStatus',
    'openExternal',
    'openProject',
    'platform',
    'postponeUpdate',
    'removeRecentProject',
    'saveProject',
    'saveProjectAs',
    'setDirtyState',
    'validateProject',
  ];
  const r1 = p1.parsed;
  const r2 = p2.parsed;

  const ok =
    Boolean(r1 && r2) &&
    p1.status === 0 &&
    p2.status === 0 &&
    r1.origin === 'app://beboard' &&
    r1.rootHasChildren === true &&
    r1.requireType === 'undefined' &&
    r1.processType === 'undefined' &&
    r1.desktopApiExists === true &&
    r1.desktopApiFrozen === true &&
    JSON.stringify(r1.desktopApiKeys) === JSON.stringify(expectedKeys) &&
    r1.webgl2Ok === true &&
    r1.pdfjsChecks?.cmap?.status === 200 &&
    r1.pdfjsChecks?.font?.status === 200 &&
    r1.pdfjsChecks?.wasm?.status === 200 &&
    r1.pdfjsChecks?.wasm?.contentType === 'application/wasm' &&
    r1.externalOpenBlocked === true &&
    r1.externalNavBlocked === true &&
    (r1.blockedExternalCalls ?? 0) > 0 &&
    r1.storageWriteOk === true &&
    r2.storagePersistedAcrossRelaunch === true &&
    r2.idbPersistedAcrossRelaunch === true &&
    r1.consoleErrors?.length === 0 &&
    r1.pageErrors?.length === 0 &&
    r1.cspViolations?.length === 0 &&
    r2.consoleErrors?.length === 0 &&
    r2.pageErrors?.length === 0 &&
    r2.cspViolations?.length === 0;

  console.log(
    JSON.stringify(
      {
        ok,
        pass1Exit: p1.status,
        pass2Exit: p2.status,
        pass1: r1,
        pass2: r2,
        screenshot: path.join(tempDir, 'electron-smoke-home.png'),
      },
      null,
      2
    )
  );
  process.exitCode = ok ? 0 : 1;
} finally {
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup race
  }
}
