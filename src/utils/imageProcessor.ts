import {
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_PIXELS,
  PHOTO_ENCODE_QUALITY,
  PHOTO_MAX_LONG_SIDE_PX,
} from '../types/photo';

export type SupportedImageFormat = 'jpeg' | 'png' | 'webp';

export interface ImageHeaderInfo {
  valid: boolean;
  format?: SupportedImageFormat;
  width?: number;
  height?: number;
  reason?: string;
}

function readUint16BE(b: Uint8Array, off: number): number {
  return (b[off] << 8) | b[off + 1];
}

function readUint32BE(b: Uint8Array, off: number): number {
  return (
    ((b[off] << 24) | (b[off + 1] << 16) | (b[off + 2] << 8) | b[off + 3]) >>> 0
  );
}

function readUint24LE(b: Uint8Array, off: number): number {
  return b[off] | (b[off + 1] << 8) | (b[off + 2] << 16);
}

function matchesAscii(b: Uint8Array, off: number, str: string): boolean {
  if (off + str.length > b.length) return false;
  for (let i = 0; i < str.length; i++) {
    if (b[off + i] !== str.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Inspects real file header bytes for PNG IHDR, JPEG SOF, or WebP (RIFF..WEBP + VP8/VP8L/VP8X).
 * Rejects SVG, GIF, HEIC and unknown formats, and reads dimensions before bitmap decoding.
 */
export function inspectImageHeader(bytes: Uint8Array): ImageHeaderInfo {
  if (bytes.length < 12) {
    return { valid: false, reason: 'File is empty or corrupted.' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A + IHDR at offset 12..23
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    if (bytes.length < 24 || !matchesAscii(bytes, 12, 'IHDR')) {
      return { valid: false, reason: 'Invalid PNG header.' };
    }
    const width = readUint32BE(bytes, 16);
    const height = readUint32BE(bytes, 20);
    if (width <= 0 || height <= 0) {
      return { valid: false, reason: 'Invalid PNG dimensions.' };
    }
    return { valid: true, format: 'png', width, height };
  }

  // WebP: RIFF at 0..3 and WEBP at 8..11
  if (matchesAscii(bytes, 0, 'RIFF') && matchesAscii(bytes, 8, 'WEBP')) {
    if (bytes.length < 20) {
      return { valid: false, reason: 'Incomplete WebP header.' };
    }
    if (matchesAscii(bytes, 12, 'VP8 ')) {
      // Lossy VP8 bitstream frame header starts at chunk payload offset 20
      if (
        bytes.length < 30 ||
        bytes[23] !== 0x9d ||
        bytes[24] !== 0x01 ||
        bytes[25] !== 0x2a
      ) {
        return { valid: false, reason: 'Invalid WebP VP8 header.' };
      }
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      if (width <= 0 || height <= 0) {
        return { valid: false, reason: 'Invalid WebP VP8 dimensions.' };
      }
      return { valid: true, format: 'webp', width, height };
    }

    if (matchesAscii(bytes, 12, 'VP8L')) {
      if (bytes.length < 25 || bytes[20] !== 0x2f) {
        return { valid: false, reason: 'Invalid WebP VP8L header.' };
      }
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const bits = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return { valid: true, format: 'webp', width, height };
    }

    if (matchesAscii(bytes, 12, 'VP8X')) {
      if (bytes.length < 30) {
        return { valid: false, reason: 'Invalid WebP VP8X header.' };
      }
      const width = readUint24LE(bytes, 24) + 1;
      const height = readUint24LE(bytes, 27) + 1;
      return { valid: true, format: 'webp', width, height };
    }

    return { valid: false, reason: 'Unsupported WebP chunk layout.' };
  }

  // JPEG: FF D8 FF followed by SOF marker
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset++;
      }
      if (offset >= bytes.length) break;
      const marker = bytes[offset];
      offset++;

      // Standalone markers without length
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        continue;
      }
      if (marker === 0xda || marker === 0xd9) {
        // Start of Scan / EOI reached without SOF in inspected buffer
        break;
      }
      if (offset + 2 > bytes.length) break;
      const segLen = readUint16BE(bytes, offset);
      if (segLen < 2) break;

      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (offset + 7 > bytes.length) {
          return { valid: false, reason: 'Incomplete JPEG SOF header.' };
        }
        const height = readUint16BE(bytes, offset + 3);
        const width = readUint16BE(bytes, offset + 5);
        if (width <= 0 || height <= 0) {
          return { valid: false, reason: 'Invalid JPEG dimensions.' };
        }
        return { valid: true, format: 'jpeg', width, height };
      }

      offset += segLen;
    }

    return {
      valid: false,
      reason: 'Could not read JPEG image dimensions from file header.',
    };
  }

  // Explicit friendly rejections for SVG / GIF / HEIC
  const headText = new TextDecoder('utf-8', { fatal: false })
    .decode(bytes.subarray(0, Math.min(256, bytes.length)))
    .trimStart()
    .toLowerCase();
  if (headText.startsWith('<svg') || headText.includes('<svg')) {
    return { valid: false, reason: 'SVG files are not allowed. Use JPEG, PNG or WebP.' };
  }
  if (matchesAscii(bytes, 0, 'GIF87a') || matchesAscii(bytes, 0, 'GIF89a')) {
    return { valid: false, reason: 'GIF files are not supported. Use JPEG, PNG or WebP.' };
  }
  if (
    matchesAscii(bytes, 4, 'ftypheic') ||
    matchesAscii(bytes, 4, 'ftypheix') ||
    matchesAscii(bytes, 4, 'ftypmif1') ||
    matchesAscii(bytes, 4, 'ftypavif')
  ) {
    return { valid: false, reason: 'HEIC/AVIF files are not supported. Use JPEG, PNG or WebP.' };
  }

  return {
    valid: false,
    reason: 'Unsupported file format. Only JPEG, PNG and WebP are accepted.',
  };
}

