import {
  PROJECT_MAX_ARCHIVE_BYTES,
  PROJECT_MAX_ENTRY_COUNT,
  PROJECT_MAX_SINGLE_ENTRY_BYTES,
  PROJECT_MAX_TOTAL_UNCOMPRESSED_BYTES,
} from '../types/project';

export interface ArchiveEntryInput {
  path: string;
  data: Uint8Array;
}

export interface ParsedArchive {
  entries: Map<string, Uint8Array>;
  warnings: string[];
}

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

// Precompute IEEE 802.3 CRC-32 table once at module load
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Validates archive entry paths strictly to block path traversal (`..`, absolute paths,
 * drive prefixes, backslashes, null bytes, or empty segments).
 */
export function sanitizeArchivePath(rawPath: string): string | null {
  if (typeof rawPath !== 'string') return null;
  if (rawPath.length === 0 || rawPath.length > 260) return null;
  if (rawPath.includes('\0') || rawPath.includes('\\')) return null;
  if (rawPath.startsWith('/') || /^[a-zA-Z]:/.test(rawPath)) return null;

  const segments = rawPath.split('/');
  const clean: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return null;
    if (/[\u0000-\u001f]/.test(seg)) return null;
    clean.push(seg);
  }
  return clean.join('/');
}

/**
 * Creates a safe filename slug for embedded asset IDs inside `.beboard` archives.
 */
export function safeAssetFileSegment(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.+/g, '.').slice(0, 100);
  return cleaned.length > 0 ? cleaned : 'asset';
}

export function encodeUtf8(text: string): Uint8Array {
  return textEncoder.encode(text);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}

function writeDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  return {
    dosTime: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    dosDate: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  };
}

/**
 * Writes a standards-compliant ZIP archive (STORE method 0 + IEEE CRC-32).
 * Compatible with browser/Node, Windows Explorer, 7-Zip, macOS Archive Utility,
 * and future Electron ZIP libraries.
 */
export function createBeboardZip(
  entries: ReadonlyArray<ArchiveEntryInput>,
  now = new Date()
): Uint8Array {
  const normalized: Array<{ pathBytes: Uint8Array; data: Uint8Array; crc: number; offset: number }> = [];
  const seen = new Set<string>();
  const { dosTime, dosDate } = writeDosDateTime(now);

  let localTotalSize = 0;
  let centralTotalSize = 0;

  for (const entry of entries) {
    const safePath = sanitizeArchivePath(entry.path);
    if (!safePath) {
      throw new Error(`Invalid archive entry path: "${entry.path}"`);
    }
    if (seen.has(safePath)) {
      throw new Error(`Duplicate archive entry path: "${safePath}"`);
    }
    seen.add(safePath);

    const pathBytes = textEncoder.encode(safePath);
    const data = entry.data;
    const checksum = crc32(data);
    normalized.push({ pathBytes, data, crc: checksum, offset: localTotalSize });

    localTotalSize += 30 + pathBytes.length + data.length;
    centralTotalSize += 46 + pathBytes.length;
  }

  const totalSize = localTotalSize + centralTotalSize + 22;
  const output = new Uint8Array(totalSize);
  const view = new DataView(output.buffer);

  let cursor = 0;
  for (const item of normalized) {
    view.setUint32(cursor, LOCAL_FILE_HEADER_SIG, true);
    view.setUint16(cursor + 4, 20, true); // version needed: 2.0
    view.setUint16(cursor + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(cursor + 8, METHOD_STORE, true);
    view.setUint16(cursor + 10, dosTime, true);
    view.setUint16(cursor + 12, dosDate, true);
    view.setUint32(cursor + 14, item.crc, true);
    view.setUint32(cursor + 18, item.data.length, true);
    view.setUint32(cursor + 22, item.data.length, true);
    view.setUint16(cursor + 26, item.pathBytes.length, true);
    view.setUint16(cursor + 28, 0, true); // extra field length
    cursor += 30;
    output.set(item.pathBytes, cursor);
    cursor += item.pathBytes.length;
    output.set(item.data, cursor);
    cursor += item.data.length;
  }

  const centralDirStart = cursor;
  for (const item of normalized) {
    view.setUint32(cursor, CENTRAL_DIR_HEADER_SIG, true);
    view.setUint16(cursor + 4, 20, true); // version made by
    view.setUint16(cursor + 6, 20, true); // version needed
    view.setUint16(cursor + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(cursor + 10, METHOD_STORE, true);
    view.setUint16(cursor + 12, dosTime, true);
    view.setUint16(cursor + 14, dosDate, true);
    view.setUint32(cursor + 16, item.crc, true);
    view.setUint32(cursor + 20, item.data.length, true);
    view.setUint32(cursor + 24, item.data.length, true);
    view.setUint16(cursor + 28, item.pathBytes.length, true);
    view.setUint16(cursor + 30, 0, true); // extra len
    view.setUint16(cursor + 32, 0, true); // comment len
    view.setUint16(cursor + 34, 0, true); // disk number start
    view.setUint16(cursor + 36, 0, true); // internal attrs
    view.setUint32(cursor + 38, 0, true); // external attrs
    view.setUint32(cursor + 42, item.offset, true);
    cursor += 46;
    output.set(item.pathBytes, cursor);
    cursor += item.pathBytes.length;
  }

  view.setUint32(cursor, EOCD_SIG, true);
  view.setUint16(cursor + 4, 0, true); // disk number
  view.setUint16(cursor + 6, 0, true); // central dir start disk
  view.setUint16(cursor + 8, normalized.length, true);
  view.setUint16(cursor + 10, normalized.length, true);
  view.setUint32(cursor + 12, centralTotalSize, true);
  view.setUint32(cursor + 16, centralDirStart, true);
  view.setUint16(cursor + 20, 0, true); // comment length

  return output;
}

async function inflateRawBytes(
  compressed: Uint8Array,
  maxBytes: number
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Compressed (DEFLATE) entries are not supported in this runtime.');
  }
  const stream = new Blob([compressed.slice()])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('Archive entry exceeds maximum allowed uncompressed size.');
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return out;
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      return i;
    }
  }
  return -1;
}

