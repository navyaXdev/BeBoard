import {
  PROJECT_APP_VERSION,
  PROJECT_FILE_EXTENSION,
  PROJECT_FORMAT_ID,
  PROJECT_SCHEMA_VERSION,
  type DuplicateProjectPolicy,
  type ParsedBeboardProject,
  type ProjectAnnotationsJsonV1,
  type ProjectAssetEntry,
  type ProjectBoardJsonV1,
  type ProjectCaseJsonV1,
  type ProjectDrawingsJsonV1,
  type ProjectImportResult,
  type ProjectManifestV1,
  type ProjectMaterialsJsonV1,
} from '../types/project';
import type { CaseRecord } from '../types/case';
import {
  createBeboardZip,
  decodeUtf8,
  encodeUtf8,
  readBeboardZip,
  safeAssetFileSegment,
  sanitizeArchivePath,
  type ArchiveEntryInput,
} from './beboardArchive';
import {
  listCaseDocumentIds,
  listCaseThumbIds,
  rawDocumentStorage,
  type DocumentBlobStore,
} from './documentStorage';
import {
  listCaseImageRecords,
  rawImageStorage,
  type ImageBlobStore,
} from './imageStorage';
import {
  readCaseJson,
  scopedBlobId,
  writeCaseJson,
} from './workspaceStorage';
import { normalizeCaseName, validateCaseName } from '../components/cases/caseUtils';

export interface ProjectStorageDeps {
  imageStore?: ImageBlobStore;
  documentStore?: DocumentBlobStore;
}

export interface ExportedBeboardProject {
  bytes: Uint8Array;
  blob: Blob;
  fileName: string;
  manifest: ProjectManifestV1;
}

export function sanitizeProjectFilename(caseName: string): string {
  const slug = caseName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72);
  return `${slug || 'beboard-case'}${PROJECT_FILE_EXTENSION}`;
}

function makeUniqueCaseId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `case-${crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  return `case-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function makeNonCollidingCaseName(
  desiredName: string,
  existingCases: ReadonlyArray<CaseRecord>
): string {
  const clean = normalizeCaseName(desiredName) || 'Imported Case';
  if (!validateCaseName(clean, existingCases)) return clean;

  const base = clean.slice(0, 68).trim();
  for (let i = 1; i <= 99; i++) {
    const suffix = i === 1 ? ' (Imported)' : ` (Imported ${i})`;
    const candidate = `${base}${suffix}`.slice(0, 80);
    if (!validateCaseName(candidate, existingCases)) return candidate;
  }
  return `${base.slice(0, 60)} (${Date.now().toString(36).slice(-4)})`;
}

function encodeJson(value: unknown): Uint8Array {
  return encodeUtf8(JSON.stringify(value, null, 2));
}

