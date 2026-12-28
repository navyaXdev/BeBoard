import { APP_ORIGIN, APP_SCHEME } from './shared/ipcChannels';

export const EXTERNAL_URL_MAX_LENGTH = 2048;

export const PRODUCTION_CSP_DIRECTIVES = [
  "default-src 'self'",
  // Exact SHA-256 hash of index.html's theme-init inline script (avoids 'unsafe-inline').
  "script-src 'self' 'wasm-unsafe-eval' 'sha256-Ynt6nsRBs+Kak2GRCVMYhy+QX17WqXQOXM6h3AfFxr0='",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
] as const;

export const PRODUCTION_CSP_HEADER = PRODUCTION_CSP_DIRECTIVES.join('; ');

/**
 * Permissions explicitly allowed by BeBoard's audit.
 * - `fullscreen`: used by Toolbar.tsx (`document.documentElement.requestFullscreen()`).
 * Clipboard uses DOM `paste` events only, NOT the async permission-gated clipboard API.
 */
export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set(['fullscreen']);

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Pure validator for external URLs opened in the system browser.
 * Strictly allows `https:` only, no credentials, length <= 2048, non-empty hostname,
 * and no control characters.
 */
export function validateExternalHttpsUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  if (rawUrl.length === 0 || rawUrl.length > EXTERNAL_URL_MAX_LENGTH) return null;
  if (CONTROL_CHAR_RE.test(rawUrl)) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (!parsed.hostname || parsed.hostname.trim().length === 0) return null;
  return parsed.toString();
}

/**
 * Checks whether a candidate dev server URL is a valid loopback HTTP origin.
 */
export function parseLoopbackDevOrigin(rawUrl: string | undefined): {
  url: string;
  origin: string;
} | null {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) return null;
  if (CONTROL_CHAR_RE.test(rawUrl)) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return null;

  return {
    url: parsed.toString(),
    origin: parsed.origin,
  };
}

export interface RendererTarget {
  mode: 'dev' | 'prod';
  loadUrl: string;
  allowedOrigin: string;
}

/**
 * Resolves the renderer entry URL & strict allowed origin.
 * Packaged apps ALWAYS ignore `VITE_DEV_SERVER_URL` and serve `app://beboard/`.
 */
export function resolveRendererTarget(params: {
  isPackaged: boolean;
  devServerUrl?: string;
}): RendererTarget {
  if (!params.isPackaged) {
    const dev = parseLoopbackDevOrigin(params.devServerUrl);
    if (dev) {
      return {
        mode: 'dev',
        loadUrl: dev.url,
        allowedOrigin: dev.origin,
      };
    }
  }
  return {
    mode: 'prod',
    loadUrl: `${APP_ORIGIN}/`,
    allowedOrigin: APP_ORIGIN,
  };
}

export function extractOrigin(rawUrl: string | undefined): string | null {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === `${APP_SCHEME}:` && parsed.hostname) {
      return `${parsed.protocol}//${parsed.host}`.toLowerCase();
    }
    if (parsed.origin && parsed.origin !== 'null') {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Navigation policy: allows ONLY the configured app origin.
 */
export function isNavigationAllowed(targetUrl: string, allowedOrigin: string): boolean {
  const origin = extractOrigin(targetUrl);
  return origin !== null && origin === allowedOrigin;
}

/**
 * Permission policy: deny-by-default. Allows ONLY audited permissions
 * from the main frame of the allowed app origin.
 */
export function isPermissionAllowed(params: {
  permission: string;
  requestingOrigin: string | undefined;
  isMainFrame: boolean;
  allowedOrigin: string;
}): boolean {
  if (!params.isMainFrame) return false;
  if (!ALLOWED_PERMISSIONS.has(params.permission)) return false;
  const normalizedOrigin = extractOrigin(params.requestingOrigin) ?? params.requestingOrigin;
  return normalizedOrigin === params.allowedOrigin;
}

export interface SenderValidationInput {
  hasSenderFrame: boolean;
  isMainFrame: boolean;
  matchesMainWindow: boolean;
  frameUrl: string | undefined;
  allowedOrigin: string;
}

/**
 * Validates every IPC call sender before executing privileged handlers.
 */
export function isIpcSenderAllowed(input: SenderValidationInput): boolean {
  if (!input.hasSenderFrame) return false;
  if (!input.isMainFrame) return false;
  if (!input.matchesMainWindow) return false;
  const origin = extractOrigin(input.frameUrl);
  return origin !== null && origin === input.allowedOrigin;
}

/**
 * Hand-written payload validator for `desktop:open-external`.
 */
export function parseOpenExternalPayload(
  payload: unknown
): { ok: true; url: string } | { ok: false; error: string } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Invalid request payload.' };
  }
  const candidate = (payload as Record<string, unknown>).url;
  const safeUrl = validateExternalHttpsUrl(candidate);
  if (!safeUrl) {
    return { ok: false, error: 'Only valid https URLs may be opened externally.' };
  }
  return { ok: true, url: safeUrl };
}

