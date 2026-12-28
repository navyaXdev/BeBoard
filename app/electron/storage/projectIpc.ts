import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import {
  DESKTOP_IPC_CHANNELS,
  type DesktopCreateProjectResult,
  type DesktopExportProjectResult,
  type DesktopOpenProjectResult,
  type DesktopRecentProjectsResult,
  type DesktopSaveProjectResult,
  type DesktopValidateProjectResult,
} from '../shared/ipcChannels';
import { PROJECT_MAX_ARCHIVE_BYTES } from '../../../src/types/project';
import { createRandomProjectId } from './id';
import { ProjectRepository } from './projectRepository';
import { normalizeSafeProjectFileName } from './projectValidator';
import type { AppLogger } from '../logger';

const BEBOARD_DIALOG_FILTER = [
  { name: 'BeBoard Project', extensions: ['beboard'] },
];

function asUint8Array(value: unknown): Uint8Array | null {
  let out: Uint8Array | null = null;
  if (value instanceof Uint8Array) {
    out = value;
  } else if (ArrayBuffer.isView(value)) {
    out = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  } else if (value instanceof ArrayBuffer) {
    out = new Uint8Array(value);
  }
  if (!out || out.byteLength > PROJECT_MAX_ARCHIVE_BYTES) return null;
  return out;
}

function asNonEmptyString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

