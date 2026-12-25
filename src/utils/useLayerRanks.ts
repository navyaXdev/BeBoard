import { useMemo } from 'react';
import { useArrowsStore } from '../store/useArrowsStore';
import { useDocumentsStore } from '../store/useDocumentsStore';
import { useDrawingsStore } from '../store/useDrawingsStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { computeLayerRankState, type LayerItemEntry } from './layerOrder';

function parseRankSignature(sig: string): Array<{ id: string; zIndex: number; createdAt: number }> {
  if (!sig) return [];
  const entries = sig.split('|');
  const out: Array<{ id: string; zIndex: number; createdAt: number }> = [];
  for (let i = 0; i < entries.length; i++) {
    const [id, zStr, cStr] = entries[i].split(':');
    out.push({
      id,
      zIndex: Number(zStr),
      createdAt: Number(cStr),
    });
  }
  return out;
}

/**
 * Memoized cross-store layer rank map subscribing ONLY to `(id, zIndex, createdAt)` signatures,
 * so dragging, resizing, typing, or page flipping never triggers re-renders in sibling layers.
 */
export function useBoardLayerRanks(): {
  ordered: LayerItemEntry[];
  ranksById: Map<string, number>;
  ranksByKey: Map<string, number>;
  totalCount: number;
} {
  const notesSig = useNotesStore((s) =>
    s.notes.map((n) => `${n.id}:${n.zIndex}:${n.createdAt}`).join('|')
  );
  const photosSig = usePhotosStore((s) =>
    s.photos.map((p) => `${p.id}:${p.zIndex}:${p.createdAt}`).join('|')
  );
  const docsSig = useDocumentsStore((s) =>
    s.pinnedDocs.map((d) => `${d.id}:${d.zIndex}:${d.createdAt}`).join('|')
  );
  const textBoxesSig = useTextBoxesStore((s) =>
    s.textBoxes.map((b) => `${b.id}:${b.zIndex}:${b.createdAt}`).join('|')
  );
  const shapesSig = useShapesStore((s) =>
    s.shapes.map((sh) => `${sh.id}:${sh.zIndex}:${sh.createdAt}`).join('|')
  );
  const arrowsSig = useArrowsStore((s) =>
    s.arrows.map((ar) => `${ar.id}:${ar.zIndex}:${ar.createdAt}`).join('|')
  );
  const annotationsSig = useDrawingsStore((s) =>
    s.strokes.map((st) => `${st.id}:${st.zIndex}:${st.createdAt}`).join('|')
  );

  return useMemo(
    () =>
      computeLayerRankState({
        notes: parseRankSignature(notesSig),
        photos: parseRankSignature(photosSig),
        docs: parseRankSignature(docsSig),
        textBoxes: parseRankSignature(textBoxesSig),
        shapes: parseRankSignature(shapesSig),
        arrows: parseRankSignature(arrowsSig),
        annotations: parseRankSignature(annotationsSig),
      }),
    [notesSig, photosSig, docsSig, textBoxesSig, shapesSig, arrowsSig, annotationsSig]
  );
}