function parseJsonObject<T>(
  entries: Map<string, Uint8Array>,
  path: string,
  required: boolean
): T | null {
  const raw = entries.get(path);
  if (!raw) {
    if (required) {
      throw new Error(`Invalid project file: missing required "${path}".`);
    }
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(decodeUtf8(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Invalid project file: "${path}" must be a JSON object.`);
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Invalid project file:')) {
      throw err;
    }
    throw new Error(`Invalid project file: corrupted JSON in "${path}".`);
  }
}

function isValidAssetEntry(entry: unknown): entry is ProjectAssetEntry {
  if (!entry || typeof entry !== 'object') return false;
  const o = entry as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id.trim()) return false;
  if (typeof o.path !== 'string' || !sanitizeArchivePath(o.path)) return false;
  if (typeof o.mimeType !== 'string') return false;
  if (typeof o.size !== 'number' || !Number.isFinite(o.size) || o.size < 0) return false;
  return true;
}

function validateManifest(raw: unknown): ProjectManifestV1 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid project manifest: expected a JSON object.');
  }
  const m = raw as Record<string, unknown>;
  if (m.format !== PROJECT_FORMAT_ID) {
    throw new Error('Invalid project file: unrecognized project format.');
  }
  if (m.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported project schema version (${String(m.schemaVersion)}). Expected version ${PROJECT_SCHEMA_VERSION}.`
    );
  }
  if (typeof m.projectId !== 'string' || !m.projectId.trim()) {
    throw new Error('Invalid project manifest: missing projectId.');
  }
  if (typeof m.caseName !== 'string' || !m.caseName.trim()) {
    throw new Error('Invalid project manifest: missing caseName.');
  }
  const assetsRaw = m.assets as Record<string, unknown> | undefined;
  const images = Array.isArray(assetsRaw?.images) ? assetsRaw.images.filter(isValidAssetEntry) : [];
  const documents = Array.isArray(assetsRaw?.documents) ? assetsRaw.documents.filter(isValidAssetEntry) : [];
  const thumbnails = Array.isArray(assetsRaw?.thumbnails) ? assetsRaw.thumbnails.filter(isValidAssetEntry) : [];

  return {
    format: PROJECT_FORMAT_ID,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    appVersion: typeof m.appVersion === 'string' ? m.appVersion : PROJECT_APP_VERSION,
    projectId: m.projectId.trim(),
    caseName: normalizeCaseName(m.caseName),
    createdAt: typeof m.createdAt === 'number' && Number.isFinite(m.createdAt) ? m.createdAt : Date.now(),
    exportedAt: typeof m.exportedAt === 'number' && Number.isFinite(m.exportedAt) ? m.exportedAt : Date.now(),
    assets: { images, documents, thumbnails },
  };
}

function inferImageExtension(mimeType: string): string {
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg';
  return 'bin';
}

/**
 * Exports a single independent case workspace (metadata, all 19 scoped JSON keys,
 * and all embedded image/PDF/thumbnail blobs) as a self-contained `.beboard` ZIP archive.
 */
export async function exportCaseToBeboard(
  record: CaseRecord,
  deps: ProjectStorageDeps = {}
): Promise<ExportedBeboardProject> {
  const imageStore = deps.imageStore ?? rawImageStorage;
  const documentStore = deps.documentStore ?? rawDocumentStorage;
  const caseId = record.id;

  const caseData: ProjectCaseJsonV1 = {
    id: record.id,
    name: record.name,
    description: record.description,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastOpenedAt: record.lastOpenedAt,
    isFavorite: record.isFavorite,
    status: record.status,
  };

  const boardData: ProjectBoardJsonV1 = {
    board: readCaseJson('beboard.board.v1', caseId),
    camera: readCaseJson('beboard.camera.v1', caseId),
    layerOrderMigrated: readCaseJson('beboard.layerOrderMigrated.v1', caseId),
  };

  const drawingsData: ProjectDrawingsJsonV1 = {
    drawings: readCaseJson('beboard.drawings.v1', caseId),
    drawPrefs: readCaseJson('beboard.drawPrefs.v1', caseId),
    drawColors: readCaseJson('beboard.drawcolors.v1', caseId),
  };

  const annotationsData: ProjectAnnotationsJsonV1 = {
    notes: readCaseJson('beboard.notes.v1', caseId),
    noteColors: readCaseJson('beboard.colors.v1', caseId),
    photos: readCaseJson('beboard.photos.v1', caseId),
    documents: readCaseJson('beboard.documents.v1', caseId),
    pinnedDocs: readCaseJson('beboard.pinneddocs.v1', caseId),
    ropes: readCaseJson('beboard.ropes.v1', caseId),
    textBoxes: readCaseJson('beboard.textboxes.v1', caseId),
    shapes: readCaseJson('beboard.shapes.v1', caseId),
    customShapes: readCaseJson('beboard.customShapes.v1', caseId),
    arrows: readCaseJson('beboard.arrows.v1', caseId),
    arrowSnap: readCaseJson('beboard.arrowSnap.v1', caseId),
    groups: readCaseJson('beboard.groups.v1', caseId),
  };

  const materialsData: ProjectMaterialsJsonV1 = {
    drawingMaterials: readCaseJson('beboard.drawingMaterials.v1', caseId),
  };

  const archiveEntries: ArchiveEntryInput[] = [];
  const manifestImages: ProjectAssetEntry[] = [];
  const manifestDocuments: ProjectAssetEntry[] = [];
  const manifestThumbs: ProjectAssetEntry[] = [];
  const usedPaths = new Set<string>();

  const uniquePath = (folder: string, base: string, ext: string): string => {
    let candidate = `${folder}/${base}.${ext}`;
    let counter = 2;
    while (usedPaths.has(candidate)) {
      candidate = `${folder}/${base}_${counter}.${ext}`;
      counter += 1;
    }
    usedPaths.add(candidate);
    return candidate;
  };

  // Embed image blobs scoped strictly to this case
  if (imageStore.isAvailable()) {
    const imgRecords = await listCaseImageRecords(caseId, imageStore);
    for (const rec of imgRecords) {
      const mimeType = rec.blob.type || 'application/octet-stream';
      const path = uniquePath('assets/images', safeAssetFileSegment(rec.id), inferImageExtension(mimeType));
      const data = new Uint8Array(await rec.blob.arrayBuffer());
      archiveEntries.push({ path, data });
      manifestImages.push({ id: rec.id, path, mimeType, size: data.byteLength });
    }
  }

  // Embed PDF & thumbnail blobs scoped strictly to this case
  if (documentStore.isAvailable()) {
    const docIds = await listCaseDocumentIds(caseId, documentStore);
    for (const id of docIds) {
      const blob = await documentStore.load(scopedBlobId(caseId, id));
      if (!blob) continue;
      const mimeType = blob.type || 'application/pdf';
      const path = uniquePath('assets/documents', safeAssetFileSegment(id), 'pdf');
      const data = new Uint8Array(await blob.arrayBuffer());
      archiveEntries.push({ path, data });
      manifestDocuments.push({ id, path, mimeType, size: data.byteLength });
    }

    const thumbIds = await listCaseThumbIds(caseId, documentStore);
    for (const id of thumbIds) {
      const blob = await documentStore.loadThumb(scopedBlobId(caseId, id));
      if (!blob) continue;
      const mimeType = blob.type || 'image/jpeg';
      const path = uniquePath('assets/thumbnails', safeAssetFileSegment(id), inferImageExtension(mimeType));
      const data = new Uint8Array(await blob.arrayBuffer());
      archiveEntries.push({ path, data });
      manifestThumbs.push({ id, path, mimeType, size: data.byteLength });
    }
  }

  const manifest: ProjectManifestV1 = {
    format: PROJECT_FORMAT_ID,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    appVersion: PROJECT_APP_VERSION,
    projectId: record.id,
    caseName: record.name,
    createdAt: record.createdAt,
    exportedAt: Date.now(),
    assets: {
      images: manifestImages,
      documents: manifestDocuments,
      thumbnails: manifestThumbs,
    },
  };

  const fullEntries: ArchiveEntryInput[] = [
    { path: 'manifest.json', data: encodeJson(manifest) },
    { path: 'project/case.json', data: encodeJson(caseData) },
    { path: 'project/board.json', data: encodeJson(boardData) },
    { path: 'project/drawings.json', data: encodeJson(drawingsData) },
    { path: 'project/annotations.json', data: encodeJson(annotationsData) },
    { path: 'project/materials.json', data: encodeJson(materialsData) },
    ...archiveEntries,
  ];

  const bytes = createBeboardZip(fullEntries);
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });

  return {
    bytes,
    blob,
    fileName: sanitizeProjectFilename(record.name),
    manifest,
  };
}

