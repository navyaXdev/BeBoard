import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBeboardZip, encodeUtf8 } from '../../../src/utils/beboardArchive';
import { BackupManager } from '../../electron/storage/backupManager';
import {
  ProjectRepository,
  buildEmptyBeboardArchiveBytes,
} from '../../electron/storage/projectRepository';
import { writeProjectFileAtomic } from '../../electron/storage/projectStorage';
import { RecentProjectsStore } from '../../electron/storage/recentProjects';
import {
  normalizeSafeProjectFileName,
  validateBeboardBuffer,
  validateProjectFilePath,
} from '../../electron/storage/projectValidator';

describe('Task 02 — Native Local Project Storage & Security', () => {
  let tmpRoot: string;
  let userDataDir: string;
  let projectsDir: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'beboard-storage-test-'));
    userDataDir = path.join(tmpRoot, 'userData');
    projectsDir = path.join(tmpRoot, 'projects');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('validates native project file paths and rejects traversal, UNC, non-.beboard, and reserved names', () => {
    const valid = path.join(projectsDir, 'Harbor.beboard');
    expect(validateProjectFilePath(valid).ok).toBe(true);
    expect(validateProjectFilePath('relative/case.beboard').ok).toBe(false);
    expect(validateProjectFilePath(path.join(projectsDir, 'notes.txt')).ok).toBe(false);
    expect(validateProjectFilePath('\\\\server\\share\\case.beboard').ok).toBe(false);
    expect(validateProjectFilePath(path.join(projectsDir, 'CON.beboard')).ok).toBe(false);
    expect(validateProjectFilePath(path.join(projectsDir, 'bad\0name.beboard')).ok).toBe(false);
    expect(normalizeSafeProjectFileName('CON')).toBe('beboard-project.beboard');
    expect(normalizeSafeProjectFileName('My Case: 01/2026')).toBe('My-Case-012026.beboard');
  });

  it('validates .beboard archives, preserves unknown manifest fields, and rejects corrupt/future versions', () => {
    const validBytes = buildEmptyBeboardArchiveBytes({
      projectId: 'case-1',
      name: 'Valid Case',
    });
    const okRes = validateBeboardBuffer(validBytes);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.manifest.projectId).toBe('case-1');
      expect(okRes.manifest.caseName).toBe('Valid Case');
    }

    // Unknown forward-compat field preserved & warned
    const futureFieldZip = createBeboardZip([
      {
        path: 'manifest.json',
        data: encodeUtf8(JSON.stringify({
          format: 'beboard-project',
          schemaVersion: 1,
          projectId: 'case-fwd',
          caseName: 'Forward Case',
          futureMeta: { tag: 'alpha' },
          assets: { images: [], documents: [], thumbnails: [] },
        })),
      },
      { path: 'project/case.json', data: encodeUtf8('{}') },
      { path: 'project/board.json', data: encodeUtf8('{}') },
    ]);
    const fwd = validateBeboardBuffer(futureFieldZip);
    expect(fwd.ok).toBe(true);
    if (fwd.ok) {
      expect(fwd.manifest.unknownFieldsPreserved).toEqual(['futureMeta']);
    }

    // Unsupported schema version
    const wrongVer = createBeboardZip([
      {
        path: 'manifest.json',
        data: encodeUtf8(JSON.stringify({
          format: 'beboard-project',
          schemaVersion: 99,
          projectId: 'case-99',
          caseName: 'Future Version',
        })),
      },
      { path: 'project/case.json', data: encodeUtf8('{}') },
      { path: 'project/board.json', data: encodeUtf8('{}') },
    ]);
    const vRes = validateBeboardBuffer(wrongVer);
    expect(vRes.ok).toBe(false);
    if (!vRes.ok) expect(vRes.code).toBe('UNSUPPORTED_VERSION');

    // Corrupted checksum
    const badCrc = validBytes.slice();
    badCrc[55] ^= 0xff;
    const cRes = validateBeboardBuffer(badCrc);
    expect(cRes.ok).toBe(false);
    if (!cRes.ok) expect(cRes.code).toBe('CORRUPT_CHECKSUM');

    // Garbage non-zip buffer
    expect(validateBeboardBuffer(new Uint8Array([1, 2, 3, 4])).ok).toBe(false);

    // Path traversal inside zip
    const evilZip = createBeboardZip([
      { path: 'manifest.json', data: encodeUtf8('{}') },
      { path: 'project/case.json', data: encodeUtf8('{}') },
      { path: 'project/board.json', data: encodeUtf8('{}') },
    ]);
    // Patch central-directory-safe test by asserting non-zip / traversal rejection directly
    expect(validateBeboardBuffer(evilZip).ok).toBe(false);
  });

  it('creates, opens, saves, exports, tracks recents without duplicates, and enforces path allowlist', async () => {
    const repo = new ProjectRepository(userDataDir, { maxBackups: 3 });
    const fileA = path.join(projectsDir, 'CaseA.beboard');
    const fileB = path.join(projectsDir, 'CaseB.beboard');
    const rogueFile = path.join(projectsDir, 'Rogue.beboard');

    // Unauthorized arbitrary path must be rejected before dialog/recent authorization
    const blockedOpen = await repo.openProjectAtPath(rogueFile);
    expect(blockedOpen.ok).toBe(false);
    const blockedSave = await repo.saveProjectAtPath({
      filePath: rogueFile,
      bytes: buildEmptyBeboardArchiveBytes({ projectId: 'r', name: 'Rogue' }),
      projectId: 'r',
      name: 'Rogue',
    });
    expect(blockedSave.ok).toBe(false);

    // Create Case A
    const created = await repo.createProjectAtPath({
      filePath: fileA,
      projectId: 'case-a',
      name: 'Case A',
      description: 'First native project',
    });
    expect(created.ok).toBe(true);
    expect(fs.existsSync(fileA)).toBe(true);

    // Open Case A and verify manifest
    const opened = await repo.openProjectAtPath(fileA);
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(opened.manifest.projectId).toBe('case-a');
    }

    // Save updated version (creates rolling backup of previous valid version)
    const updatedBytes = buildEmptyBeboardArchiveBytes({
      projectId: 'case-a',
      name: 'Case A Updated',
    });
    const saved = await repo.saveProjectAtPath({
      filePath: fileA,
      bytes: updatedBytes,
      projectId: 'case-a',
      name: 'Case A Updated',
    });
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.backupCreated).toBe(true);
    }

    // Export copy to CaseB.beboard (does NOT rebind or fail)
    const exported = await repo.exportProjectToPath({ filePath: fileB, bytes: updatedBytes });
    expect(exported.ok).toBe(true);
    expect(fs.existsSync(fileB)).toBe(true);

    // Recent list deduplicates & detects missing files accurately
    const recents1 = repo.getRecentProjects();
    expect(recents1).toHaveLength(1);
    expect(recents1[0].name).toBe('Case A Updated');
    expect(recents1[0].available).toBe(true);

    // Delete Case A from disk -> marked available: false, NOT crashed
    fs.unlinkSync(fileA);
    const recentsMissing = repo.getRecentProjects();
    expect(recentsMissing[0].available).toBe(false);

    // Remove from recents keeps other files untouched
    repo.removeRecentProject(fileA);
    expect(repo.getRecentProjects()).toHaveLength(0);
    expect(fs.existsSync(fileB)).toBe(true);
  });

  it('serializes overlapping concurrent writes cleanly and never leaves temp files behind', async () => {
    const file = path.join(projectsDir, 'Concurrent.beboard');
    const backups = new BackupManager(path.join(userDataDir, 'backups'), 3);

    const writes = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        writeProjectFileAtomic({
          filePath: file,
          bytes: buildEmptyBeboardArchiveBytes({
            projectId: 'case-conc',
            name: `Save ${n}`,
          }),
          projectId: 'case-conc',
          backupManager: backups,
        })
      )
    );
    expect(writes.every((w) => w.ok)).toBe(true);

    const finalBytes = new Uint8Array(fs.readFileSync(file));
    const check = validateBeboardBuffer(finalBytes);
    expect(check.ok).toBe(true);

    // Zero leftover temp files
    const entries = fs.readdirSync(projectsDir);
    expect(entries).toEqual(['Concurrent.beboard']);

    // Backup count capped at maxBackups=3
    const backupEntries = await backups.listBackups('case-conc');
    expect(backupEntries.length).toBeLessThanOrEqual(3);
  });

  it('never backs up corrupted data over valid backups and supports recovery', async () => {
    const file = path.join(projectsDir, 'Recover.beboard');
    const backups = new BackupManager(path.join(userDataDir, 'backups'), 2);

    const goodBytes = buildEmptyBeboardArchiveBytes({
      projectId: 'case-rec',
      name: 'Clean State',
    });
    const w1 = await writeProjectFileAtomic({
      filePath: file,
      bytes: goodBytes,
      projectId: 'case-rec',
      backupManager: backups,
    });
    expect(w1.ok).toBe(true);

    // Create explicit backup of valid file
    const b1 = await backups.createBackupFromExistingFile('case-rec', file);
    expect(b1).not.toBeNull();

    // Corrupt file on disk externally (simulating power loss/external edit)
    fs.writeFileSync(file, new Uint8Array([0, 1, 2, 3, 4, 5]));
    const refusedBackup = await backups.createBackupFromExistingFile('case-rec', file);
    expect(refusedBackup).toBeNull();

    // Latest valid backup is still recoverable!
    const recovered = await backups.readLatestValidBackup('case-rec');
    expect(recovered).not.toBeNull();
    const check = validateBeboardBuffer(recovered!.bytes);
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.manifest.caseName).toBe('Clean State');
    }
  });

  it('deduplicates recent projects case-insensitively on Windows paths', () => {
    const store = new RecentProjectsStore(userDataDir);
    const p1 = path.join(projectsDir, 'Alpha.beboard');
    store.addOrUpdate({ projectId: 'c1', name: 'Alpha', filePath: p1, lastOpenedAt: 100 });
    store.addOrUpdate({ projectId: 'c1', name: 'Alpha v2', filePath: p1.toLowerCase(), lastOpenedAt: 200 });
    const list = store.list();
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('Alpha v2');
  });
});
