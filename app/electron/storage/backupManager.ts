import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_MAX_ARCHIVE_BYTES } from '../../../src/types/project';
import { validateBeboardBuffer } from './projectValidator';

export const MAX_BACKUPS_PER_PROJECT = 5;

export interface BackupEntry {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  createdAt: number;
}

function safeBackupFolderName(projectId: string): string {
  const cleaned = projectId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  return cleaned.length > 0 ? cleaned : 'unknown-project';
}

/**
 * Manages rolling recovery backups under `<backupsRoot>/<safeProjectId>/`.
 * Guarantees:
 * - Only VALID `.beboard` files are copied into backups (never replaces good backups with corrupt data).
 * - Strictly capped at `maxBackups` files per project to avoid unbounded disk usage.
 */
export class BackupManager {
  private readonly backupsRoot: string;
  private readonly maxBackups: number;

  constructor(backupsRoot: string, maxBackups = MAX_BACKUPS_PER_PROJECT) {
    this.backupsRoot = path.resolve(backupsRoot);
    this.maxBackups = Math.max(1, maxBackups);
  }

  private getProjectDir(projectId: string): string {
    return path.join(this.backupsRoot, safeBackupFolderName(projectId));
  }

  async createBackupFromExistingFile(
    projectId: string,
    sourceFilePath: string
  ): Promise<BackupEntry | null> {
    let tmpPath: string | null = null;
    try {
      const lstat = await fs.promises.lstat(sourceFilePath);
      if (lstat.isSymbolicLink() || !lstat.isFile() || lstat.size > PROJECT_MAX_ARCHIVE_BYTES) {
        return null;
      }

      const existingBytes = new Uint8Array(await fs.promises.readFile(sourceFilePath));
      const check = validateBeboardBuffer(existingBytes);
      if (!check.ok) {
        // Never overwrite valid backup history with a corrupt source file
        return null;
      }

      const dir = this.getProjectDir(projectId);
      await fs.promises.mkdir(dir, { recursive: true });

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const nonce = Math.random().toString(36).slice(2, 6);
      const fileName = `backup-${stamp}-${nonce}.beboard`;
      const destPath = path.join(dir, fileName);
      tmpPath = `${destPath}.tmp-${process.pid}`;

      await fs.promises.writeFile(tmpPath, existingBytes);
      await fs.promises.rename(tmpPath, destPath);
      tmpPath = null;
      await this.prune(projectId);

      const stat = await fs.promises.stat(destPath);
      return {
        filePath: destPath,
        fileName,
        sizeBytes: stat.size,
        createdAt: stat.mtimeMs,
      };
    } catch {
      if (tmpPath) {
        try {
          if (fs.existsSync(tmpPath)) await fs.promises.unlink(tmpPath);
        } catch {
          // Ignore temp cleanup failure
        }
      }
      return null;
    }
  }

  async listBackups(projectId: string): Promise<BackupEntry[]> {
    const dir = this.getProjectDir(projectId);
    try {
      const names = await fs.promises.readdir(dir);
      const out: BackupEntry[] = [];
      for (const name of names) {
        if (!name.toLowerCase().endsWith('.beboard')) continue;
        const full = path.join(dir, name);
        try {
          const st = await fs.promises.stat(full);
          if (!st.isFile()) continue;
          out.push({
            filePath: full,
            fileName: name,
            sizeBytes: st.size,
            createdAt: st.mtimeMs,
          });
        } catch {
          // Skip unreadable entry
        }
      }
      out.sort((a, b) => b.createdAt - a.createdAt || b.fileName.localeCompare(a.fileName));
      return out;
    } catch {
      return [];
    }
  }

  async prune(projectId: string): Promise<number> {
    const entries = await this.listBackups(projectId);
    if (entries.length <= this.maxBackups) return 0;

    let deleted = 0;
    for (const stale of entries.slice(this.maxBackups)) {
      try {
        await fs.promises.unlink(stale.filePath);
        deleted += 1;
      } catch {
        // Ignore individual deletion failure
      }
    }
    return deleted;
  }

  async readLatestValidBackup(projectId: string): Promise<{
    entry: BackupEntry;
    bytes: Uint8Array;
  } | null> {
    const entries = await this.listBackups(projectId);
    for (const entry of entries) {
      try {
        const bytes = new Uint8Array(await fs.promises.readFile(entry.filePath));
        const valid = validateBeboardBuffer(bytes);
        if (valid.ok) {
          return { entry, bytes };
        }
      } catch {
        // Try next older backup
      }
    }
    return null;
  }
}