/**
 * Parses and validates a `.beboard` archive without modifying any local state.
 * Missing asset files are recorded as warnings rather than silently discarding board data.
 */
export async function parseBeboardProject(bytes: Uint8Array): Promise<ParsedBeboardProject> {
  const { entries, warnings } = await readBeboardZip(bytes);

  const manifestRaw = parseJsonObject<unknown>(entries, 'manifest.json', true);
  const manifest = validateManifest(manifestRaw);

  const caseRaw = parseJsonObject<Partial<ProjectCaseJsonV1>>(entries, 'project/case.json', true)!;
  const caseData: ProjectCaseJsonV1 = {
    id: typeof caseRaw.id === 'string' && caseRaw.id.trim() ? caseRaw.id.trim() : manifest.projectId,
    name: typeof caseRaw.name === 'string' && caseRaw.name.trim()
      ? normalizeCaseName(caseRaw.name)
      : manifest.caseName,
    description: typeof caseRaw.description === 'string' ? caseRaw.description.slice(0, 240) : '',
    createdAt: typeof caseRaw.createdAt === 'number' && Number.isFinite(caseRaw.createdAt)
      ? caseRaw.createdAt
      : manifest.createdAt,
    updatedAt: typeof caseRaw.updatedAt === 'number' && Number.isFinite(caseRaw.updatedAt)
      ? caseRaw.updatedAt
      : Date.now(),
    lastOpenedAt: typeof caseRaw.lastOpenedAt === 'number' && Number.isFinite(caseRaw.lastOpenedAt)
      ? caseRaw.lastOpenedAt
      : null,
    isFavorite: Boolean(caseRaw.isFavorite),
    status: caseRaw.status === 'archived' ? 'archived' : 'active',
  };

  const board = parseJsonObject<ProjectBoardJsonV1>(entries, 'project/board.json', true) ?? {
    board: null,
    camera: null,
    layerOrderMigrated: null,
  };
  const drawings = parseJsonObject<ProjectDrawingsJsonV1>(entries, 'project/drawings.json', false) ?? {
    drawings: null,
    drawPrefs: null,
    drawColors: null,
  };
  const annotations = parseJsonObject<ProjectAnnotationsJsonV1>(entries, 'project/annotations.json', false) ?? {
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
  const materials = parseJsonObject<ProjectMaterialsJsonV1>(entries, 'project/materials.json', false) ?? {
    drawingMaterials: null,
  };

  const imageBlobs = new Map<string, Blob>();
  const documentBlobs = new Map<string, Blob>();
  const thumbnailBlobs = new Map<string, Blob>();
  const missingAssets: string[] = [];

  for (const img of manifest.assets.images) {
    const raw = entries.get(img.path);
    if (!raw) {
      missingAssets.push(`image:${img.id} (${img.path})`);
      continue;
    }
    imageBlobs.set(img.id, new Blob([raw as BlobPart], { type: img.mimeType || 'image/webp' }));
  }

  for (const doc of manifest.assets.documents) {
    const raw = entries.get(doc.path);
    if (!raw) {
      missingAssets.push(`document:${doc.id} (${doc.path})`);
      continue;
    }
    documentBlobs.set(doc.id, new Blob([raw as BlobPart], { type: doc.mimeType || 'application/pdf' }));
  }

  for (const thumb of manifest.assets.thumbnails) {
    const raw = entries.get(thumb.path);
    if (!raw) {
      missingAssets.push(`thumbnail:${thumb.id} (${thumb.path})`);
      continue;
    }
    thumbnailBlobs.set(thumb.id, new Blob([raw as BlobPart], { type: thumb.mimeType || 'image/jpeg' }));
  }

  if (missingAssets.length > 0) {
    warnings.push(`${missingAssets.length} embedded asset file(s) were missing from the archive.`);
  }

  return {
    manifest,
    caseData,
    board,
    drawings,
    annotations,
    materials,
    imageBlobs,
    documentBlobs,
    thumbnailBlobs,
    missingAssets,
    warnings,
  };
}

function writeIfPresent(baseKey: string, caseId: string, value: unknown): void {
  if (value === null || value === undefined) return;
  writeCaseJson(baseKey, caseId, value);
}

/**
 * Persists a validated `ParsedBeboardProject` into its own isolated case workspace.
 * Never silently overwrites an existing project with the same ID.
 */
export async function importParsedBeboardProject(
  parsed: ParsedBeboardProject,
  options: {
    existingCases: ReadonlyArray<CaseRecord>;
    duplicatePolicy?: DuplicateProjectPolicy;
    imageStore?: ImageBlobStore;
    documentStore?: DocumentBlobStore;
  }
): Promise<ProjectImportResult> {
  const imageStore = options.imageStore ?? rawImageStorage;
  const documentStore = options.documentStore ?? rawDocumentStorage;
  const existingIds = new Set(options.existingCases.map((c) => c.id));
  const duplicateDetected = existingIds.has(parsed.manifest.projectId);

  if (duplicateDetected) {
    if (!options.duplicatePolicy) {
      return {
        ok: false,
        duplicateDetected: true,
        originalProjectId: parsed.manifest.projectId,
        caseName: parsed.caseData.name,
        error: `A case with ID "${parsed.manifest.projectId}" already exists.`,
      };
    }
    if (options.duplicatePolicy === 'cancel') {
      return {
        ok: false,
        cancelled: true,
        duplicateDetected: true,
        originalProjectId: parsed.manifest.projectId,
      };
    }
  }

  const targetCaseId = duplicateDetected ? makeUniqueCaseId() : parsed.manifest.projectId;
  const targetName = makeNonCollidingCaseName(parsed.caseData.name, options.existingCases);

  // Save embedded binary assets first so references resolve cleanly when the board opens
  const warnings = [...parsed.warnings];
  if (parsed.imageBlobs.size > 0) {
    if (imageStore.isAvailable()) {
      for (const [id, blob] of parsed.imageBlobs.entries()) {
        await imageStore.save(scopedBlobId(targetCaseId, id), blob);
      }
    } else {
      warnings.push('IndexedDB unavailable: image assets could not be saved.');
    }
  }

  if (parsed.documentBlobs.size > 0 || parsed.thumbnailBlobs.size > 0) {
    if (documentStore.isAvailable()) {
      for (const [id, blob] of parsed.documentBlobs.entries()) {
        await documentStore.save(scopedBlobId(targetCaseId, id), blob);
      }
      for (const [id, blob] of parsed.thumbnailBlobs.entries()) {
        await documentStore.saveThumb(scopedBlobId(targetCaseId, id), blob);
      }
    } else {
      warnings.push('IndexedDB unavailable: document PDF assets could not be saved.');
    }
  }

  // Persist every project section into the isolated case namespace
  writeIfPresent('beboard.board.v1', targetCaseId, parsed.board.board);
  writeIfPresent('beboard.camera.v1', targetCaseId, parsed.board.camera);
  writeIfPresent('beboard.layerOrderMigrated.v1', targetCaseId, parsed.board.layerOrderMigrated);

  writeIfPresent('beboard.drawings.v1', targetCaseId, parsed.drawings.drawings);
  writeIfPresent('beboard.drawPrefs.v1', targetCaseId, parsed.drawings.drawPrefs);
  writeIfPresent('beboard.drawcolors.v1', targetCaseId, parsed.drawings.drawColors);

  writeIfPresent('beboard.notes.v1', targetCaseId, parsed.annotations.notes);
  writeIfPresent('beboard.colors.v1', targetCaseId, parsed.annotations.noteColors);
  writeIfPresent('beboard.photos.v1', targetCaseId, parsed.annotations.photos);
  writeIfPresent('beboard.documents.v1', targetCaseId, parsed.annotations.documents);
  writeIfPresent('beboard.pinneddocs.v1', targetCaseId, parsed.annotations.pinnedDocs);
  writeIfPresent('beboard.ropes.v1', targetCaseId, parsed.annotations.ropes);
  writeIfPresent('beboard.textboxes.v1', targetCaseId, parsed.annotations.textBoxes);
  writeIfPresent('beboard.shapes.v1', targetCaseId, parsed.annotations.shapes);
  writeIfPresent('beboard.customShapes.v1', targetCaseId, parsed.annotations.customShapes);
  writeIfPresent('beboard.arrows.v1', targetCaseId, parsed.annotations.arrows);
  writeIfPresent('beboard.arrowSnap.v1', targetCaseId, parsed.annotations.arrowSnap);
  writeIfPresent('beboard.groups.v1', targetCaseId, parsed.annotations.groups);

  writeIfPresent('beboard.drawingMaterials.v1', targetCaseId, parsed.materials.drawingMaterials);

  return {
    ok: true,
    caseId: targetCaseId,
    caseName: targetName,
    missingAssets: parsed.missingAssets,
    warnings,
    duplicateDetected,
    originalProjectId: parsed.manifest.projectId,
  };
}

/**
 * Triggers a browser file download for an exported `.beboard` Blob.
 */
export function triggerBeboardDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
