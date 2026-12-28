import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAppProtocolRequest } from '../../electron/protocolResolver';

const DIST = path.resolve('E:/WORKPLACE/BeBoard/dist');

describe('Desktop app:// Protocol Path Resolver', () => {
  it('maps root and clean assets with accurate MIME types', () => {
    const root = resolveAppProtocolRequest({ url: 'app://beboard/', method: 'GET', distRoot: DIST });
    expect(root.ok).toBe(true);
    if (root.ok) {
      expect(root.relativePath).toBe('index.html');
      expect(root.isHtml).toBe(true);
      expect(root.contentType).toContain('text/html');
    }

    const wasm = resolveAppProtocolRequest({
      url: 'app://beboard/pdfjs/wasm/openjpeg.wasm',
      method: 'GET',
      distRoot: DIST,
    });
    expect(wasm.ok).toBe(true);
    if (wasm.ok) {
      expect(wasm.contentType).toBe('application/wasm');
      expect(wasm.allowSpaFallback).toBe(false);
      expect(wasm.isHtml).toBe(false);
    }

    const cmap = resolveAppProtocolRequest({
      url: 'app://beboard/pdfjs/cmaps/Adobe-GB1-0.bcmap',
      method: 'HEAD',
      distRoot: DIST,
    });
    expect(cmap.ok).toBe(true);
    if (cmap.ok) {
      expect(cmap.contentType).toBe('application/octet-stream');
    }

    const spa = resolveAppProtocolRequest({
      url: 'app://beboard/cases/overview',
      method: 'GET',
      distRoot: DIST,
    });
    expect(spa.ok).toBe(true);
    if (spa.ok) {
      expect(spa.allowSpaFallback).toBe(true);
    }
  });

  it('blocks disallowed methods, wrong scheme/host, and all traversal vectors', () => {
    expect(resolveAppProtocolRequest({ url: 'app://beboard/', method: 'POST', distRoot: DIST })).toMatchObject({
      ok: false,
      status: 405,
    });
    expect(resolveAppProtocolRequest({ url: 'app://other/index.html', method: 'GET', distRoot: DIST })).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(resolveAppProtocolRequest({ url: 'https://beboard/index.html', method: 'GET', distRoot: DIST })).toMatchObject({
      ok: false,
      status: 403,
    });

    const badUrls = [
      'app://beboard/../../../windows/win.ini',
      'app://beboard/%2e%2e/package.json',
      'app://beboard/%252e%252e/package.json',
      'app://beboard/assets\\..\\package.json',
      'app://beboard/assets%5csecret.txt',
      'app://beboard/C:/Windows/win.ini',
      'app://beboard//server/share/file.txt',
      'app://beboard/assets/logo.png%00.html',
    ];
    for (const url of badUrls) {
      const res = resolveAppProtocolRequest({ url, method: 'GET', distRoot: DIST });
      expect(res.ok, `Expected blocked for ${url}`).toBe(false);
    }
  });
});