export function registerProjectIpcHandlers(params: {
  getMainWindow: () => BrowserWindow | null;
  validateCaller: (event: Electron.IpcMainInvokeEvent) => boolean;
  logger: AppLogger;
  repository?: ProjectRepository;
  onRecentChanged?: () => void;
}): ProjectRepository {
  const repo = params.repository ?? new ProjectRepository(app.getPath('userData'));
  const notifyRecent = () => {
    try {
      params.onRecentChanged?.();
    } catch {
      // Non-fatal menu refresh error
    }
  };

  const ensureDialogParent = () => {
    const win = params.getMainWindow();
    return win && !win.isDestroyed() ? win : undefined;
  };

  // 1. CREATE PROJECT (native Save dialog -> atomic write -> recent list)
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.CREATE_PROJECT);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.CREATE_PROJECT,
    async (event, rawPayload: unknown): Promise<DesktopCreateProjectResult> => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.CREATE_PROJECT}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        return { ok: false, error: 'Invalid project payload.' };
      }
      const p = rawPayload as Record<string, unknown>;
      const name = asNonEmptyString(p.name, 120);
      if (!name) return { ok: false, error: 'Project name is required.' };
      const description = typeof p.description === 'string' ? p.description.slice(0, 240) : '';
      const projectId = asNonEmptyString(p.projectId, 120) ?? createRandomProjectId();
      const initialBytes = p.initialBytes !== undefined ? asUint8Array(p.initialBytes) : undefined;
      if (p.initialBytes !== undefined && !initialBytes) {
        return { ok: false, error: 'Invalid initial project bytes.' };
      }

      const parent = ensureDialogParent();
      const dialogOpts: Electron.SaveDialogOptions = {
        title: 'Create BeBoard Project',
        defaultPath: normalizeSafeProjectFileName(name),
        filters: BEBOARD_DIALOG_FILTER,
        properties: ['showOverwriteConfirmation'],
      };
      const picked = parent
        ? await dialog.showSaveDialog(parent, dialogOpts)
        : await dialog.showSaveDialog(dialogOpts);

      if (picked.canceled || !picked.filePath) {
        return { ok: false, cancelled: true };
      }

      const res = await repo.createProjectAtPath({
        filePath: picked.filePath,
        projectId,
        name,
        description,
        initialBytes: initialBytes ?? undefined,
      });
      if (!res.ok) return res;
      notifyRecent();
      params.logger.info(`Created native project: ${projectId}`);
      return res;
    }
  );

  // 2. OPEN PROJECT (native Open dialog OR authorized recent path)
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.OPEN_PROJECT);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.OPEN_PROJECT,
    async (event, rawPayload: unknown): Promise<DesktopOpenProjectResult> => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.OPEN_PROJECT}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      const payload =
        rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
          ? (rawPayload as Record<string, unknown>)
          : {};

      let targetPath: string;
      let fromDialog = false;

      if (typeof payload.filePath === 'string' && payload.filePath.trim().length > 0) {
        if (payload.filePath.trim().length > 520) {
          return { ok: false, error: 'Invalid project file path.' };
        }
        targetPath = payload.filePath.trim();
      } else {
        const parent = ensureDialogParent();
        const opts: Electron.OpenDialogOptions = {
          title: 'Open BeBoard Project',
          filters: BEBOARD_DIALOG_FILTER,
          properties: ['openFile'],
        };
        const picked = parent
          ? await dialog.showOpenDialog(parent, opts)
          : await dialog.showOpenDialog(opts);
        if (picked.canceled || !picked.filePaths[0]) {
          return { ok: false, cancelled: true };
        }
        targetPath = picked.filePaths[0];
        fromDialog = true;
      }

      const res = await repo.openProjectAtPath(targetPath, { fromDialog });
      if (!res.ok) return res;
      notifyRecent();
      params.logger.info(`Opened native project: ${res.manifest.projectId}`);
      return res;
    }
  );

  // 3. SAVE PROJECT (authorized path only, serialized atomic write + rolling backup)
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.SAVE_PROJECT);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.SAVE_PROJECT,
    async (event, rawPayload: unknown): Promise<DesktopSaveProjectResult> => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.SAVE_PROJECT}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        return { ok: false, error: 'Invalid save payload.' };
      }
      const p = rawPayload as Record<string, unknown>;
      const filePath = asNonEmptyString(p.filePath, 520);
      const projectId = asNonEmptyString(p.projectId, 120);
      const name = asNonEmptyString(p.name, 120);
      const bytes = asUint8Array(p.bytes);
      if (!filePath || !projectId || !name || !bytes) {
        return { ok: false, error: 'Missing required save arguments.' };
      }

      return repo.saveProjectAtPath({ filePath, projectId, name, bytes, fromDialog: false });
    }
  );

  // 4. SAVE PROJECT AS (native Save dialog -> atomic write -> updates recent list)
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.SAVE_PROJECT_AS);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.SAVE_PROJECT_AS,
    async (event, rawPayload: unknown): Promise<DesktopSaveProjectResult> => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.SAVE_PROJECT_AS}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        return { ok: false, error: 'Invalid save-as payload.' };
      }
      const p = rawPayload as Record<string, unknown>;
      const defaultName = asNonEmptyString(p.defaultName, 120) ?? 'BeBoard-Project';
      const projectId = asNonEmptyString(p.projectId, 120);
      const name = asNonEmptyString(p.name, 120);
      const bytes = asUint8Array(p.bytes);
      if (!projectId || !name || !bytes) {
        return { ok: false, error: 'Missing required save-as arguments.' };
      }

      const parent = ensureDialogParent();
      const opts: Electron.SaveDialogOptions = {
        title: 'Save BeBoard Project As',
        defaultPath: normalizeSafeProjectFileName(defaultName),
        filters: BEBOARD_DIALOG_FILTER,
        properties: ['showOverwriteConfirmation'],
      };
      const picked = parent
        ? await dialog.showSaveDialog(parent, opts)
        : await dialog.showSaveDialog(opts);
      if (picked.canceled || !picked.filePath) {
        return { ok: false, cancelled: true };
      }

      const saved = await repo.saveProjectAtPath({
        filePath: picked.filePath,
        projectId,
        name,
        bytes,
        fromDialog: true,
      });
      if (saved.ok) notifyRecent();
      return saved;
    }
  );

  // 5. IMPORT PROJECT (native Open dialog -> validates archive without deleting source)
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.IMPORT_PROJECT);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.IMPORT_PROJECT,
    async (event): Promise<DesktopOpenProjectResult> => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.IMPORT_PROJECT}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      const parent = ensureDialogParent();
      const opts: Electron.OpenDialogOptions = {
        title: 'Import .beboard Project',
        filters: BEBOARD_DIALOG_FILTER,
        properties: ['openFile'],
      };
      const picked = parent
        ? await dialog.showOpenDialog(parent, opts)
        : await dialog.showOpenDialog(opts);
      if (picked.canceled || !picked.filePaths[0]) {
        return { ok: false, cancelled: true };
      }

      const res = await repo.openProjectAtPath(picked.filePaths[0], { fromDialog: true });
      if (!res.ok) return res;
      params.logger.info(`Imported native project file: ${res.manifest.projectId}`);
      return res;
    }
  );

  // 6. EXPORT PROJECT (native Save dialog -> atomic write, does NOT rebind active project)
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.EXPORT_PROJECT);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.EXPORT_PROJECT,
    async (event, rawPayload: unknown): Promise<DesktopExportProjectResult> => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.EXPORT_PROJECT}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        return { ok: false, error: 'Invalid export payload.' };
      }
      const p = rawPayload as Record<string, unknown>;
      const defaultName = asNonEmptyString(p.defaultName, 120) ?? 'BeBoard-Project';
      const bytes = asUint8Array(p.bytes);
      if (!bytes) return { ok: false, error: 'Missing export archive bytes.' };

      const parent = ensureDialogParent();
      const opts: Electron.SaveDialogOptions = {
        title: 'Export .beboard Project',
        defaultPath: normalizeSafeProjectFileName(defaultName),
        filters: BEBOARD_DIALOG_FILTER,
        properties: ['showOverwriteConfirmation'],
      };
      const picked = parent
        ? await dialog.showSaveDialog(parent, opts)
        : await dialog.showSaveDialog(opts);
      if (picked.canceled || !picked.filePath) {
        return { ok: false, cancelled: true };
      }

      return repo.exportProjectToPath({ filePath: picked.filePath, bytes });
    }
  );

  // 7. GET RECENT PROJECTS
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.GET_RECENT_PROJECTS);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.GET_RECENT_PROJECTS,
    (event): DesktopRecentProjectsResult => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.GET_RECENT_PROJECTS}`);
        return { ok: false, projects: [], error: 'Unauthorized request.' };
      }
      return { ok: true, projects: repo.getRecentProjects() };
    }
  );

  // 8. REMOVE RECENT PROJECT (removes metadata entry only; never deletes disk file)
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.REMOVE_RECENT_PROJECT);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.REMOVE_RECENT_PROJECT,
    (event, rawPayload: unknown): DesktopRecentProjectsResult => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.REMOVE_RECENT_PROJECT}`);
        return { ok: false, projects: [], error: 'Unauthorized request.' };
      }
      const p = rawPayload as Record<string, unknown> | null;
      const filePath = p ? asNonEmptyString(p.filePath, 520) : null;
      if (!filePath) {
        return { ok: false, projects: repo.getRecentProjects(), error: 'Invalid file path.' };
      }
      const projects = repo.removeRecentProject(filePath);
      notifyRecent();
      return { ok: true, projects };
    }
  );

  // 9. VALIDATE PROJECT (authorized paths only)
  ipcMain.removeHandler(DESKTOP_IPC_CHANNELS.VALIDATE_PROJECT);
  ipcMain.handle(
    DESKTOP_IPC_CHANNELS.VALIDATE_PROJECT,
    async (event, rawPayload: unknown): Promise<DesktopValidateProjectResult> => {
      if (!params.validateCaller(event)) {
        params.logger.warn(`Rejected unauthorized IPC call: ${DESKTOP_IPC_CHANNELS.VALIDATE_PROJECT}`);
        return { ok: false, error: 'Unauthorized request.' };
      }
      const p = rawPayload as Record<string, unknown> | null;
      const filePath = p ? asNonEmptyString(p.filePath, 520) : null;
      if (!filePath) return { ok: false, error: 'Invalid file path.' };
      return repo.validateProjectAtPath(filePath, { fromDialog: false });
    }
  );

  return repo;
}
