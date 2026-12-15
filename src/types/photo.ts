export const PHOTOS_STORAGE_KEY = 'beboard.photos.v1';
export const MAX_PHOTOS = 60;
export const MAX_UPLOAD_FILES = 5;
export const MAX_PHOTO_CAPTION_CHARS = 80;
export const MAX_IMAGE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
export const MAX_IMAGE_PIXELS = 16_000_000;
export const PHOTO_MAX_LONG_SIDE_PX = 1600;
export const PHOTO_ENCODE_QUALITY = 0.85;

export const PHOTO_MIN_WIDTH = 1.6;
export const PHOTO_MAX_WIDTH = 8.0;
export const PHOTO_DEFAULT_WIDTH = 3.2;
export const PHOTO_DEFAULT_MAX_HEIGHT = 4.4;
export const PHOTO_BOARD_MARGIN = 0.22;

export interface PinnedPhoto {
  id: string;
  imageId: string;
  caption: string;
  /** Fixed world X coordinate on the board */
  x: number;
  /** Fixed world Y coordinate on the board */
  y: number;
  /** Total polaroid width in world units (1.6 .. 8.0) */
  width: number;
  /** Stored image width / height ratio (used to derive height proportionally) */
  aspect: number;
  /** Random tilt in radians (-3deg .. +3deg) */
  rotation: number;
  zIndex: number;
  createdAt: number;
}

export type PhotoUpdatePatch = Partial<Pick<PinnedPhoto, 'caption' | 'width' | 'x' | 'y'>>;

export interface PolaroidDimensions {
  width: number;
  height: number;
  sideBorder: number;
  topBorder: number;
  bottomBorder: number;
  imgWidth: number;
  imgHeight: number;
}

/**
 * Computes polaroid frame and photo-area dimensions in world units from `width` and `aspect`.
 */
export function getPhotoDimensions(width: number, aspect: number): PolaroidDimensions {
  const safeW = Number.isFinite(width) && width > 0 ? width : PHOTO_DEFAULT_WIDTH;
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 && aspect < 10 ? aspect : 1;

  const sideBorder = safeW * 0.065;
  const topBorder = safeW * 0.065;
  const bottomBorder = safeW * 0.21;
  const imgWidth = safeW - sideBorder * 2;
  const imgHeight = imgWidth / safeAspect;
  const height = topBorder + imgHeight + bottomBorder;

  return {
    width: safeW,
    height,
    sideBorder,
    topBorder,
    bottomBorder,
    imgWidth,
    imgHeight,
  };
}

/**
 * Picks default spawn width (3.2u unless tall portrait exceeds max height 4.4u).
 */
export function getDefaultPhotoWidthForAspect(aspect: number): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0.1 && aspect < 10 ? aspect : 1;
  const heightFactor = 0.065 + 0.21 + 0.87 / safeAspect;
  const atDefault = PHOTO_DEFAULT_WIDTH * heightFactor;
  if (atDefault <= PHOTO_DEFAULT_MAX_HEIGHT) {
    return PHOTO_DEFAULT_WIDTH;
  }
  return Math.max(
    PHOTO_MIN_WIDTH,
    Math.min(PHOTO_DEFAULT_WIDTH, PHOTO_DEFAULT_MAX_HEIGHT / heightFactor)
  );
}
