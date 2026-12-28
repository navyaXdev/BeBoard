import path from 'node:path';
import {
  PROJECT_APP_VERSION,
  PROJECT_FORMAT_ID,
  PROJECT_SCHEMA_VERSION,
} from '../../../src/types/project';
import { createBeboardZip, encodeUtf8 } from '../../../src/utils/beboardArchive';
import { BackupManager } from './backupManager';
import { readProjectFileSafe, writeProjectFileAtomic } from './projectStorage';
import {
  RecentProjectsStore,
  type RecentProjectWithStatus,
} from './recentProjects';
import {
  validateBeboardBuffer,
  validateProjectFilePath,
  type ValidatedProjectManifestSummary,
} from './projectValidator';

function canonicalKey(filePath: string): string {
  return path.resolve(filePath).toLowerCase();
}

export function buildEmptyBeboardArchiveBytes(params: {
  projectId: string;
  name: string;
  description?: string;
  createdAt?: number;
}): Uint8Array {
  const now = params.createdAt ?? Date.now();
  const manifest = {
    format: PROJECT_FORMAT_ID,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    appVersion: PROJECT_APP_VERSION,
    projectId: params.projectId,
    caseName: params.name,
    createdAt: now,
    exportedAt: now,
    assets: { images: [], documents: [], thumbnails: [] },
  };
  const caseData = {
    id: params.projectId,
    name: params.name,
    description: (params.description ?? '').slice(0, 240),
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
    isFavorite: false,
    status: 'active',
  };
  const boardData = { board: null, camera: null, layerOrderMigrated: null };
  const drawingsData = { drawings: null, drawPrefs: null, drawColors: null };
  const annotationsData = {
    notes: null,
    noteColors: null,
    photos: null,
    documents: null,
    pinnedDocs: null,
    ropes: null,
    textBoxes: null,
    shapes: null,
    customShapes: null,
    arrows: null,
    arrowSnap: null,
    groups: null,
  };
  const materialsData = { drawingMaterials: null };

  const enc = (obj: unknown) => encodeUtf8(JSON.stringify(obj, null, 2));
  return createBeboardZip([
    { path: 'manifest.json', data: enc(manifest) },
    { path: 'project/case.json', data: enc(caseData) },
    { path: 'project/board.json', data: enc(boardData) },
    { path: 'project/drawings.json', data: enc(drawingsData) },
    { path: 'project/annotations.json', data: enc(annotationsData) },
    { path: 'project/materials.json', data: enc(materialsData) },
  ]);
}

/**
 * Coordinates native `.beboard` filesystem operations behind an explicit
 * approved-path allowlist so renderer IPC calls can never read or overwrite
 * arbitrary files on disk.
 */
export class ProjectRepository {
  readonly recent: RecentProjectsStore;
  readonly backups: BackupManager;
  private readonly sessionAllowedPaths = new Set<string>();

  constructor(userDataDir: string, options?: { maxBackups?: number }) {
    this.recent = new RecentProjectsStore(userDataDir);
    this.backups = new BackupManager(
      path.join(userDataDir, 'backups'),
      options?.maxBackups
    );
  }

  /**
   * Authorizes a path obtained strictly from a main-process native file dialog.
   */
  authorizeDialogPath(filePath: string): void {
    this.sessionAllowedPaths.add(canonicalKey(filePath));
  }

  isPathAuthorized(filePath: string): boolean {
    const check = validateProjectFilePath(filePath);
    if (!check.ok) return false;
    const key = canonicalKey(check.filePath);
    return this.sessionAllowedPaths.has(key) || this.recent.hasPath(check.filePath);
  }

  async createProjectAtPath(params: {
    filePath: string;
    projectId: string;
    name: string;
    description?: string;
    initialBytes?: Uint8Array;
  }): Promise<
    | { ok: true; filePath: string; projectId: string; name: string; savedAt: number }
    | { ok: false; error: string }
  > {
    const bytes =
      params.initialBytes && params.initialBytes.byteLength > 0
        ? params.initialBytes
        : buildEmptyBeboardArchiveBytes({
            projectId: params.projectId,
            name: params.name,
            description: params.description,
          });

    const written = await writeProjectFileAtomic({
      filePath: params.filePath,
      bytes,
      projectId: params.projectId,
      backupManager: this.backups,
      validateArchive: true,
    });
    if (!written.ok) return { ok: false, error: written.error };

    this.authorizeDialogPath(written.filePath);
    this.recent.addOrUpdate({
      projectId: params.projectId,
      name: params.name,
      filePath: written.filePath,
      lastOpenedAt: written.savedAt,
      lastModifiedAt: written.savedAt,
    });

    return {
      ok: true,
      filePath: written.filePath,
      projectId: params.projectId,
      name: params.name,
      savedAt: written.savedAt,
    };
  }

