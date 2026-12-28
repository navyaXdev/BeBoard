export const PROJECT_FILE_EXTENSION = '.beboard';
export const PROJECT_FORMAT_ID = 'beboard-project';
export const PROJECT_SCHEMA_VERSION = 1;
export const PROJECT_APP_VERSION = '0.1.0';

export const PROJECT_MAX_ARCHIVE_BYTES = 150 * 1024 * 1024; // 150 MB
export const PROJECT_MAX_ENTRY_COUNT = 2000;
export const PROJECT_MAX_SINGLE_ENTRY_BYTES = 60 * 1024 * 1024; // 60 MB
export const PROJECT_MAX_TOTAL_UNCOMPRESSED_BYTES = 250 * 1024 * 1024; // 250 MB

export const LEGACY_MIGRATION_STORAGE_KEY = 'beboard.legacyMigration.v1';

export type ProjectSavePhase = 'idle' | 'saving' | 'saved' | 'error';

export interface ProjectSaveStatus {
  phase: ProjectSavePhase;
  lastSavedAt: number | null;
  errorMessage: string | null;
}

export interface ProjectAssetEntry {
  id: string;
  path: string;
  mimeType: string;
  size: number;
}

export interface ProjectManifestV1 {
  format: typeof PROJECT_FORMAT_ID;
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  appVersion: string;
  projectId: string;
  caseName: string;
  createdAt: number;
  exportedAt: number;
  assets: {
    images: ProjectAssetEntry[];
    documents: ProjectAssetEntry[];
    thumbnails: ProjectAssetEntry[];
  };
}

export interface ProjectCaseJsonV1 {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number | null;
  isFavorite: boolean;
  status: 'active' | 'archived';
}

export interface ProjectBoardJsonV1 {
  board: unknown;
  camera: unknown;
  layerOrderMigrated: unknown;
}

export interface ProjectDrawingsJsonV1 {
  drawings: unknown;
  drawPrefs: unknown;
  drawColors: unknown;
}

export interface ProjectAnnotationsJsonV1 {
  notes: unknown;
  noteColors: unknown;
  photos: unknown;
  documents: unknown;
  pinnedDocs: unknown;
  ropes: unknown;
  textBoxes: unknown;
  shapes: unknown;
  customShapes: unknown;
  arrows: unknown;
  arrowSnap: unknown;
  groups: unknown;
}

export interface ProjectMaterialsJsonV1 {
  drawingMaterials: unknown;
}

export interface ParsedBeboardProject {
  manifest: ProjectManifestV1;
  caseData: ProjectCaseJsonV1;
  board: ProjectBoardJsonV1;
  drawings: ProjectDrawingsJsonV1;
  annotations: ProjectAnnotationsJsonV1;
  materials: ProjectMaterialsJsonV1;
  imageBlobs: Map<string, Blob>;
  documentBlobs: Map<string, Blob>;
  thumbnailBlobs: Map<string, Blob>;
  missingAssets: string[];
  warnings: string[];
}

export type DuplicateProjectPolicy = 'keep-both' | 'cancel';

export interface ProjectImportResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  caseId?: string;
  caseName?: string;
  missingAssets?: string[];
  warnings?: string[];
  duplicateDetected?: boolean;
  originalProjectId?: string;
}

export interface LegacyMigrationRecordV1 {
  version: 1;
  status: 'migrated' | 'dismissed';
  targetCaseId: string | null;
  migratedAt: number | null;
  copiedKeyCount: number;
  copiedImageCount: number;
  copiedDocumentCount: number;
}
