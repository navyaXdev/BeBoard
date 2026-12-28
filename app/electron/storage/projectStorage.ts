import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_MAX_ARCHIVE_BYTES } from '../../../src/types/project';
import type { BackupManager } from './backupManager';
import { validateBeboardBuffer, validateProjectFilePath } from './projectValidator';

export interface AtomicWriteResult {
  ok: true;
  filePath: string;
  sizeBytes: number;
  savedAt: number;
  backupCreated: boolean;
}

export interface StorageFailure {
  ok: false;
  code:
    | 'INVALID_PATH'
    | 'INVALID_DATA'
    | 'NOT_FOUND'
    | 'PERMISSION_DENIED'
    | 'DISK_FULL'
    | 'IO_ERROR';
  error: string;
}

const perPathWriteChains = new Map<string, Promise<unknown>>();

function canonicalKey(filePath: string): string {
  return path.resolve(filePath).toLowerCase();
}

function mapFsError(err: unknown, fallback: string): StorageFailure {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') {
    return { ok: false, code: 'NOT_FOUND', error: 'The project file could not be found.' };
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return { ok: false, code: 'PERMISSION_DENIED', error: 'Permission denied while accessing the project file.' };
  }
  if (code === 'ENOSPC') {
    return { ok: false, code: 'DISK_FULL', error: 'Not enough free disk space to save the project.' };
  }
  return {
    ok: false,
    code: 'IO_ERROR',
    error: err instanceof Error ? err.message : fallback,
  };
}

async function renameWithWindowsRetry(tmpPath: string, destPath: string): Promise<void> {
  const delays = [0, 40, 100, 200];
  let lastErr: unknown;
  for (const delay of delays) {
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    try {
      await fs.promises.rename(tmpPath, destPath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
        throw err;
      }
    }
  }
  throw lastErr;
}

/**
 * Serializes concurrent writes targeting the same file path so rapid autosaves
 * never interleave, truncate, or corrupt the `.beboard` archive.
 */
function runSerializedWrite<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const key = canonicalKey(filePath);
  const prev = perPathWriteChains.get(key) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  perPathWriteChains.set(key, next);
  next.finally(() => {
    if (perPathWriteChains.get(key) === next) {
      perPathWriteChains.delete(key);
    }
  });
  return next;
}

/**
 * Writes a validated `.beboard` archive atomically:
 * 1. Validates destination path & archive buffer BEFORE touching disk.
 * 2. Backs up existing valid file (if `backupManager` & `projectId` supplied).
 * 3. Writes to sibling temp file, calls `fsync`, closes handle, and renames atomically.
 * 4. Cleans up temp file on any failure, leaving the previous file completely intact.
 */
export async function writeProjectFileAtomic(params: {
  filePath: string;
  bytes: Uint8Array;
  projectId?: string;
  backupManager?: BackupManager;
  validateArchive?: boolean;
}): Promise<AtomicWriteResult | StorageFailure> {
  const pathCheck = validateProjectFilePath(params.filePath);
  if (!pathCheck.ok) {
    return { ok: false, code: 'INVALID_PATH', error: pathCheck.error };
  }
  const destPath = pathCheck.filePath;

  if (!(params.bytes instanceof Uint8Array) || params.bytes.byteLength === 0) {
    return { ok: false, code: 'INVALID_DATA', error: 'Project data buffer is empty.' };
  }
  if (params.bytes.byteLength > PROJECT_MAX_ARCHIVE_BYTES) {
    return { ok: false, code: 'INVALID_DATA', error: 'Project data exceeds maximum supported size (150 MB).' };
  }

  if (params.validateArchive !== false) {
    const valid = validateBeboardBuffer(params.bytes);
    if (!valid.ok) {
      return { ok: false, code: 'INVALID_DATA', error: valid.error };
    }
  }

  return runSerializedWrite(destPath, async () => {
    const dir = path.dirname(destPath);
    const tmpName = `.${path.basename(destPath)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tmpPath = path.join(dir, tmpName);
    let backupCreated = false;

    try {
      await fs.promises.mkdir(dir, { recursive: true });

      if (params.backupManager && params.projectId && fs.existsSync(destPath)) {
        const backup = await params.backupManager.createBackupFromExistingFile(
          params.projectId,
          destPath
        );
        backupCreated = backup !== null;
      }

      const handle = await fs.promises.open(tmpPath, 'w');
      try {
        await handle.writeFile(params.bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }

      await renameWithWindowsRetry(tmpPath, destPath);
      return {
        ok: true,
        filePath: destPath,
        sizeBytes: params.bytes.byteLength,
        savedAt: Date.now(),
        backupCreated,
      };
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) {
          await fs.promises.unlink(tmpPath);
        }
      } catch {
        // Best-effort temp cleanup
      }
      return mapFsError(err, 'Could not write project file.');
    }
  });
}

export async function readProjectFileSafe(filePath: string): Promise<
  | { ok: true; filePath: string; bytes: Uint8Array; sizeBytes: number; mtimeMs: number }
  | StorageFailure
> {
  const pathCheck = validateProjectFilePath(filePath);
  if (!pathCheck.ok) {
    return { ok: false, code: 'INVALID_PATH', error: pathCheck.error };
  }
  const resolved = pathCheck.filePath;

  try {
    const lstat = await fs.promises.lstat(resolved);
    if (lstat.isSymbolicLink()) {
      return {
        ok: false,
        code: 'INVALID_PATH',
        error: 'Symbolic links are not permitted as project files.',
      };
    }
    const stat = await fs.promises.stat(resolved);
    if (!stat.isFile()) {
      return { ok: false, code: 'INVALID_PATH', error: 'Selected path is not a file.' };
    }
    if (stat.size > PROJECT_MAX_ARCHIVE_BYTES) {
      return {
        ok: false,
        code: 'INVALID_DATA',
        error: 'The project file exceeds the maximum supported size (150 MB).',
      };
    }
    const raw = await fs.promises.readFile(resolved);
    return {
      ok: true,
      filePath: resolved,
      bytes: new Uint8Array(raw),
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
    };
  } catch (err) {
    return mapFsError(err, 'Could not read project file.');
  }
}
