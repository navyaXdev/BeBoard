import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { crc32, encodeUtf8, readBeboardZip } from '../../../src/utils/beboardArchive';
import { resolveAppProtocolRequest } from '../../electron/protocolResolver';
import { BackupManager } from '../../electron/storage/backupManager';
import { validateBeboardBuffer } from '../../electron/storage/projectValidator';
import { RecentProjectsStore, RECENT_PROJECTS_FILENAME } from '../../electron/storage/recentProjects';
import { DesktopErrorBoundary } from '../../renderer/DesktopErrorBoundary';

interface CustomZipEntry {
  name: string;
  data: Uint8Array;
  flags?: number;
  externalAttrs?: number;
  compressedSizeOverride?: number;
  uncompressedSizeOverride?: number;
}

function buildCustomZip(
  entries: CustomZipEntry[],
  options?: { diskNumber?: number }
): Uint8Array {
  const localChunks: Uint8Array[] = [];
  const centralChunks: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBytes = encodeUtf8(e.name);
    const data = e.data;
    const checksum = crc32(data);
    const compSize = e.compressedSizeOverride ?? data.byteLength;
    const uncompSize = e.uncompressedSizeOverride ?? data.byteLength;
    const flags = e.flags ?? 0x0800;
    const extAttrs = e.externalAttrs ?? 0;

    const lh = new Uint8Array(30 + nameBytes.length + data.byteLength);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, compSize, true);
    lv.setUint32(22, uncompSize, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);
    lh.set(data, 30 + nameBytes.length);
    localChunks.push(lh);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 0x0314, true); // Unix creator
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, compSize, true);
    cv.setUint32(24, uncompSize, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(38, extAttrs, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralChunks.push(ch);

    offset += lh.byteLength;
  }

  const centralSize = centralChunks.reduce((n, b) => n + b.byteLength, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, options?.diskNumber ?? 0, true);
  ev.setUint16(6, options?.diskNumber ?? 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of [...localChunks, ...centralChunks, eocd]) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

const VALID_MANIFEST = encodeUtf8(
  JSON.stringify({
    format: 'beboard-project',
    schemaVersion: 1,
    appVersion: '0.1.0',
    projectId: 'p-sec-1',
    caseName: 'Security Test',
    createdAt: 100,
    exportedAt: 100,
    assets: { images: [], documents: [], thumbnails: [] },
  })
);
const EMPTY_OBJ = encodeUtf8('{}');

describe('Task 06 — Production Security & Malicious Archive Regression Tests', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('rejects encrypted ZIP entries in both validator and reader', async () => {
    const zip = buildCustomZip([
      { name: 'manifest.json', data: VALID_MANIFEST, flags: 0x0801 },
      { name: 'project/case.json', data: EMPTY_OBJ },
      { name: 'project/board.json', data: EMPTY_OBJ },
    ]);
    expect(validateBeboardBuffer(zip).ok).toBe(false);
    await expect(readBeboardZip(zip)).rejects.toThrow(/encrypted/i);
  });

  it('rejects Unix symlink ZIP entries in both validator and reader', async () => {
    const symlinkAttrs = (0o120777 << 16) >>> 0;
    const zip = buildCustomZip([
      { name: 'manifest.json', data: VALID_MANIFEST },
      { name: 'project/case.json', data: EMPTY_OBJ },
      { name: 'project/board.json', data: EMPTY_OBJ },
      { name: 'assets/images/evil.png', data: encodeUtf8('/etc/passwd'), externalAttrs: symlinkAttrs },
    ]);
    const res = validateBeboardBuffer(zip);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('PATH_TRAVERSAL');
    await expect(readBeboardZip(zip)).rejects.toThrow(/symlink/i);
  });

  it('rejects duplicate manifest.json entries to block parser differentials', async () => {
    const zip = buildCustomZip([
      { name: 'manifest.json', data: VALID_MANIFEST },
      { name: 'manifest.json', data: encodeUtf8('{"format":"evil"}') },
      { name: 'project/case.json', data: EMPTY_OBJ },
      { name: 'project/board.json', data: EMPTY_OBJ },
    ]);
    expect(validateBeboardBuffer(zip).ok).toBe(false);
    await expect(readBeboardZip(zip)).rejects.toThrow(/duplicate/i);
  });

  it('rejects multi-disk ZIP archives and STORE size mismatches', async () => {
    const multiDisk = buildCustomZip(
      [
        { name: 'manifest.json', data: VALID_MANIFEST },
        { name: 'project/case.json', data: EMPTY_OBJ },
        { name: 'project/board.json', data: EMPTY_OBJ },
      ],
      { diskNumber: 1 }
    );
    expect(validateBeboardBuffer(multiDisk).ok).toBe(false);
    await expect(readBeboardZip(multiDisk)).rejects.toThrow(/multi-disk/i);

    const mismatch = buildCustomZip([
      { name: 'manifest.json', data: VALID_MANIFEST, uncompressedSizeOverride: 9999 },
      { name: 'project/case.json', data: EMPTY_OBJ },
      { name: 'project/board.json', data: EMPTY_OBJ },
    ]);
    expect(validateBeboardBuffer(mismatch).ok).toBe(false);
    await expect(readBeboardZip(mismatch)).rejects.toThrow(/size mismatch/i);
  });

  it('strips poisoned paths from tampered recent-projects.json', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beboard-recent-sec-'));
    tempDirs.push(tmp);
    const validPath = path.join(tmp, 'legit.beboard');
    fs.writeFileSync(
      path.join(tmp, RECENT_PROJECTS_FILENAME),
      JSON.stringify({
        version: 1,
        projects: [
          { projectId: 'ok', name: 'Legit', filePath: validPath, lastOpenedAt: 20, lastModifiedAt: 20 },
          { projectId: 'bad1', name: 'UNC', filePath: '\\\\evil\\share\\a.beboard', lastOpenedAt: 19, lastModifiedAt: 19 },
          { projectId: 'bad2', name: 'Exe', filePath: 'C:\\Windows\\System32\\cmd.exe', lastOpenedAt: 18, lastModifiedAt: 18 },
          { projectId: 'bad3', name: 'Reserved', filePath: 'C:\\temp\\CON.beboard', lastOpenedAt: 17, lastModifiedAt: 17 },
        ],
      }),
      'utf8'
    );

    const store = new RecentProjectsStore(tmp);
    const list = store.list();
    expect(list).toHaveLength(1);
    expect(list[0].projectId).toBe('ok');
  });

  it('blocks backup creation from invalid or non-existent source files safely', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beboard-backup-sec-'));
    tempDirs.push(tmp);
    const badFile = path.join(tmp, 'corrupt.beboard');
    fs.writeFileSync(badFile, Buffer.from('not-a-zip'));

    const mgr = new BackupManager(path.join(tmp, 'backups'));
    expect(await mgr.createBackupFromExistingFile('proj-1', badFile)).toBeNull();
    expect(await mgr.createBackupFromExistingFile('proj-1', path.join(tmp, 'missing.beboard'))).toBeNull();
  });

  it('blocks advanced app://beboard protocol traversal and method abuse', () => {
    const root = path.resolve(os.tmpdir(), 'beboard-dist');
    const badCases = [
      { url: 'app://beboard/%252e%252e/windows/win.ini', method: 'GET' },
      { url: 'app://beboard/assets\\..\\secret.txt', method: 'GET' },
      { url: 'app://beboard/C:/Windows/win.ini', method: 'GET' },
      { url: 'app://beboard/index.html%00.png', method: 'GET' },
      { url: 'app://beboard/', method: 'POST' },
      { url: 'https://evil.example/', method: 'GET' },
    ];
    for (const c of badCases) {
      const res = resolveAppProtocolRequest({ url: c.url, method: c.method, distRoot: root });
      expect(res.ok).toBe(false);
    }
  });

  it('renders DesktopErrorBoundary fallback safely on error state', () => {
    const state = DesktopErrorBoundary.getDerivedStateFromError(new Error('GPU boom'));
    expect(state).toEqual({ hasError: true, message: 'GPU boom' });

    const instance = new DesktopErrorBoundary({
      children: createElement('div', null, 'child'),
    });
    instance.state = state;
    const html = renderToStaticMarkup(instance.render() as never);
    expect(html).toContain('BeBoard Needs to Reload');
    expect(html).toContain('GPU boom');
  });
});
