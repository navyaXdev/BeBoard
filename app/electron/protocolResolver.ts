import path from 'node:path';
import { APP_HOST, APP_SCHEME } from './shared/ipcChannels';

export const MIME_TYPE_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.icc': 'application/vnd.iccprofile',
  '.txt': 'text/plain; charset=utf-8',
};

export type ProtocolResolution =
  | {
      ok: true;
      relativePath: string;
      resolvedPath: string;
      contentType: string;
      isHtml: boolean;
      allowSpaFallback: boolean;
    }
  | {
      ok: false;
      status: 400 | 403 | 404 | 405;
      reason: string;
    };

/**
 * Pure resolver for `app://beboard/*` requests into the bundled `dist/` root.
 * Strictly blocks:
 * - non-GET/HEAD methods
 * - wrong scheme or host
 * - traversal (`..`, encoded `%2e%2e`, backslashes, drive letters, UNC, null bytes)
 * - paths escaping `distRoot`
 * Rules:
 * - `/` maps to `index.html`
 * - extension-less unknown paths fall back to `index.html` (`allowSpaFallback: true`)
 * - missing files with an extension return 404 (`allowSpaFallback: false`)
 */
export function resolveAppProtocolRequest(params: {
  url: string;
  method: string;
  distRoot: string;
}): ProtocolResolution {
  const method = params.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return { ok: false, status: 405, reason: 'Method not allowed.' };
  }

  // Inspect the raw URL string BEFORE `new URL()` normalizes away `..` or `\`
  const authorityPrefix = `${APP_SCHEME}://${APP_HOST}`;
  const rawAfterAuthority = params.url.slice(authorityPrefix.length).split(/[?#]/)[0] ?? '';
  if (
    params.url.toLowerCase().startsWith(authorityPrefix) &&
    (rawAfterAuthority.includes('..') ||
      rawAfterAuthority.includes('\\') ||
      rawAfterAuthority.includes('\0') ||
      rawAfterAuthority.startsWith('//') ||
      /\/[a-zA-Z]:/.test(rawAfterAuthority) ||
      /%2e/i.test(rawAfterAuthority) ||
      /%5c/i.test(rawAfterAuthority) ||
      /%00/.test(rawAfterAuthority))
  ) {
    return { ok: false, status: 403, reason: 'Forbidden raw path sequence.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(params.url);
  } catch {
    return { ok: false, status: 400, reason: 'Malformed URL.' };
  }

  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.hostname.toLowerCase() !== APP_HOST) {
    return { ok: false, status: 403, reason: 'Disallowed scheme or host.' };
  }

  const rawPathname = parsed.pathname;
  // Inspect raw pathname BEFORE decoding to catch encoded slashes/backslashes/dots/nulls
  if (
    rawPathname.includes('\\') ||
    /%5c/i.test(rawPathname) ||
    /%00/.test(rawPathname) ||
    rawPathname.includes('\0')
  ) {
    return { ok: false, status: 403, reason: 'Invalid path characters.' };
  }

  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return { ok: false, status: 400, reason: 'Invalid URL encoding.' };
  }

  // Decode twice check against double-encoded traversal (%252e%252e)
  if (
    decoded.includes('\0') ||
    decoded.includes('\\') ||
    decoded.startsWith('//') ||
    /^\/[a-zA-Z]:/.test(decoded) ||
    /%2e/i.test(decoded) ||
    /%5c/i.test(decoded)
  ) {
    return { ok: false, status: 403, reason: 'Forbidden path sequence.' };
  }

  const segments = decoded.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      return { ok: false, status: 403, reason: 'Path traversal blocked.' };
    }
    if (/^[a-zA-Z]:$/.test(seg)) {
      return { ok: false, status: 403, reason: 'Drive letter path blocked.' };
    }
  }

  const cleanedRel = decoded === '/' || decoded === ''
    ? 'index.html'
    : decoded.replace(/^\/+/, '').replace(/\/+$/, '');

  const relativePath = cleanedRel.length === 0 ? 'index.html' : path.posix.normalize(cleanedRel);
  if (relativePath === '..' || relativePath.startsWith('../') || path.posix.isAbsolute(relativePath)) {
    return { ok: false, status: 403, reason: 'Path escapes root.' };
  }

  const rootResolved = path.resolve(params.distRoot);
  const fullResolved = path.resolve(rootResolved, relativePath);
  const relCheck = path.relative(rootResolved, fullResolved);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    return { ok: false, status: 403, reason: 'Resolved path escapes dist root.' };
  }

  const ext = path.posix.extname(relativePath).toLowerCase();
  const hasExtension = ext.length > 0;
  const contentType = MIME_TYPE_BY_EXT[ext] ?? 'application/octet-stream';

  return {
    ok: true,
    relativePath,
    resolvedPath: fullResolved,
    contentType,
    isHtml: ext === '.html',
    allowSpaFallback: !hasExtension,
  };
}

export function getMimeTypeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPE_BY_EXT[ext] ?? 'application/octet-stream';
}
