export const DOCUMENTS_STORAGE_KEY = 'beboard.documents.v1';
export const PINNED_DOCS_STORAGE_KEY = 'beboard.pinneddocs.v1';
export const DOCUMENTS_DB_NAME = 'beboard-documents';
export const DOCUMENTS_DB_VERSION = 1;
export const DOCUMENTS_PDF_STORE = 'pdfs';
export const DOCUMENTS_THUMB_STORE = 'thumbs';

export const MAX_PDF_FILE_BYTES = 40 * 1024 * 1024; // 40 MB
export const MAX_PDF_PAGES = 300;
export const MAX_DOCUMENT_FILES = 20;
export const MAX_PINNED_DOCUMENT_STACKS = 30;
export const MAX_STACK_PAGES = 20;
export const MAX_DOCUMENT_TITLE_CHARS = 60;

export const DOC_DEFAULT_WIDTH = 3.4;
export const DOC_MIN_WIDTH = 2.0;
export const DOC_MAX_WIDTH = 8.0;
export const DOC_MIN_ASPECT_HW = 0.4;
export const DOC_MAX_ASPECT_HW = 2.5;
export const DOC_TAB_HEIGHT = 0.24;
export const DOC_BOARD_MARGIN = 0.22;
export const DOC_DEFAULT_ASPECT_HW = 1.414; // Standard A4 portrait default fallback

export interface DocumentFile {
  id: string;
  title: string; // max 60 chars, plain text, no .pdf
  pageCount: number; // 1 .. 300
  byteSize: number; // 1 .. 40 MB
  createdAt: number;
}

export interface PinnedDocument {
  id: string;
  documentId: string;
  /** 1-based page numbers in user-chosen order (1..20 unique pages) */
  pages: number[];
  /** Sheet height / width ratio clamped strictly within [0.4, 2.5], derived from pages[0] */
  firstPageAspect: number;
  /** Fixed world X coordinate on the board */
  x: number;
  /** Fixed world Y coordinate on the board */
  y: number;
  /** Physical width in world units (2.0..8.0, or narrower if board height forces fit) */
  width: number;
  /** Random tilt in radians (-2deg .. +2deg) */
  rotation: number;
  zIndex: number;
  createdAt: number;
}
