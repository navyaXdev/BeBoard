import fs from 'node:fs';
import path from 'node:path';
import { validateProjectFilePath } from './projectValidator';

export const MAX_RECENT_PROJECTS = 25;
export const RECENT_PROJECTS_FILENAME = 'recent-projects.json';

export interface RecentProjectRecord {
  projectId: string;
  name: string;
  filePath: string;
  lastOpenedAt: number;
  lastModifiedAt: number;
}

export interface RecentProjectWithStatus extends RecentProjectRecord {
  available: boolean;
}

interface RecentProjectsFileV1 {
  version: 1;
  projects: RecentProjectRecord[];
}

function canonicalPathKey(filePath: string): string {
  return path.resolve(filePath).toLowerCase();
}

function isFileAvailable(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Stores lightweight recent-project metadata in `<userData>/recent-projects.json`.
 * Never stores board contents or binary assets inside the recent list.
 */
export class RecentProjectsStore {
  private readonly filePath: string;

  constructor(userDataDir: string) {
    this.filePath = path.join(path.resolve(userDataDir), RECENT_PROJECTS_FILENAME);
  }

  private readRaw(): RecentProjectRecord[] {
    try {
      if (!fs.existsSync(this.filePath)) return [];
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<RecentProjectsFileV1>;
      if (raw?.version !== 1 || !Array.isArray(raw.projects)) return [];

      const seenPaths = new Set<string>();
      const valid: RecentProjectRecord[] = [];
      for (const item of raw.projects) {
        if (!item || typeof item !== 'object') continue;
        if (
          typeof item.projectId !== 'string' ||
          !item.projectId.trim() ||
          typeof item.name !== 'string' ||
          !item.name.trim() ||
          typeof item.filePath !== 'string' ||
          !item.filePath.trim()
        ) {
          continue;
        }
        const pathCheck = validateProjectFilePath(item.filePath);
        if (!pathCheck.ok) {
          continue;
        }
        const key = canonicalPathKey(pathCheck.filePath);
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);
        valid.push({
          projectId: item.projectId.trim(),
          name: item.name.trim().slice(0, 120),
          filePath: pathCheck.filePath,
          lastOpenedAt:
            typeof item.lastOpenedAt === 'number' && Number.isFinite(item.lastOpenedAt)
              ? item.lastOpenedAt
              : Date.now(),
          lastModifiedAt:
            typeof item.lastModifiedAt === 'number' && Number.isFinite(item.lastModifiedAt)
              ? item.lastModifiedAt
              : Date.now(),
        });
      }
      return valid.slice(0, MAX_RECENT_PROJECTS);
    } catch {
      return [];
    }
  }

  private writeAtomic(records: ReadonlyArray<RecentProjectRecord>): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
    const payload: RecentProjectsFileV1 = {
      version: 1,
      projects: records.slice(0, MAX_RECENT_PROJECTS),
    };
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  list(): RecentProjectWithStatus[] {
    return this.readRaw()
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      .map((rec) => ({
        ...rec,
        available: isFileAvailable(rec.filePath),
      }));
  }

  hasPath(filePath: string): boolean {
    const target = canonicalPathKey(filePath);
    return this.readRaw().some((r) => canonicalPathKey(r.filePath) === target);
  }

  addOrUpdate(entry: {
    projectId: string;
    name: string;
    filePath: string;
    lastOpenedAt?: number;
    lastModifiedAt?: number;
  }): RecentProjectWithStatus[] {
    const now = Date.now();
    const resolvedPath = path.resolve(entry.filePath);
    const key = canonicalPathKey(resolvedPath);
    const existing = this.readRaw().filter(
      (r) => canonicalPathKey(r.filePath) !== key
    );

    const updated: RecentProjectRecord = {
      projectId: entry.projectId.trim(),
      name: entry.name.trim().slice(0, 120),
      filePath: resolvedPath,
      lastOpenedAt: entry.lastOpenedAt ?? now,
      lastModifiedAt: entry.lastModifiedAt ?? now,
    };

    const next = [updated, ...existing].slice(0, MAX_RECENT_PROJECTS);
    this.writeAtomic(next);
    return next.map((r) => ({ ...r, available: isFileAvailable(r.filePath) }));
  }

  remove(filePath: string): RecentProjectWithStatus[] {
    const key = canonicalPathKey(filePath);
    const next = this.readRaw().filter((r) => canonicalPathKey(r.filePath) !== key);
    this.writeAtomic(next);
    return next.map((r) => ({ ...r, available: isFileAvailable(r.filePath) }));
  }
}
