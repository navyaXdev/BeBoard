import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { APP_ID, APP_ORIGIN } from './shared/ipcChannels';
import { createAppLogger } from './logger';
import {
  createMainWindow,
  installWebContentsSecurity,
  registerAppProtocolHandler,
  registerBeboardScheme,
  registerDesktopIpcHandlers,
  resolveDistRoot,
  resolveProjectRoot,
} from './appWindow';

/**
 * Unpackaged automated smoke runner exercising the real production `app://beboard/`
 * renderer, preload bridge, CSP, security handlers, pdf.js assets, WebGL2, and
 * storage persistence across relaunch using a throwaway userData directory in temp/.
 *
 * Excluded from packaged app builds.
 */
if (app.isPackaged) {
  console.error('Smoke runner must only run unpackaged.');
  app.exit(1);
}

const isSecondPass = process.env.BEBOARD_SMOKE_PASS === '2';
const projectRoot = resolveProjectRoot();
const smokeUserData = process.env.BEBOARD_SMOKE_USER_DATA
  ? path.resolve(process.env.BEBOARD_SMOKE_USER_DATA)
  : path.join(projectRoot, 'app', 'temp', `electron-smoke-userdata-${Date.now()}`);
const screenshotPath = path.join(projectRoot, 'app', 'temp', 'electron-smoke-home.png');

app.setName('BeBoard (Smoke)');
app.setPath('userData', smokeUserData);
app.setAppUserModelId(APP_ID);
registerBeboardScheme();

interface SmokeCheckResults {
  pass: number;
  origin: string;
  rootHasChildren: boolean;
  title: string;
  requireType: string;
  processType: string;
  desktopApiExists: boolean;
  desktopApiFrozen: boolean;
  desktopApiKeys: string[];
  appInfo: unknown;
  webgl2Ok: boolean;
  webgl2Renderer: string | null;
  pdfjsChecks: Record<string, { status: number; contentType: string | null }>;
  externalOpenBlocked: boolean;
  externalNavBlocked: boolean;
  storageWriteOk?: boolean;
  storagePersistedAcrossRelaunch?: boolean;
  idbPersistedAcrossRelaunch?: boolean;
  consoleErrors: string[];
  pageErrors: string[];
  cspViolations: string[];
}

const consoleErrors: string[] = [];
const pageErrors: string[] = [];
const cspViolations: string[] = [];
const blockedExternalUrls: string[] = [];

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function removeDirSafe(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup
  }
}