/**
 * Validates size (<= 15 MB), real magic bytes, and pixel count (<= 16,000,000 px) before decoding.
 */
export async function validateImageFile(
  file: Blob
): Promise<{ valid: true; info: ImageHeaderInfo } | { valid: false; reason: string }> {
  if (file.size <= 0) {
    return { valid: false, reason: 'Selected file is empty.' };
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    return { valid: false, reason: 'Image exceeds the 15 MB limit.' };
  }

  // Read enough prefix bytes to reach JPEG SOF past EXIF/ICC segments
  const sliceSize = Math.min(file.size, 256 * 1024);
  const buf = await file.slice(0, sliceSize).arrayBuffer();
  const info = inspectImageHeader(new Uint8Array(buf));
  if (!info.valid || !info.width || !info.height) {
    return { valid: false, reason: info.reason ?? 'Unsupported image file.' };
  }

  if (info.width * info.height > MAX_IMAGE_PIXELS) {
    return {
      valid: false,
      reason: 'Image exceeds the 16,000,000 pixel limit.',
    };
  }

  return { valid: true, info };
}

class AsyncSemaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  private readonly maxConcurrent: number;

  constructor(maxConcurrent: number) {
    this.maxConcurrent = maxConcurrent;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}

// Limits concurrent browser image decodes/uploads to 2 so the UI stays responsive
export const imageDecodeQueue = new AsyncSemaphore(2);

export interface ProcessedImageResult {
  blob: Blob;
  width: number;
  height: number;
  aspect: number;
  decodePath: 'createImageBitmap' | 'html-image';
  outputMime: string;
}

async function decodeViaHtmlImage(
  file: Blob
): Promise<{ source: HTMLImageElement; width: number; height: number; cleanup: () => void }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => {
        img.src = '';
        URL.revokeObjectURL(url);
      },
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Validates, decodes (applying EXIF orientation), caps longest side to 1600 px,
 * and re-encodes as WebP ~0.85 (falling back to white-backed JPEG ~0.85 if WebP is unsupported),
 * stripping all EXIF/GPS metadata and immediately releasing bitmaps/canvases/URLs.
 */
export async function processImageFile(file: Blob): Promise<ProcessedImageResult> {
  const check = await validateImageFile(file);
  if (!check.valid) {
    throw new Error(check.reason);
  }

  return imageDecodeQueue.run(async () => {
    let drawSource: CanvasImageSource | null = null;
    let srcW = 0;
    let srcH = 0;
    let decodePath: 'createImageBitmap' | 'html-image' = 'createImageBitmap';
    let cleanupDecode: () => void = () => {};

    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file, {
          imageOrientation: 'from-image',
        });
        drawSource = bitmap;
        srcW = bitmap.width;
        srcH = bitmap.height;
        cleanupDecode = () => bitmap.close();
      } catch {
        const fallback = await decodeViaHtmlImage(file);
        drawSource = fallback.source;
        srcW = fallback.width;
        srcH = fallback.height;
        decodePath = 'html-image';
        cleanupDecode = fallback.cleanup;
      }
    } else {
      const fallback = await decodeViaHtmlImage(file);
      drawSource = fallback.source;
      srcW = fallback.width;
      srcH = fallback.height;
      decodePath = 'html-image';
      cleanupDecode = fallback.cleanup;
    }

    const canvas = document.createElement('canvas');
    try {
      if (srcW <= 0 || srcH <= 0 || srcW * srcH > MAX_IMAGE_PIXELS) {
        throw new Error('Image dimensions are invalid or exceed 16,000,000 pixels.');
      }

      const maxDim = Math.max(srcW, srcH);
      const scale =
        maxDim > PHOTO_MAX_LONG_SIDE_PX ? PHOTO_MAX_LONG_SIDE_PX / maxDim : 1;
      const outW = Math.max(1, Math.round(srcW * scale));
      const outH = Math.max(1, Math.round(srcH * scale));

      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not initialize image processor canvas.');
      }

      ctx.drawImage(drawSource, 0, 0, outW, outH);
      // Free decoded source bitmap immediately before encoding
      cleanupDecode();
      cleanupDecode = () => {};

      let blob = await canvasToBlobAsync(canvas, 'image/webp', PHOTO_ENCODE_QUALITY);
      if (!blob || blob.type !== 'image/webp') {
        // Fill white behind transparent regions before encoding fallback JPEG
        ctx.save();
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, outW, outH);
        ctx.restore();
        blob = await canvasToBlobAsync(canvas, 'image/jpeg', PHOTO_ENCODE_QUALITY);
      }

      if (!blob) {
        throw new Error('Could not encode processed image.');
      }

      return {
        blob,
        width: outW,
        height: outH,
        aspect: outW / outH,
        decodePath,
        outputMime: blob.type,
      };
    } finally {
      cleanupDecode();
      canvas.width = 0;
      canvas.height = 0;
    }
  });
}