  async openProjectAtPath(filePath: string, options?: { fromDialog?: boolean }): Promise<
    | {
        ok: true;
        filePath: string;
        bytes: Uint8Array;
        manifest: ValidatedProjectManifestSummary;
        missingAssets: string[];
        warnings: string[];
      }
    | {
        ok: false;
        error: string;
        canRecoverBackup?: boolean;
      }
  > {
    if (!options?.fromDialog && !this.isPathAuthorized(filePath)) {
      return { ok: false, error: 'Unauthorized project file path.' };
    }

    const read = await readProjectFileSafe(filePath);
    if (!read.ok) {
      return { ok: false, error: read.error };
    }

    const valid = validateBeboardBuffer(read.bytes);
    if (!valid.ok) {
      // Check if we know this project's ID from recent list and have a valid backup
      const rec = this.recent
        .list()
        .find((r) => canonicalKey(r.filePath) === canonicalKey(read.filePath));
      const backupList = rec ? await this.backups.listBackups(rec.projectId) : [];
      return {
        ok: false,
        error: valid.error,
        canRecoverBackup: backupList.length > 0,
      };
    }

    this.authorizeDialogPath(read.filePath);
    this.recent.addOrUpdate({
      projectId: valid.manifest.projectId,
      name: valid.manifest.caseName,
      filePath: read.filePath,
      lastOpenedAt: Date.now(),
      lastModifiedAt: read.mtimeMs,
    });

    return {
      ok: true,
      filePath: read.filePath,
      bytes: read.bytes,
      manifest: valid.manifest,
      missingAssets: valid.missingAssets,
      warnings: valid.warnings,
    };
  }

  async saveProjectAtPath(params: {
    filePath: string;
    bytes: Uint8Array;
    projectId: string;
    name: string;
    fromDialog?: boolean;
  }): Promise<
    | { ok: true; filePath: string; savedAt: number; backupCreated: boolean }
    | { ok: false; error: string }
  > {
    if (!params.fromDialog && !this.isPathAuthorized(params.filePath)) {
      return { ok: false, error: 'Unauthorized save destination path.' };
    }

    const written = await writeProjectFileAtomic({
      filePath: params.filePath,
      bytes: params.bytes,
      projectId: params.projectId,
      backupManager: this.backups,
      validateArchive: true,
    });
    if (!written.ok) return { ok: false, error: written.error };

    this.authorizeDialogPath(written.filePath);
    this.recent.addOrUpdate({
      projectId: params.projectId,
      name: params.name,
      filePath: written.filePath,
      lastOpenedAt: written.savedAt,
      lastModifiedAt: written.savedAt,
    });

    return {
      ok: true,
      filePath: written.filePath,
      savedAt: written.savedAt,
      backupCreated: written.backupCreated,
    };
  }

  async exportProjectToPath(params: {
    filePath: string;
    bytes: Uint8Array;
  }): Promise<{ ok: true; filePath: string } | { ok: false; error: string }> {
    const written = await writeProjectFileAtomic({
      filePath: params.filePath,
      bytes: params.bytes,
      validateArchive: true,
    });
    if (!written.ok) return { ok: false, error: written.error };
    return { ok: true, filePath: written.filePath };
  }

  async validateProjectAtPath(filePath: string, options?: { fromDialog?: boolean }): Promise<
    | {
        ok: true;
        valid: true;
        manifest: ValidatedProjectManifestSummary;
        missingAssets: string[];
        warnings: string[];
        hasBackup: boolean;
      }
    | {
        ok: true;
        valid: false;
        error: string;
        hasBackup: boolean;
      }
    | { ok: false; error: string }
  > {
    if (!options?.fromDialog && !this.isPathAuthorized(filePath)) {
      return { ok: false, error: 'Unauthorized project file path.' };
    }
    const read = await readProjectFileSafe(filePath);
    if (!read.ok) {
      return { ok: true, valid: false, error: read.error, hasBackup: false };
    }
    const check = validateBeboardBuffer(read.bytes);
    if (!check.ok) {
      const rec = this.recent
        .list()
        .find((r) => canonicalKey(r.filePath) === canonicalKey(read.filePath));
      const backups = rec ? await this.backups.listBackups(rec.projectId) : [];
      return { ok: true, valid: false, error: check.error, hasBackup: backups.length > 0 };
    }
    const backups = await this.backups.listBackups(check.manifest.projectId);
    return {
      ok: true,
      valid: true,
      manifest: check.manifest,
      missingAssets: check.missingAssets,
      warnings: check.warnings,
      hasBackup: backups.length > 0,
    };
  }

  getRecentProjects(): RecentProjectWithStatus[] {
    return this.recent.list();
  }

  removeRecentProject(filePath: string): RecentProjectWithStatus[] {
    this.sessionAllowedPaths.delete(canonicalKey(filePath));
    return this.recent.remove(filePath);
  }
}
