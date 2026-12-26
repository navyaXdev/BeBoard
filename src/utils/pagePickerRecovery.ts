export type PdfBlobStatus = 'loading' | 'ready' | 'missing' | 'error';

export type PickerSessionMode = 'import' | 'library-pin' | 'edit-pages';

export interface LoadPickerPdfBlobResult {
  status: PdfBlobStatus;
  blob: Blob | null;
  error: string | null;
}

/**
 * Loads the PDF Blob for a PagePickerDialog session, cleanly distinguishing
 * missing IndexedDB records (`null`) from storage/read exceptions.
 */
export async function loadPickerPdfBlob(params: {
  mode: PickerSessionMode;
  documentId: string;
  inlineFile?: Blob | null;
  loadFromStorage: (docId: string) => Promise<Blob | null>;
}): Promise<LoadPickerPdfBlobResult> {
  if (params.mode === 'import') {
    if (params.inlineFile) {
      return { status: 'ready', blob: params.inlineFile, error: null };
    }
    return {
      status: 'missing',
      blob: null,
      error: 'The uploaded PDF file is no longer available. Please select the file again.',
    };
  }

  try {
    const loaded = await params.loadFromStorage(params.documentId);
    if (!loaded) {
      return {
        status: 'missing',
        blob: null,
        error:
          'This PDF file is unavailable in local device storage. Remove it or re-upload the PDF to continue.',
      };
    }
    return { status: 'ready', blob: loaded, error: null };
  } catch {
    return {
      status: 'error',
      blob: null,
      error:
        'Could not read this PDF from local device storage. Please close and try again.',
    };
  }
}

/**
 * Resolves the first pinned page's H/W aspect ratio.
 *
 * In `edit-pages` mode, returns `undefined` whenever the blob is missing or
 * inspection fails so `updateStackPages` preserves the stack's stored aspect ratio
 * instead of overwriting landscape/custom stacks with hardcoded `1.414`.
 */
export async function resolvePickerFirstPageAspect(params: {
  mode: PickerSessionMode;
  sessionAspectHW?: number;
  documentId: string;
  blob: Blob | null;
  selectedFirstPage?: number;
  inspectPageAspect: (
    docId: string,
    blob: Blob,
    pageNum: number
  ) => Promise<number>;
}): Promise<number | undefined> {
  if (
    params.blob &&
    params.selectedFirstPage !== undefined &&
    Number.isInteger(params.selectedFirstPage) &&
    params.selectedFirstPage >= 1
  ) {
    try {
      const inspected = await params.inspectPageAspect(
        params.documentId,
        params.blob,
        params.selectedFirstPage
      );
      if (Number.isFinite(inspected) && inspected > 0) {
        return inspected;
      }
    } catch {
      // Fall through to mode-specific safe fallback below
    }
  }

  if (params.mode === 'edit-pages') {
    return undefined;
  }

  return params.sessionAspectHW !== undefined &&
    Number.isFinite(params.sessionAspectHW) &&
    params.sessionAspectHW > 0
    ? params.sessionAspectHW
    : undefined;
}

export type LibraryPinOpenResult =
  | { ok: true; firstPageAspectHW: number }
  | { ok: false; error: string };

/**
 * Validates that a library PDF exists in IndexedDB and its metadata can be read
 * before opening PagePickerDialog in `library-pin` mode.
 */
export async function executeLibraryPinOpen(params: {
  docId: string;
  loadBlob: (docId: string) => Promise<Blob | null>;
  inspectMeta: (
    docId: string,
    blob: Blob
  ) => Promise<{ firstPageAspectHW: number }>;
}): Promise<LibraryPinOpenResult> {
  let blob: Blob | null;
  try {
    blob = await params.loadBlob(params.docId);
  } catch {
    return {
      ok: false,
      error: 'Could not access local PDF storage. Please try again.',
    };
  }

  if (!blob) {
    return {
      ok: false,
      error:
        'PDF file is unavailable in local device storage. Please re-upload it to pin pages.',
    };
  }

  try {
    const meta = await params.inspectMeta(params.docId, blob);
    if (!Number.isFinite(meta.firstPageAspectHW) || meta.firstPageAspectHW <= 0) {
      return {
        ok: false,
        error: 'Could not read PDF page dimensions. The file may be unreadable.',
      };
    }
    return { ok: true, firstPageAspectHW: meta.firstPageAspectHW };
  } catch {
    return {
      ok: false,
      error: 'Could not read PDF metadata. The file may be corrupted or unreadable.',
    };
  }
}
