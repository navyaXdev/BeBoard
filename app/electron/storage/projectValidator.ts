import path from 'node:path';
import {
  PROJECT_FILE_EXTENSION,
  PROJECT_FORMAT_ID,
  PROJECT_MAX_ARCHIVE_BYTES,
  PROJECT_MAX_ENTRY_COUNT,
  PROJECT_MAX_SINGLE_ENTRY_BYTES,
  PROJECT_MAX_TOTAL_UNCOMPRESSED_BYTES,
  PROJECT_SCHEMA_VERSION,
} from '../../../src/types/project';
import {
  crc32,
  sanitizeArchivePath,
} from '../../../src/utils/beboardArchive';

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const CONTROL_CHAR_RE = /[\u0000-\u001f]/;
const WINDOWS_RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)/i;

const textDecoder = new TextDecoder('utf-8', { fatal: false });

export interface ValidatedProjectManifestSummary {
  format: typeof PROJECT_FORMAT_ID;
  schemaVersion: number;
  appVersion: string;
  projectId: string;
  caseName: string;
  createdAt: number;
  exportedAt: number;
  assetCounts: {
    images: number;
    documents: number;
    thumbnails: number;
  };
  unknownFieldsPreserved: string[];
}

export type ProjectValidationResult =
  | {
      ok: true;
      manifest: ValidatedProjectManifestSummary;
      missingAssets: string[];
      warnings: string[];
    }
  | {
      ok: false;
      code:
        | 'INVALID_SIZE'
        | 'INVALID_ARCHIVE'
        | 'CORRUPT_CHECKSUM'
        | 'CORRUPT_MANIFEST'
        | 'UNSUPPORTED_FORMAT'
        | 'UNSUPPORTED_VERSION'
        | 'PATH_TRAVERSAL';
      error: string;
    };

export function validateProjectFilePath(rawPath: unknown): {
  ok: true;
  filePath: string;
} | {
  ok: false;
  error: string;
} {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    return { ok: false, error: 'Project path is required.' };
  }
  if (rawPath.length > 520 || CONTROL_CHAR_RE.test(rawPath)) {
    return { ok: false, error: 'Project path contains invalid characters.' };
  }
  if (rawPath.startsWith('\\\\') || rawPath.startsWith('//')) {
    return { ok: false, error: 'Network UNC paths are not supported directly.' };
  }
  if (!path.isAbsolute(rawPath)) {
    return { ok: false, error: 'Project path must be an absolute path.' };
  }
  const normalized = path.resolve(rawPath);
  const ext = path.extname(normalized).toLowerCase();
  if (ext !== PROJECT_FILE_EXTENSION) {
    return { ok: false, error: `Project files must end with ${PROJECT_FILE_EXTENSION}.` };
  }
  const base = path.basename(normalized);
  if (WINDOWS_RESERVED_NAME_RE.test(base)) {
    return { ok: false, error: 'Project filename is reserved by Windows.' };
  }
  return { ok: true, filePath: normalized };
}

export function normalizeSafeProjectFileName(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72);
  const stem = !cleaned || WINDOWS_RESERVED_NAME_RE.test(cleaned) ? 'beboard-project' : cleaned;
  return `${stem}${PROJECT_FILE_EXTENSION}`;
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) return i;
  }
  return -1;
}

/**
 * Validates a `.beboard` ZIP buffer without mutating any local state or loading
 * embedded binary asset payloads unnecessarily into memory.
 */
