import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkReleasePreflight } from '../../scripts/validate-release-preflight.mjs';
import {
  computeSha512Base64,
  parseLatestYml,
  validateReleaseArtifacts,
} from '../../scripts/validate-release-artifacts.mjs';

function makeMinimalAsar(files: Record<string, string>): Buffer {
  const tree: { files: Record<string, { size: number; offset: string }> } = { files: {} };
  const chunks: Buffer[] = [];
  let offset = 0;

  const insert = (root: { files: Record<string, unknown> }, parts: string[], data: Buffer) => {
    const [head, ...rest] = parts;
    if (rest.length === 0) {
      root.files[head] = { size: data.length, offset: String(offset) };
      chunks.push(data);
      offset += data.length;
      return;
    }
    if (!root.files[head]) root.files[head] = { files: {} };
    insert(root.files[head] as { files: Record<string, unknown> }, rest, data);
  };

  for (const [rel, content] of Object.entries(files)) {
    insert(tree as { files: Record<string, unknown> }, rel.split('/'), Buffer.from(content, 'utf8'));
  }

  const jsonBuf = Buffer.from(JSON.stringify(tree), 'utf8');
  const header = Buffer.alloc(16);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(jsonBuf.length + 8, 4);
  header.writeUInt32LE(jsonBuf.length + 4, 8);
  header.writeUInt32LE(jsonBuf.length, 12);
  return Buffer.concat([header, jsonBuf, ...chunks]);
}

describe('Task 05 — Windows Installer & Release Pipeline', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes release preflight against the real repository configuration', () => {
    const rootDir = process.cwd();
    const res = checkReleasePreflight(rootDir);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.version).toBe('0.1.0');
    expect(res.buildNumber).toBeGreaterThan(0);
  });

  it('rejects unsafe electron-builder invariants in preflight validation', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beboard-preflight-'));
    tempDirs.push(tmp);
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: 'not-semver' }), 'utf8');

    const res = checkReleasePreflight(tmp);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e: string) => e.includes('Invalid semantic version'))).toBe(true);
    expect(res.errors.some((e: string) => e.includes('versionInfo.ts'))).toBe(true);
    expect(res.errors.some((e: string) => e.includes('electron-builder.yml'))).toBe(true);
  });

  it('validates electron-builder.yml safety, branding, and NSIS upgrade defaults', () => {
    const yaml = fs.readFileSync(path.join(process.cwd(), 'app', 'config', 'electron-builder.yml'), 'utf8');
    expect(yaml).toMatch(/^appId:\s*com\.beboard\.desktop$/m);
    expect(yaml).toMatch(/^productName:\s*BeBoard$/m);
    expect(yaml).toMatch(/^asar:\s*true$/m);
    expect(yaml).toMatch(/oneClick:\s*false/m);
    expect(yaml).toMatch(/allowToChangeInstallationDirectory:\s*true/m);
    expect(yaml).toMatch(/deleteAppDataOnUninstall:\s*false/m);
    expect(yaml).toMatch(/createDesktopShortcut:\s*true/m);
    expect(yaml).toMatch(/createStartMenuShortcut:\s*true/m);
    expect(yaml).toMatch(/runAfterFinish:\s*true/m);
    expect(yaml).toMatch(/verifyUpdateCodeSignature:\s*true/m);
    expect(yaml).toMatch(/differentialPackage:\s*true/m);
    expect(yaml).toMatch(/owner:\s*navyaXdev/m);
    expect(yaml).toMatch(/repo:\s*BeBoard/m);
    expect(yaml).not.toMatch(/^\s+license:/m);
  });

  it('parses latest.yml and validates release artifacts including SHA-512 and ASAR contents', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beboard-artifacts-'));
    tempDirs.push(tmp);
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: '1.2.3' }), 'utf8');

    const unpacked = path.join(tmp, 'app', 'release', 'win-unpacked');
    const resources = path.join(unpacked, 'resources');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(unpacked, 'BeBoard.exe'), Buffer.from('MZ-dummy-exe'));
    fs.writeFileSync(
      path.join(resources, 'app.asar'),
      makeMinimalAsar({
        'dist/index.html': '<html></html>',
        'app/dist-electron/main.cjs': '// main',
        'app/dist-electron/preload.cjs': '// preload',
        'package.json': '{}',
      })
    );
    fs.writeFileSync(
      path.join(resources, 'app-update.yml'),
      'provider: github\nowner: navyaXdev\nrepo: BeBoard\n',
      'utf8'
    );

    const installerName = 'BeBoard-Setup-1.2.3.exe';
    const installerPath = path.join(tmp, 'app', 'release', installerName);
    const installerBytes = Buffer.from('installer-payload-bytes');
    fs.writeFileSync(installerPath, installerBytes);
    fs.writeFileSync(`${installerPath}.blockmap`, Buffer.from('blockmap-bytes'));

    const expectedSha = crypto.createHash('sha512').update(installerBytes).digest('base64');
    expect(computeSha512Base64(installerPath)).toBe(expectedSha);

    const latestYml = [
      'version: 1.2.3',
      `path: ${installerName}`,
      `sha512: ${expectedSha}`,
      'releaseDate: "2026-12-28T00:00:00.000Z"',
    ].join('\n');
    fs.writeFileSync(path.join(tmp, 'app', 'release', 'latest.yml'), latestYml, 'utf8');

    expect(parseLatestYml(latestYml)).toEqual({
      version: '1.2.3',
      path: installerName,
      sha512: expectedSha,
      releaseDate: '2026-12-28T00:00:00.000Z',
    });

    const okReport = validateReleaseArtifacts(tmp, 'dist');
    expect(okReport.ok).toBe(true);
    expect(okReport.errors).toEqual([]);

    // Tampered SHA-512 must fail validation
    fs.writeFileSync(
      path.join(tmp, 'app', 'release', 'latest.yml'),
      latestYml.replace(expectedSha, 'BADHASH=='),
      'utf8'
    );
    const badShaReport = validateReleaseArtifacts(tmp, 'dist');
    expect(badShaReport.ok).toBe(false);
    expect(badShaReport.errors.some((e: string) => e.includes('sha512'))).toBe(true);
  });

  it('rejects app.asar archives that leak node_modules entries', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'beboard-asar-leak-'));
    tempDirs.push(tmp);
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: '1.0.0' }), 'utf8');
    const resources = path.join(tmp, 'app', 'release', 'win-unpacked', 'resources');
    fs.mkdirSync(resources, { recursive: true });
    fs.writeFileSync(path.join(tmp, 'app', 'release', 'win-unpacked', 'BeBoard.exe'), Buffer.from('MZ'));
    fs.writeFileSync(
      path.join(resources, 'app.asar'),
      makeMinimalAsar({
        'dist/index.html': '<html></html>',
        'app/dist-electron/main.cjs': '// main',
        'app/dist-electron/preload.cjs': '// preload',
        'package.json': '{}',
        'node_modules/evil/index.js': 'module.exports = 1;',
      })
    );

    const res = validateReleaseArtifacts(tmp, 'dir');
    expect(res.ok).toBe(false);
    expect(res.errors.some((e: string) => e.includes('node_modules'))).toBe(true);
  });
});