/**
 * Parses and strictly validates a `.beboard` ZIP archive.
 * Checks signatures, CRC-32 checksums, path traversal, entry count caps, and size caps.
 */
export async function readBeboardZip(bytes: Uint8Array): Promise<ParsedArchive> {
  if (bytes.byteLength < 22) {
    throw new Error('Invalid project archive: file is too small or truncated.');
  }
  if (bytes.byteLength > PROJECT_MAX_ARCHIVE_BYTES) {
    throw new Error('Invalid project archive: file exceeds maximum supported size.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset < 0) {
    throw new Error('Invalid project archive: missing ZIP central directory.');
  }

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const centralDirDisk = view.getUint16(eocdOffset + 6, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (diskNumber !== 0 || centralDirDisk !== 0) {
    throw new Error('Invalid project archive: multi-disk ZIP archives are not supported.');
  }
  if (totalEntries > PROJECT_MAX_ENTRY_COUNT) {
    throw new Error('Invalid project archive: contains too many files.');
  }
  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error('Invalid project archive: corrupted central directory bounds.');
  }

  const entries = new Map<string, Uint8Array>();
  const warnings: string[] = [];
  let cursor = centralDirOffset;
  let declaredTotalUncompressed = 0;
  let actualTotalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error('Invalid project archive: corrupted central directory entry.');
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
      throw new Error('Invalid project archive: entry metadata out of bounds.');
    }

    const rawName = textDecoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    // Reject encrypted entries and Unix symlink entries
    if ((flags & 0x0001) !== 0) {
      throw new Error(`Invalid project archive: encrypted entry "${rawName}" is not supported.`);
    }
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new Error(`Invalid project archive: symlink entry "${rawName}" is not allowed.`);
    }

    // Skip explicit directory entries cleanly
    if (rawName.endsWith('/')) continue;

    const safePath = sanitizeArchivePath(rawName);
    if (!safePath) {
      throw new Error(`Invalid project archive: unsafe entry path "${rawName}".`);
    }
    if (entries.has(safePath)) {
      throw new Error(`Invalid project archive: duplicate entry path "${safePath}".`);
    }
    if (method === METHOD_STORE && compressedSize !== uncompressedSize) {
      throw new Error(`Invalid project archive: size mismatch for stored entry "${safePath}".`);
    }
    if (uncompressedSize > PROJECT_MAX_SINGLE_ENTRY_BYTES) {
      throw new Error(`Invalid project archive: entry "${safePath}" exceeds size limit.`);
    }
    declaredTotalUncompressed += uncompressedSize;
    if (declaredTotalUncompressed > PROJECT_MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Invalid project archive: uncompressed size exceeds safety limit.');
    }

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== LOCAL_FILE_HEADER_SIG
    ) {
      throw new Error(`Invalid project archive: corrupted local header for "${safePath}".`);
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`Invalid project archive: truncated data for "${safePath}".`);
    }

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    const remainingBudget = Math.max(
      0,
      PROJECT_MAX_TOTAL_UNCOMPRESSED_BYTES - actualTotalUncompressed
    );
    const entryBudget = Math.min(PROJECT_MAX_SINGLE_ENTRY_BYTES, remainingBudget);

    let data: Uint8Array;
    if (method === METHOD_STORE) {
      if (rawSlice.byteLength > entryBudget) {
        throw new Error('Invalid project archive: uncompressed size exceeds safety limit.');
      }
      data = rawSlice.slice();
    } else if (method === METHOD_DEFLATE) {
      data = await inflateRawBytes(rawSlice, entryBudget);
    } else {
      throw new Error(`Invalid project archive: unsupported compression method (${method}) for "${safePath}".`);
    }

    actualTotalUncompressed += data.byteLength;
    if (actualTotalUncompressed > PROJECT_MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('Invalid project archive: uncompressed size exceeds safety limit.');
    }

    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`Invalid project archive: checksum mismatch for "${safePath}".`);
    }

    entries.set(safePath, data);
  }

  return { entries, warnings };
}
