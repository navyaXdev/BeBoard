import {
  AnnotationMode,
  GlobalWorkerOptions,
  InvalidPDFException,
  PasswordException,
  RenderingCancelledException,
  VerbosityLevel,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { MAX_PDF_FILE_BYTES, MAX_PDF_PAGES } from '../types/document';
import { clampSheetRatioHW } from './documentBounds';

export const PDF_HEADER_SCAN_BYTES = 1024;
export const PDF_LOAD_TIMEOUT_MS = 30_000;
export const MAX_OPEN_PDF_DOCS = 3;
export const MAX_PDF_PAGE_CANVAS_SIDE_PX = 2048;
export const MAX_PDF_PAGE_AREA_PX = 4_200_000;
export const PDF_MAX_EMBEDDED_IMAGE_PIXELS = 16_777_216; // 4096 x 4096 cap per XObject image

let workerInitialized = false;

function ensurePdfWorkerConfigured(): void {
  if (workerInitialized) return;
  workerInitialized = true;
  if (typeof GlobalWorkerOptions !== 'undefined') {
    GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
}

function getLocalPdfjsAssetBaseUrl(): string {
  const base =
    (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
  const normalized = base.endsWith('/') ? base : `${base}/`;
  if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
    return `${window.location.origin}${normalized}pdfjs/`;
  }
  return `${normalized}pdfjs/`;
}

export interface PdfValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Checks whether "%PDF-" (0x25 0x50 0x44 0x46 0x2D) appears within the first 1024 bytes.
 */
export function hasPdfHeaderSignature(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, PDF_HEADER_SCAN_BYTES);
  if (limit < 5) return false;
  for (let i = 0; i <= limit - 5; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

export async function validatePdfFile(file: Blob): Promise<PdfValidationResult> {
  if (file.size <= 0) {
    return { valid: false, reason: 'PDF file is empty.' };
  }
  if (file.size > MAX_PDF_FILE_BYTES) {
    return { valid: false, reason: 'PDF exceeds the 40 MB limit.' };
  }

  try {
    const headerBuf = await file.slice(0, PDF_HEADER_SCAN_BYTES).arrayBuffer();
    const bytes = new Uint8Array(headerBuf);
    if (!hasPdfHeaderSignature(bytes)) {
      return {
        valid: false,
        reason: 'Unsupported or fake file. Please choose a real PDF file.',
      };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Could not read PDF file.' };
  }
}

export function isPdfFilenameOrMime(file: Pick<File, 'name' | 'type'>): boolean {
  if (file.type === 'application/pdf') return true;
  return file.name.toLowerCase().endsWith('.pdf');
}

export interface DirectSheetRenderPlan {
  directSingleCanvas: boolean;
  sheetWidth: number;
  sheetHeight: number;
  renderScale: number;
  renderWidth: number;
  renderHeight: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Plans single-pass PDF.js rasterization onto a sheet canvas without intermediate bilinear resampling:
 * - Matching aspect ratios render directly into the final sheet canvas (`directSingleCanvas = true`).
 * - Mixed-aspect pages render at exact integer destination pixels and blit 1:1 with centered white margins.
 */
export function computeDirectSheetRenderPlan(
  rawWidth: number,
  rawHeight: number,
  targetLongSidePx: number,
  sheetRatioHW: number,
  maxCanvasSidePx: number = MAX_PDF_PAGE_CANVAS_SIDE_PX,
  maxCanvasAreaPx: number = MAX_PDF_PAGE_AREA_PX
): DirectSheetRenderPlan {
  const safeRawW = Math.max(0.01, Number.isFinite(rawWidth) ? rawWidth : 612);
  const safeRawH = Math.max(0.01, Number.isFinite(rawHeight) ? rawHeight : 792);
  const clampedRatio = clampSheetRatioHW(sheetRatioHW);
  const safeMaxSide = Math.max(1, Math.round(maxCanvasSidePx));
  const safeMaxArea = Math.max(1, Math.round(maxCanvasAreaPx));
  const targetLong = Math.max(1, Math.min(safeMaxSide, Math.round(targetLongSidePx)));

  let sheetWidth =
    clampedRatio >= 1 ? Math.max(1, Math.round(targetLong / clampedRatio)) : targetLong;
  let sheetHeight =
    clampedRatio >= 1 ? targetLong : Math.max(1, Math.round(targetLong * clampedRatio));

  const area = sheetWidth * sheetHeight;
  if (area > safeMaxArea) {
    const k = Math.sqrt(safeMaxArea / area);
    sheetWidth = Math.max(1, Math.floor(sheetWidth * k));
    sheetHeight = Math.max(1, Math.floor(sheetHeight * k));
  }

  const rawRatioHW = safeRawH / safeRawW;
  if (Math.abs(rawRatioHW - clampedRatio) <= 0.015) {
    const scale = Math.min(sheetWidth / safeRawW, sheetHeight / safeRawH);
    const rw = Math.max(1, Math.round(safeRawW * scale));
    const rh = Math.max(1, Math.round(safeRawH * scale));
    return {
      directSingleCanvas: true,
      sheetWidth: rw,
      sheetHeight: rh,
      renderScale: scale,
      renderWidth: rw,
      renderHeight: rh,
      offsetX: 0,
      offsetY: 0,
    };
  }

  const padX = Math.round(sheetWidth * 0.025);
  const padY = Math.round(sheetHeight * 0.025);
  const innerW = Math.max(1, sheetWidth - padX * 2);
  const innerH = Math.max(1, sheetHeight - padY * 2);
  const fitScale = Math.min(innerW / safeRawW, innerH / safeRawH);
  const drawW = Math.max(1, Math.min(sheetWidth, Math.round(safeRawW * fitScale)));
  const drawH = Math.max(1, Math.min(sheetHeight, Math.round(safeRawH * fitScale)));

  return {
    directSingleCanvas: false,
    sheetWidth,
    sheetHeight,
    renderScale: fitScale,
    renderWidth: drawW,
    renderHeight: drawH,
    offsetX: Math.round((sheetWidth - drawW) / 2),
    offsetY: Math.round((sheetHeight - drawH) / 2),
  };
}

/**
 * Computes canvas dimensions bounded by explicit max side & pixel area caps
 * (defaults to 2048 px / 4.2M px for general PDF uses; board/viewer close-ups pass explicit caps).
 */
export function computeSafePageRenderScale(
  rawWidth: number,
  rawHeight: number,
  targetLongSidePx: number,
  maxCanvasSidePx: number = MAX_PDF_PAGE_CANVAS_SIDE_PX,
  maxCanvasAreaPx: number = MAX_PDF_PAGE_AREA_PX
): { scale: number; width: number; height: number } {
  const safeRawW = Math.max(0.01, Number.isFinite(rawWidth) ? rawWidth : 612);
  const safeRawH = Math.max(0.01, Number.isFinite(rawHeight) ? rawHeight : 792);
  const safeMaxSide = Math.max(1, Math.round(maxCanvasSidePx));
  const safeMaxArea = Math.max(1, Math.round(maxCanvasAreaPx));
  const cappedLongSide = Math.max(
    1,
    Math.min(safeMaxSide, Math.round(targetLongSidePx))
  );

  const rawLong = Math.max(safeRawW, safeRawH);
  let scale = cappedLongSide / rawLong;

  // Enforce total pixel budget <= safeMaxArea pixels and side limits 1..safeMaxSide
  let w = Math.max(1, Math.round(safeRawW * scale));
  let h = Math.max(1, Math.round(safeRawH * scale));
  if (w > safeMaxSide || h > safeMaxSide) {
    const k = Math.min(safeMaxSide / w, safeMaxSide / h);
    scale *= k;
    w = Math.max(1, Math.round(safeRawW * scale));
    h = Math.max(1, Math.round(safeRawH * scale));
  }

  const area = w * h;
  if (area > safeMaxArea) {
    const areaFactor = Math.sqrt(safeMaxArea / area);
    scale *= areaFactor;
    w = Math.max(1, Math.floor(safeRawW * scale));
    h = Math.max(1, Math.floor(safeRawH * scale));
  }

  return {
    scale,
    width: Math.max(1, w),
    height: Math.max(1, h),
  };
}

export class PdfLoadError extends Error {
  readonly code: 'password' | 'corrupt' | 'timeout' | 'limit' | 'unknown';
  constructor(
    message: string,
    code: 'password' | 'corrupt' | 'timeout' | 'limit' | 'unknown'
  ) {
    super(message);
    this.code = code;
  }
}

interface OpenPdfEntry {
  docId: string;
  loadingTask: PDFDocumentLoadingTask;
  doc: PDFDocumentProxy;
  activeRenders: number;
  pendingDestroy: boolean;
}

const openDocsLru = new Map<string, OpenPdfEntry>();
const pendingOpens = new Map<string, Promise<OpenPdfEntry>>();

async function destroyEntry(entry: OpenPdfEntry): Promise<void> {
  if (entry.activeRenders > 0) {
    entry.pendingDestroy = true;
    return;
  }
  try {
    await entry.doc.cleanup(false);
  } catch {
    // Ignore cleanup errors on closing doc
  }
  try {
    await entry.loadingTask.destroy();
  } catch {
    // Ignore destroy errors
  }
}

function evictLruIfNeeded(excludeDocId?: string): void {
  while (openDocsLru.size >= MAX_OPEN_PDF_DOCS) {
    let evictedKey: string | null = null;
    for (const [k, entry] of openDocsLru.entries()) {
      if (k !== excludeDocId && entry.activeRenders === 0) {
        evictedKey = k;
        break;
      }
    }
    if (!evictedKey) {
      // Fallback: pick oldest non-excluded entry and mark pendingDestroy
      for (const k of openDocsLru.keys()) {
        if (k !== excludeDocId) {
          evictedKey = k;
          break;
        }
      }
    }
    if (!evictedKey) break;
    const victim = openDocsLru.get(evictedKey);
    openDocsLru.delete(evictedKey);
    if (victim) {
      void destroyEntry(victim);
    }
  }
}

/**
 * Opens a fresh Uint8Array copy of `blob` in pdf.js using verified v6.5.438 options
 * (zero network/CDN access, XFA disabled, 30s timeout, encrypted PDF rejection).
 */
async function openPdfEntry(docId: string, blob: Blob): Promise<OpenPdfEntry> {
  const existing = openDocsLru.get(docId);
  if (existing && !existing.pendingDestroy) {
    // Refresh LRU order
    openDocsLru.delete(docId);
    openDocsLru.set(docId, existing);
    return existing;
  }

  const inflight = pendingOpens.get(docId);
  if (inflight) return inflight;

  const openPromise = (async (): Promise<OpenPdfEntry> => {
    ensurePdfWorkerConfigured();
    evictLruIfNeeded(docId);

    // Copy into an independent Uint8Array so pdf.js worker transfer cannot mutate saved Blob
    const freshBytes = new Uint8Array(await blob.arrayBuffer());
    const assetBase = getLocalPdfjsAssetBaseUrl();

    const loadingTask = getDocument({
      data: freshBytes,
      enableXfa: false,
      disableAutoFetch: true,
      disableStream: true,
      disableRange: true,
      disableWorkerRendering: true,
      maxImageSize: PDF_MAX_EMBEDDED_IMAGE_PIXELS,
      verbosity: VerbosityLevel.ERRORS,
      cMapUrl: `${assetBase}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${assetBase}standard_fonts/`,
      iccUrl: `${assetBase}iccs/`,
      wasmUrl: `${assetBase}wasm/`,
    });

    let timedOut = false;
    let isPasswordLocked = false;

    loadingTask.onPassword = () => {
      isPasswordLocked = true;
      void loadingTask.destroy().catch(() => {});
    };

    const timeoutId = globalThis.setTimeout(() => {
      timedOut = true;
      void loadingTask.destroy().catch(() => {});
    }, PDF_LOAD_TIMEOUT_MS);

    try {
      const doc = await loadingTask.promise;
      globalThis.clearTimeout(timeoutId);

      if (doc.numPages < 1 || doc.numPages > MAX_PDF_PAGES) {
        try {
          await doc.cleanup(false);
          await loadingTask.destroy();
        } catch {
          // ignore
        }
        throw new PdfLoadError(
          doc.numPages > MAX_PDF_PAGES
            ? `PDF exceeds the ${MAX_PDF_PAGES}-page limit (${doc.numPages} pages).`
            : 'PDF contains no pages.',
          'limit'
        );
      }

      const entry: OpenPdfEntry = {
        docId,
        loadingTask,
        doc,
        activeRenders: 0,
        pendingDestroy: false,
      };
      evictLruIfNeeded(docId);
      openDocsLru.set(docId, entry);
      return entry;
    } catch (err) {
      globalThis.clearTimeout(timeoutId);
      try {
        await loadingTask.destroy();
      } catch {
        // ignore
      }

      if (err instanceof PdfLoadError) {
        throw err;
      }
      if (isPasswordLocked || err instanceof PasswordException) {
        throw new PdfLoadError(
          'Password-protected PDFs are not supported yet',
          'password'
        );
      }
      if (timedOut) {
        throw new PdfLoadError('PDF loading timed out after 30 seconds.', 'timeout');
      }
      if (err instanceof InvalidPDFException) {
        throw new PdfLoadError('Could not open PDF: file appears corrupted.', 'corrupt');
      }
      throw new PdfLoadError('Could not open PDF file.', 'corrupt');
    } finally {
      pendingOpens.delete(docId);
    }
  })();

  pendingOpens.set(docId, openPromise);
  return openPromise;
}

export async function inspectPdfMetadata(
  docId: string,
  blob: Blob
): Promise<{ pageCount: number; firstPageAspectHW: number }> {
  const entry = await openPdfEntry(docId, blob);
  const pageCount = entry.doc.numPages;
  let page: PDFPageProxy | null = null;
  try {
    page = await entry.doc.getPage(1);
    const vp = page.getViewport({ scale: 1 });
    const rawHW = vp.height / Math.max(0.01, vp.width);
    return {
      pageCount,
      firstPageAspectHW: clampSheetRatioHW(rawHW),
    };
  } finally {
    try {
      page?.cleanup();
    } catch {
      // ignore
    }
  }
}

export async function getPdfPageAspectRatioHW(
  docId: string,
  blob: Blob,
  pageNumber: number
): Promise<number> {
  const entry = await openPdfEntry(docId, blob);
  let page: PDFPageProxy | null = null;
  try {
    page = await entry.doc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    return clampSheetRatioHW(vp.height / Math.max(0.01, vp.width));
  } finally {
    try {
      page?.cleanup();
    } catch {
      // ignore
    }
  }
}

export interface PdfPageDimensionsPt {
  ptWidth: number;
  ptHeight: number;
  aspectHW: number;
}

/**
 * Reads exact natural page size at PDF.js scale=1 (1 PDF point = 1 CSS px at 72 DPI).
 */
export async function inspectPdfPageDimensions(
  docId: string,
  blob: Blob,
  pageNumber: number
): Promise<PdfPageDimensionsPt> {
  const entry = await openPdfEntry(docId, blob);
  let page: PDFPageProxy | null = null;
  try {
    page = await entry.doc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    const ptWidth = Math.max(1, Number.isFinite(vp.width) ? vp.width : 612);
    const ptHeight = Math.max(1, Number.isFinite(vp.height) ? vp.height : 792);
    return {
      ptWidth,
      ptHeight,
      aspectHW: ptHeight / ptWidth,
    };
  } finally {
    try {
      page?.cleanup();
    } catch {
      // ignore
    }
  }
}

export function closePdfDocument(docId: string): void {
  const entry = openDocsLru.get(docId);
  if (!entry) return;
  openDocsLru.delete(docId);
  void destroyEntry(entry);
}

export function closeAllPdfDocuments(): void {
  for (const [, entry] of openDocsLru.entries()) {
    void destroyEntry(entry);
  }
  openDocsLru.clear();
}

export interface QueuedRenderRequest {
  docId: string;
  blob: Blob;
  pageNumber: number;
  targetLongSidePx: number;
  /** Optional canvas side cap (defaults to 2048 px for board textures) */
  maxCanvasSidePx?: number;
  /** Optional pixel area cap (defaults to 4.2M px for board textures) */
  maxCanvasAreaPx?: number;
  /** Optional target sheet ratio (H/W) to fit inside white margins without stretching */
  fitToSheetRatioHW?: number;
  priority: number; // Higher executes sooner
  signal?: AbortSignal;
}

interface InternalQueueJob {
  req: QueuedRenderRequest;
  seq: number;
  resolve: (canvas: HTMLCanvasElement) => void;
  reject: (err: unknown) => void;
  cancelled: boolean;
}

// Strict single-item serialized render queue with priority + live task cancellation
let activeJob: InternalQueueJob | null = null;
let activeRenderTask: { cancel: () => void } | null = null;
const renderQueue: InternalQueueJob[] = [];
let jobSeq = 0;

function removeFromQueue(job: InternalQueueJob): void {
  const idx = renderQueue.indexOf(job);
  if (idx !== -1) renderQueue.splice(idx, 1);
}

async function processRenderQueue(): Promise<void> {
  if (activeJob || renderQueue.length === 0) return;

  // Highest priority first, LIFO within equal priority for responsive scrolling/flipping
  renderQueue.sort((a, b) => {
    if (b.req.priority !== a.req.priority) return b.req.priority - a.req.priority;
    return b.seq - a.seq;
  });

  const job = renderQueue.shift()!;
  if (job.cancelled || job.req.signal?.aborted) {
    job.reject(new RenderingCancelledException('Render cancelled'));
    void processRenderQueue();
    return;
  }

  activeJob = job;
  let entry: OpenPdfEntry | null = null;
  let page: PDFPageProxy | null = null;

  try {
    entry = await openPdfEntry(job.req.docId, job.req.blob);
    if (job.cancelled || job.req.signal?.aborted) {
      throw new RenderingCancelledException('Render cancelled');
    }

    entry.activeRenders += 1;
    page = await entry.doc.getPage(job.req.pageNumber);
    if (job.cancelled || job.req.signal?.aborted) {
      throw new RenderingCancelledException('Render cancelled');
    }

    const baseVp = page.getViewport({ scale: 1 });
    const maxSideCap = job.req.maxCanvasSidePx ?? MAX_PDF_PAGE_CANVAS_SIDE_PX;
    const maxAreaCap = job.req.maxCanvasAreaPx ?? MAX_PDF_PAGE_AREA_PX;
    const targetRatio = job.req.fitToSheetRatioHW;

    const sheetPlan =
      targetRatio !== undefined && targetRatio > 0
        ? computeDirectSheetRenderPlan(
            baseVp.width,
            baseVp.height,
            job.req.targetLongSidePx,
            targetRatio,
            maxSideCap,
            maxAreaCap
          )
        : null;

    const renderCalc = sheetPlan
      ? {
          scale: sheetPlan.renderScale,
          width: sheetPlan.renderWidth,
          height: sheetPlan.renderHeight,
        }
      : computeSafePageRenderScale(
          baseVp.width,
          baseVp.height,
          job.req.targetLongSidePx,
          maxSideCap,
          maxAreaCap
        );

    const vp = page.getViewport({ scale: renderCalc.scale });

    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = renderCalc.width;
    pageCanvas.height = renderCalc.height;
    const pCtx = pageCanvas.getContext('2d');
    if (pCtx) {
      pCtx.fillStyle = '#FFFFFF';
      pCtx.fillRect(0, 0, renderCalc.width, renderCalc.height);
    }

    const task = page.render({
      canvas: pageCanvas,
      viewport: vp,
      background: 'rgb(255, 255, 255)',
      annotationMode: AnnotationMode.ENABLE,
    });
    activeRenderTask = task;

    await task.promise;
    activeRenderTask = null;

    if (job.cancelled || job.req.signal?.aborted) {
      pageCanvas.width = 0;
      pageCanvas.height = 0;
      throw new RenderingCancelledException('Render cancelled');
    }

    // Matching-aspect or general PDFs resolve directly with zero intermediate scaling blur.
    // Mixed-aspect sheets blit integer 1:1 pixels onto a white paper sheet.
    if (sheetPlan && !sheetPlan.directSingleCanvas) {
      const outCanvas = document.createElement('canvas');
      outCanvas.width = sheetPlan.sheetWidth;
      outCanvas.height = sheetPlan.sheetHeight;
      const oCtx = outCanvas.getContext('2d');
      if (oCtx) {
        oCtx.fillStyle = '#FFFFFF';
        oCtx.fillRect(0, 0, sheetPlan.sheetWidth, sheetPlan.sheetHeight);
        oCtx.drawImage(pageCanvas, sheetPlan.offsetX, sheetPlan.offsetY);
        pageCanvas.width = 0;
        pageCanvas.height = 0;
        job.resolve(outCanvas);
      } else {
        job.resolve(pageCanvas);
      }
    } else {
      job.resolve(pageCanvas);
    }
  } catch (err) {
    job.reject(err);
  } finally {
    activeRenderTask = null;
    try {
      page?.cleanup();
    } catch {
      // ignore
    }
    if (entry) {
      entry.activeRenders = Math.max(0, entry.activeRenders - 1);
      if (entry.pendingDestroy && entry.activeRenders === 0) {
        void destroyEntry(entry);
      }
    }
    activeJob = null;
    if (renderQueue.length > 0) {
      void processRenderQueue();
    }
  }
}

export function enqueuePdfPageRender(req: QueuedRenderRequest): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    if (req.signal?.aborted) {
      reject(new RenderingCancelledException('Render cancelled'));
      return;
    }

    const job: InternalQueueJob = {
      req,
      seq: ++jobSeq,
      resolve,
      reject,
      cancelled: false,
    };

    const onAbort = () => {
      job.cancelled = true;
      if (activeJob === job && activeRenderTask) {
        try {
          activeRenderTask.cancel();
        } catch {
          // ignore
        }
      } else {
        removeFromQueue(job);
        reject(new RenderingCancelledException('Render cancelled'));
      }
    };

    req.signal?.addEventListener('abort', onAbort, { once: true });
    renderQueue.push(job);
    void processRenderQueue();
  });
}

export function cancelQueuedRendersForDoc(docId: string): void {
  for (let i = renderQueue.length - 1; i >= 0; i--) {
    if (renderQueue[i].req.docId === docId) {
      const [removed] = renderQueue.splice(i, 1);
      removed.cancelled = true;
      removed.reject(new RenderingCancelledException('Render cancelled'));
    }
  }
  if (activeJob && activeJob.req.docId === docId) {
    activeJob.cancelled = true;
    try {
      activeRenderTask?.cancel();
    } catch {
      // ignore
    }
  }
}

export function isRenderCancelledError(err: unknown): boolean {
  return (
    err instanceof RenderingCancelledException ||
    (err instanceof Error && err.name === 'RenderingCancelledException')
  );
}

export async function renderFirstPageThumbBlob(
  docId: string,
  blob: Blob
): Promise<Blob | null> {
  try {
    const canvas = await enqueuePdfPageRender({
      docId,
      blob,
      pageNumber: 1,
      targetLongSidePx: 220,
      priority: 40,
    });
    const thumbBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.82);
    });
    canvas.width = 0;
    canvas.height = 0;
    if (thumbBlob) return thumbBlob;
    return null;
  } catch {
    return null;
  }
}

export function createDocumentUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface PreparedPdfImport {
  documentId: string;
  file: Blob;
  title: string;
  pageCount: number;
  firstPageAspectHW: number;
  thumbBlob: Blob | null;
}

export async function preparePdfImport(file: File | Blob, filename = 'document.pdf'): Promise<PreparedPdfImport> {
  const check = await validatePdfFile(file);
  if (!check.valid) {
    throw new Error(check.reason ?? 'Invalid PDF file.');
  }

  const documentId = createDocumentUid();
  const meta = await inspectPdfMetadata(documentId, file);
  const thumbBlob = await renderFirstPageThumbBlob(documentId, file);
  const rawName = file instanceof File ? file.name : filename;
  const cleanTitle = rawName.replace(/\.pdf$/i, '').replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || 'Untitled PDF';

  return {
    documentId,
    file,
    title: cleanTitle,
    pageCount: meta.pageCount,
    firstPageAspectHW: meta.firstPageAspectHW,
    thumbBlob,
  };
}
