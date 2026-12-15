import { useBoardStore } from '../store/useBoardStore';
import { useCameraStore } from '../store/useCameraStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { MAX_PHOTOS, MAX_UPLOAD_FILES } from '../types/photo';
import { processImageFile } from './imageProcessor';

/**
 * Validates, processes (<= 1600px WebP/JPEG, strips EXIF/GPS), and adds up to 5 photos
 * at a time up to the 60-photo board cap.
 */
export async function handlePhotoFileBatch(
  rawFiles: ReadonlyArray<File>
): Promise<void> {
  if (rawFiles.length === 0) return;

  const photosState = usePhotosStore.getState();
  if (photosState.photos.length >= MAX_PHOTOS) {
    photosState.setStatusMessage(
      `Board limit reached (${MAX_PHOTOS} photos maximum).`
    );
    return;
  }

  let files = Array.from(rawFiles);
  let trimmedWarning: string | null = null;
  if (files.length > MAX_UPLOAD_FILES) {
    files = files.slice(0, MAX_UPLOAD_FILES);
    trimmedWarning = `Added first ${MAX_UPLOAD_FILES} files (maximum ${MAX_UPLOAD_FILES} per upload).`;
  }

  const remainingCapacity = MAX_PHOTOS - photosState.photos.length;
  if (files.length > remainingCapacity) {
    files = files.slice(0, remainingCapacity);
    trimmedWarning = `Board limit reached (${MAX_PHOTOS} photos maximum).`;
  }

  photosState.setUploading(true, `0/${files.length}`);

  const errors: string[] = [];
  let addedCount = 0;

  try {
    for (let i = 0; i < files.length; i++) {
      photosState.setUploading(true, `${i + 1}/${files.length}`);
      const file = files[i];
      try {
        const processed = await processImageFile(file);
        const getCenter = useCameraStore.getState().getBoardCenterPoint;
        const center = getCenter ? getCenter() : { x: 0, y: 0 };
        const currentBounds = useBoardStore.getState().bounds;
        const noteOccupied = useNotesStore
          .getState()
          .notes.map((n) => ({ x: n.x, y: n.y }));

        const createdId = await usePhotosStore
          .getState()
          .addProcessedPhoto(
            { blob: processed.blob, aspect: processed.aspect },
            (center?.x ?? 0) + i * 0.45,
            (center?.y ?? 0) - i * 0.45,
            currentBounds,
            noteOccupied
          );
        if (createdId) {
          addedCount += 1;
        }
      } catch (err) {
        errors.push(
          err instanceof Error ? err.message : 'Could not process image file.'
        );
      }
    }
  } finally {
    usePhotosStore.getState().setUploading(false, null);
  }

  if (errors.length > 0) {
    usePhotosStore.getState().setStatusMessage(errors[0]);
  } else if (trimmedWarning) {
    usePhotosStore.getState().setStatusMessage(trimmedWarning);
  } else if (addedCount > 0 && usePhotosStore.getState().indexedDbUnavailable) {
    usePhotosStore
      .getState()
      .setStatusMessage('Could not save the photo (IndexedDB unavailable).');
  }
}