export function validateBeboardBuffer(bytes: Uint8Array): ProjectValidationResult {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 22) {
    return {
      ok: false,
      code: 'INVALID_ARCHIVE',
      error: 'The selected file is empty or not a valid .beboard archive.',
    };
  }
  if (bytes.byteLength > PROJECT_MAX_ARCHIVE_BYTES) {
    return {
      ok: false,
      code: 'INVALID_SIZE',
      error: 'The project file exceeds the maximum supported size (150 MB).',
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset < 0) {
    return {
      ok: false,
      code: 'INVALID_ARCHIVE',
      error: 'Invalid .beboard archive: missing ZIP central directory.',
    };
  }

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const centralDirDisk = view.getUint16(eocdOffset + 6, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (diskNumber !== 0 || centralDirDisk !== 0) {
    return {
      ok: false,
      code: 'INVALID_ARCHIVE',
      error: 'Multi-disk ZIP archives are not supported.',
    };
  }
  if (totalEntries > PROJECT_MAX_ENTRY_COUNT) {
    return {
      ok: false,
      code: 'INVALID_SIZE',
      error: 'Invalid .beboard archive: too many embedded files.',
    };
  }
  if (centralDirOffset + centralDirSize > eocdOffset) {
    return {
      ok: false,
      code: 'INVALID_ARCHIVE',
      error: 'Invalid .beboard archive: corrupted directory bounds.',
    };
  }

  const entryPaths = new Set<string>();
  const warnings: string[] = [];
  let manifestSlice: { method: number; expectedCrc: number; raw: Uint8Array } | null = null;
  let totalUncompressed = 0;
  let cursor = centralDirOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== CENTRAL_DIR_HEADER_SIG) {
      return {
        ok: false,
        code: 'INVALID_ARCHIVE',
        error: 'Invalid .beboard archive: corrupted entry metadata.',
      };
    }

    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const externalAttrs = view.getUint32(cursor + 38, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    if (cursor + 46 + nameLen + extraLen + commentLen > bytes.byteLength) {
      return {
        ok: false,
        code: 'INVALID_ARCHIVE',
        error: 'Invalid .beboard archive: truncated entry header.',
      };
    }

    const rawName = textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    // Reject encrypted entries and Unix symlink entries
    if ((flags & 0x0001) !== 0) {
      return {
        ok: false,
        code: 'INVALID_ARCHIVE',
        error: `Encrypted entry "${rawName}" is not supported in .beboard archives.`,
      };
    }
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      return {
        ok: false,
        code: 'PATH_TRAVERSAL',
        error: `Symlink entry "${rawName}" is not allowed inside .beboard archives.`,
      };
    }

    if (rawName.endsWith('/')) continue;

    const safePath = sanitizeArchivePath(rawName);
    if (!safePath) {
      return {
        ok: false,
        code: 'PATH_TRAVERSAL',
        error: `Unsafe entry path rejected inside archive: "${rawName}".`,
      };
    }
    if (entryPaths.has(safePath)) {
      return {
        ok: false,
        code: 'INVALID_ARCHIVE',
        error: `Duplicate entry path rejected inside archive: "${safePath}".`,
      };
    }
    if (method === METHOD_STORE && compressedSize !== uncompressedSize) {
      return {
        ok: false,
        code: 'INVALID_ARCHIVE',
        error: `Size mismatch for stored entry "${safePath}".`,
      };
    }
    if (uncompressedSize > PROJECT_MAX_SINGLE_ENTRY_BYTES) {
      return {
        ok: false,
        code: 'INVALID_SIZE',
        error: `Archive entry "${safePath}" exceeds maximum single-file size.`,
      };
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > PROJECT_MAX_TOTAL_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        code: 'INVALID_SIZE',
        error: 'Archive uncompressed size exceeds safety limit.',
      };
    }

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== LOCAL_FILE_HEADER_SIG
    ) {
      return {
        ok: false,
        code: 'INVALID_ARCHIVE',
        error: `Corrupted local header for "${safePath}".`,
      };
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      return {
        ok: false,
        code: 'INVALID_ARCHIVE',
        error: `Truncated payload for "${safePath}".`,
      };
    }

    if (method !== METHOD_STORE && method !== METHOD_DEFLATE) {
      return {
        ok: false,
        code: 'INVALID_ARCHIVE',
        error: `Unsupported compression method (${method}) for "${safePath}".`,
      };
    }

    if (method === METHOD_STORE) {
      const actualCrc = crc32(bytes.subarray(dataStart, dataEnd));
      if (actualCrc !== expectedCrc) {
        return {
          ok: false,
          code: 'CORRUPT_CHECKSUM',
          error: `Checksum mismatch for "${safePath}". The project file may be corrupted.`,
        };
      }
    }

    entryPaths.add(safePath);
    if (safePath === 'manifest.json') {
      manifestSlice = {
        method,
        expectedCrc,
        raw: bytes.subarray(dataStart, dataEnd),
      };
    }
  }

  if (!manifestSlice) {
    return {
      ok: false,
      code: 'CORRUPT_MANIFEST',
      error: 'Missing required manifest.json in project file.',
    };
  }
  if (!entryPaths.has('project/case.json') || !entryPaths.has('project/board.json')) {
    return {
      ok: false,
      code: 'CORRUPT_MANIFEST',
      error: 'Project archive is missing required case or board data.',
    };
  }

  if (manifestSlice.method !== METHOD_STORE) {
    return {
      ok: false,
      code: 'CORRUPT_MANIFEST',
      error: 'Compressed manifest.json is not supported by synchronous validator.',
    };
  }

  let parsedManifest: Record<string, unknown>;
  try {
    const rawObj: unknown = JSON.parse(textDecoder.decode(manifestSlice.raw));
    if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) {
      return {
        ok: false,
        code: 'CORRUPT_MANIFEST',
        error: 'Project manifest must be a JSON object.',
      };
    }
    parsedManifest = rawObj as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      code: 'CORRUPT_MANIFEST',
      error: 'Corrupted JSON in manifest.json.',
    };
  }

  if (parsedManifest.format !== PROJECT_FORMAT_ID) {
    return {
      ok: false,
      code: 'UNSUPPORTED_FORMAT',
      error: 'Unrecognized project format. Expected a BeBoard (.beboard) project.',
    };
  }

  if (parsedManifest.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_VERSION',
      error: `Unsupported project schema version (${String(parsedManifest.schemaVersion)}). This version of BeBoard supports schema v${PROJECT_SCHEMA_VERSION}.`,
    };
  }

  const projectId =
    typeof parsedManifest.projectId === 'string' ? parsedManifest.projectId.trim() : '';
  const caseName =
    typeof parsedManifest.caseName === 'string' ? parsedManifest.caseName.trim() : '';
  if (!projectId || !caseName) {
    return {
      ok: false,
      code: 'CORRUPT_MANIFEST',
      error: 'Project manifest is missing required projectId or caseName.',
    };
  }

  const knownKeys = new Set([
    'format',
    'schemaVersion',
    'appVersion',
    'projectId',
    'caseName',
    'createdAt',
    'exportedAt',
    'assets',
  ]);
  const unknownFieldsPreserved = Object.keys(parsedManifest).filter((k) => !knownKeys.has(k));

  const assetsObj =
    parsedManifest.assets && typeof parsedManifest.assets === 'object'
      ? (parsedManifest.assets as Record<string, unknown>)
      : {};
  const imgs = Array.isArray(assetsObj.images) ? assetsObj.images : [];
  const docs = Array.isArray(assetsObj.documents) ? assetsObj.documents : [];
  const thumbs = Array.isArray(assetsObj.thumbnails) ? assetsObj.thumbnails : [];

  const missingAssets: string[] = [];
  for (const [label, list] of [
    ['image', imgs],
    ['document', docs],
    ['thumbnail', thumbs],
  ] as const) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.path === 'string' && !entryPaths.has(rec.path)) {
        missingAssets.push(`${label}:${String(rec.id ?? rec.path)}`);
      }
    }
  }
  if (missingAssets.length > 0) {
    warnings.push(`${missingAssets.length} embedded asset(s) referenced in manifest are missing.`);
  }
  if (unknownFieldsPreserved.length > 0) {
    warnings.push(
      `Preserving ${unknownFieldsPreserved.length} unknown manifest field(s) for forward compatibility.`
    );
  }

  return {
    ok: true,
    manifest: {
      format: PROJECT_FORMAT_ID,
      schemaVersion: PROJECT_SCHEMA_VERSION,
      appVersion:
        typeof parsedManifest.appVersion === 'string' ? parsedManifest.appVersion : 'unknown',
      projectId,
      caseName,
      createdAt:
        typeof parsedManifest.createdAt === 'number' && Number.isFinite(parsedManifest.createdAt)
          ? parsedManifest.createdAt
          : Date.now(),
      exportedAt:
        typeof parsedManifest.exportedAt === 'number' && Number.isFinite(parsedManifest.exportedAt)
          ? parsedManifest.exportedAt
          : Date.now(),
      assetCounts: {
        images: imgs.length,
        documents: docs.length,
        thumbnails: thumbs.length,
      },
      unknownFieldsPreserved,
    },
    missingAssets,
    warnings,
  };
}