/**
 * Simple sliding-window rate limiter (e.g., max 5 external opens per 10s).
 */
export function createRateLimiter(maxEvents: number, windowMs: number) {
  const timestamps: number[] = [];
  return {
    allow(nowMs = Date.now()): boolean {
      const cutoff = nowMs - windowMs;
      while (timestamps.length > 0 && timestamps[0] <= cutoff) {
        timestamps.shift();
      }
      if (timestamps.length >= maxEvents) return false;
      timestamps.push(nowMs);
      return true;
    },
    reset(): void {
      timestamps.length = 0;
    },
  };
}

export interface SecureWindowSize {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}

export function computeInitialWindowSize(workAreaWidth: number, workAreaHeight: number): SecureWindowSize {
  const minWidth = 960;
  const minHeight = 600;
  const width = Math.max(minWidth, Math.min(1440, Math.round(workAreaWidth * 0.9)));
  const height = Math.max(minHeight, Math.min(900, Math.round(workAreaHeight * 0.9)));
  return { width, height, minWidth, minHeight };
}

export interface SecureWebPreferences {
  preload: string;
  nodeIntegration: false;
  contextIsolation: true;
  sandbox: true;
  webSecurity: true;
  allowRunningInsecureContent: false;
  webviewTag: false;
  devTools: boolean;
}

/**
 * Pure factory enforcing mandatory Electron security flags.
 */
export function createBrowserWindowOptions(params: {
  preloadPath: string;
  iconPath?: string;
  workAreaWidth: number;
  workAreaHeight: number;
  isPackaged: boolean;
  initialBounds?: {
    width: number;
    height: number;
    x?: number;
    y?: number;
  };
  maxWidth?: number;
  maxHeight?: number;
}) {
  const size = computeInitialWindowSize(params.workAreaWidth, params.workAreaHeight);
  const webPreferences: SecureWebPreferences = {
    preload: params.preloadPath,
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    devTools: !params.isPackaged,
  };

  const width = params.initialBounds?.width ?? size.width;
  const height = params.initialBounds?.height ?? size.height;
  const hasPos =
    typeof params.initialBounds?.x === 'number' &&
    typeof params.initialBounds?.y === 'number';

  return {
    width,
    height,
    ...(hasPos ? { x: params.initialBounds!.x, y: params.initialBounds!.y } : { center: true }),
    minWidth: size.minWidth,
    minHeight: size.minHeight,
    ...(typeof params.maxWidth === 'number' ? { maxWidth: params.maxWidth } : {}),
    ...(typeof params.maxHeight === 'number' ? { maxHeight: params.maxHeight } : {}),
    show: false,
    backgroundColor: '#121815',
    title: 'BeBoard',
    icon: params.iconPath,
    autoHideMenuBar: false,
    webPreferences,
  };
}