app.whenReady().then(async () => {
  const logger = createAppLogger(path.join(smokeUserData, 'logs'));
  const distRoot = resolveDistRoot();

  if (!fs.existsSync(path.join(distRoot, 'index.html'))) {
    console.error(JSON.stringify({ ok: false, error: `Missing ${path.join(distRoot, 'index.html')}. Run npm run build first.` }));
    app.exit(1);
    return;
  }

  registerAppProtocolHandler(distRoot, logger);
  installWebContentsSecurity(APP_ORIGIN, logger, {
    openExternalFn: (url) => {
      blockedExternalUrls.push(url);
    },
  });

  let mainWindow: BrowserWindow | null = null;
  registerDesktopIpcHandlers({
    getMainWindow: () => mainWindow,
    allowedOrigin: APP_ORIGIN,
    logger,
  });

  mainWindow = createMainWindow({
    target: { mode: 'prod', loadUrl: `${APP_ORIGIN}/`, allowedOrigin: APP_ORIGIN },
    logger,
    showOnReady: false,
  });

  mainWindow.webContents.on('console-message', (details) => {
    const msg = details.message ?? '';
    if (/Refused to |Content Security Policy/i.test(msg)) {
      cspViolations.push(msg);
    } else if (details.level === 'error') {
      consoleErrors.push(msg);
    }
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    if (code === -3) return;
    pageErrors.push(`did-fail-load(${code}): ${desc} [${url}]`);
  });

  await new Promise<void>((resolve) => {
    mainWindow!.webContents.once('did-finish-load', () => resolve());
  });
  await wait(1200);

  // Pick one real cmap, standard font, and wasm asset from dist/pdfjs
  const findFirst = (relDir: string, ext: string): string | null => {
    const dir = path.join(distRoot, 'pdfjs', relDir);
    if (!fs.existsSync(dir)) return null;
    const hit = fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith(ext));
    return hit ? `/pdfjs/${relDir}/${hit}` : null;
  };
  const pdfAssets = {
    cmap: findFirst('cmaps', '.bcmap'),
    font: findFirst('standard_fonts', '.pfb') ?? findFirst('standard_fonts', '.ttf'),
    wasm: findFirst('wasm', '.wasm'),
  };

  const results = (await mainWindow.webContents.executeJavaScript(`
    (async () => {
      const api = window.beboardDesktop;
      const appInfo = api ? await api.getAppInfo() : null;
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2');
      let webgl2Renderer = null;
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        webgl2Renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      }

      const assetUrls = ${JSON.stringify(pdfAssets)};
      const pdfjsChecks = {};
      for (const [k, url] of Object.entries(assetUrls)) {
        if (!url) { pdfjsChecks[k] = { status: -1, contentType: null }; continue; }
        const res = await fetch(url);
        pdfjsChecks[k] = { status: res.status, contentType: res.headers.get('content-type') };
      }

      // Test window.open block
      const popup = window.open('https://example.com/smoke-test');

      // Test non-beboard localStorage + IndexedDB persistence
      const TEST_KEY = '__smoke_persist_test__';
      const DB_NAME = '__smoke_idb_test__';
      const isPass2 = ${JSON.stringify(isSecondPass)};
      let storageWriteOk = undefined;
      let storagePersistedAcrossRelaunch = undefined;
      let idbPersistedAcrossRelaunch = undefined;

      const openDb = () => new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      if (!isPass2) {
        localStorage.setItem(TEST_KEY, 'persisted-ok');
        const db = await openDb();
        await new Promise((res, rej) => {
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put('idb-ok', 'k');
          tx.oncomplete = res;
          tx.onerror = () => rej(tx.error);
        });
        db.close();
        storageWriteOk = localStorage.getItem(TEST_KEY) === 'persisted-ok';
      } else {
        storagePersistedAcrossRelaunch = localStorage.getItem(TEST_KEY) === 'persisted-ok';
        const db = await openDb();
        const val = await new Promise((res, rej) => {
          const tx = db.transaction('kv', 'readonly');
          const rq = tx.objectStore('kv').get('k');
          rq.onsuccess = () => res(rq.result);
          rq.onerror = () => rej(rq.error);
        });
        db.close();
        idbPersistedAcrossRelaunch = val === 'idb-ok';
      }

      return {
        pass: isPass2 ? 2 : 1,
        origin: location.origin,
        rootHasChildren: (document.getElementById('root')?.children.length ?? 0) > 0,
        title: document.title,
        requireType: typeof require,
        processType: typeof process,
        desktopApiExists: Boolean(api),
        desktopApiFrozen: api ? Object.isFrozen(api) : false,
        desktopApiKeys: api ? Object.keys(api).sort() : [],
        appInfo,
        webgl2Ok: Boolean(gl),
        webgl2Renderer,
        pdfjsChecks,
        externalOpenBlocked: popup === null,
        externalNavBlocked: location.origin === 'app://beboard',
        storageWriteOk,
        storagePersistedAcrossRelaunch,
        idbPersistedAcrossRelaunch,
      };
    })()
  `)) as SmokeCheckResults;

  // Attempt blocked external navigation directly
  await mainWindow.webContents.executeJavaScript(`
    try { location.href = 'https://example.com/blocked-nav'; } catch {}
  `);
  await wait(350);
  results.externalNavBlocked = mainWindow.webContents.getURL().startsWith(`${APP_ORIGIN}/`);
  results.consoleErrors = consoleErrors;
  results.pageErrors = pageErrors;
  results.cspViolations = cspViolations;

  const outFile = process.env.BEBOARD_SMOKE_OUT;
  const payload = {
    ...results,
    blockedExternalCalls: blockedExternalUrls.length,
  };

  if (!isSecondPass) {
    try {
      const img = await mainWindow.webContents.capturePage();
      fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
      fs.writeFileSync(screenshotPath, img.toPNG());
    } catch (err) {
      results.pageErrors.push(`capturePage failed: ${String(err)}`);
    }
  }

  if (outFile) {
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, JSON.stringify(payload), 'utf8');
    } catch {
      // Fallback to stdout
    }
  }
  console.log(JSON.stringify(payload));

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
  const ok = !isSecondPass
    ? results.origin === APP_ORIGIN &&
      results.rootHasChildren &&
      results.requireType === 'undefined' &&
      results.processType === 'undefined' &&
      results.desktopApiExists &&
      results.desktopApiFrozen &&
      JSON.stringify(results.desktopApiKeys) === JSON.stringify(expectedKeys) &&
      results.webgl2Ok &&
      results.pdfjsChecks.cmap?.status === 200 &&
      results.pdfjsChecks.font?.status === 200 &&
      results.pdfjsChecks.wasm?.status === 200 &&
      results.pdfjsChecks.wasm?.contentType === 'application/wasm' &&
      results.externalOpenBlocked &&
      results.externalNavBlocked &&
      blockedExternalUrls.length > 0 &&
      results.storageWriteOk === true &&
      results.consoleErrors.length === 0 &&
      results.pageErrors.length === 0 &&
      results.cspViolations.length === 0
    : results.storagePersistedAcrossRelaunch === true &&
      results.idbPersistedAcrossRelaunch === true &&
      results.consoleErrors.length === 0 &&
      results.pageErrors.length === 0 &&
      results.cspViolations.length === 0;

  mainWindow.destroy();
  app.exit(ok ? 0 : 1);
}).catch((err) => {
  if (!process.env.BEBOARD_SMOKE_USER_DATA) {
    removeDirSafe(smokeUserData);
  }
  console.error(JSON.stringify({ ok: false, error: String(err) }));
  app.exit(1);
});
