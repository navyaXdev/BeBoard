import { useDocumentsStore } from '../store/useDocumentsStore';
import { useNotesStore } from '../store/useNotesStore';
import { usePhotosStore } from '../store/usePhotosStore';
import { useShapesStore } from '../store/useShapesStore';
import { useTextBoxesStore } from '../store/useTextBoxesStore';
import { getNoteDimensions } from '../types/note';
import { getPhotoDimensions } from '../types/photo';
import { getShapeDefinition, type BoardShape, type CustomShapeAsset } from '../types/shape';
import type { ConnectorBoundarySpec, ConnectorTargetBounds } from '../types/connector';
import { registerConnectorObjectAdapter } from './connectorAnchors';
import { getDocumentStackDimensions } from './documentBounds';

function buildShapeBoundarySpec(
  sh: BoardShape,
  customAsset?: CustomShapeAsset
): ConnectorBoundarySpec {
  if (sh.shapeType === 'custom' && customAsset) {
    return {
      kind: 'custom-svg',
      cacheKey: `${customAsset.id}:${customAsset.svgMarkup.length}`,
      svgMarkup: customAsset.svgMarkup,
      viewBoxMinX: customAsset.viewBoxMinX,
      viewBoxMinY: customAsset.viewBoxMinY,
      viewBoxWidth: customAsset.viewBoxWidth,
      viewBoxHeight: customAsset.viewBoxHeight,
    };
  }

  const kind = sh.builtInKind ?? 'rectangle';
  if (kind === 'rectangle') return { kind: 'rect' };
  if (kind === 'rounded-rectangle') {
    return { kind: 'rounded-rect', cornerRadiusRatio: sh.cornerRadiusRatio };
  }
  if (kind === 'circle') return { kind: 'circle' };
  if (kind === 'ellipse') return { kind: 'ellipse' };
  if (kind === 'pill') return { kind: 'pill' };
  return { kind: 'builtin', shapeKind: kind, cornerRadiusRatio: sh.cornerRadiusRatio };
}

let registered = false;

export function resetConnectorAdaptersRegistrationForTests(): void {
  registered = false;
}

/**
 * Registers canonical object-anchor adapters for Sticky Notes, Pinned Photos,
 * Pinned Documents, Board TextBoxes, Built-in Shapes, and Custom SVG Shapes.
 */
export function ensureDefaultConnectorAdaptersRegistered(): void {
  if (registered) return;
  registered = true;

  registerConnectorObjectAdapter({
    kind: 'note',
    listTargets: (): ConnectorTargetBounds[] =>
      useNotesStore.getState().notes.map((n) => {
        const dims = getNoteDimensions(n.noteSize);
        return {
          id: n.id,
          kind: 'note',
          label: n.text.trim().slice(0, 26) || 'Sticky note',
          x: n.x,
          y: n.y,
          width: dims.width,
          height: dims.height,
          rotation: n.rotation,
          zIndex: n.zIndex,
        };
      }),
    getTarget: (id) => {
      const n = useNotesStore.getState().notes.find((item) => item.id === id);
      if (!n) return null;
      const dims = getNoteDimensions(n.noteSize);
      return {
        id: n.id,
        kind: 'note',
        label: n.text.trim().slice(0, 26) || 'Sticky note',
        x: n.x,
        y: n.y,
        width: dims.width,
        height: dims.height,
        rotation: n.rotation,
        zIndex: n.zIndex,
      };
    },
  });

  registerConnectorObjectAdapter({
    kind: 'photo',
    listTargets: (): ConnectorTargetBounds[] =>
      usePhotosStore.getState().photos.map((p) => {
        const dims = getPhotoDimensions(p.width, p.aspect);
        return {
          id: p.id,
          kind: 'photo',
          label: p.caption.trim().slice(0, 26) || 'Pinned photo',
          x: p.x,
          y: p.y,
          width: dims.width,
          height: dims.height,
          rotation: p.rotation,
          zIndex: p.zIndex,
        };
      }),
    getTarget: (id) => {
      const p = usePhotosStore.getState().photos.find((item) => item.id === id);
      if (!p) return null;
      const dims = getPhotoDimensions(p.width, p.aspect);
      return {
        id: p.id,
        kind: 'photo',
        label: p.caption.trim().slice(0, 26) || 'Pinned photo',
        x: p.x,
        y: p.y,
        width: dims.width,
        height: dims.height,
        rotation: p.rotation,
        zIndex: p.zIndex,
      };
    },
  });

  registerConnectorObjectAdapter({
    kind: 'document',
    listTargets: (): ConnectorTargetBounds[] => {
      const state = useDocumentsStore.getState();
      const titleByFile = new Map(state.files.map((f) => [f.id, f.title]));
      return state.pinnedDocs.map((d) => {
        const dims = getDocumentStackDimensions(d.width, d.firstPageAspect);
        return {
          id: d.id,
          kind: 'document',
          label: (titleByFile.get(d.documentId) ?? 'PDF Document').slice(0, 26),
          x: d.x,
          y: d.y,
          width: dims.width,
          height: dims.height,
          rotation: d.rotation,
          zIndex: d.zIndex,
        };
      });
    },
    getTarget: (id) => {
      const state = useDocumentsStore.getState();
      const d = state.pinnedDocs.find((item) => item.id === id);
      if (!d) return null;
      const dims = getDocumentStackDimensions(d.width, d.firstPageAspect);
      const file = state.files.find((f) => f.id === d.documentId);
      return {
        id: d.id,
        kind: 'document',
        label: (file?.title ?? 'PDF Document').slice(0, 26),
        x: d.x,
        y: d.y,
        width: dims.width,
        height: dims.height,
        rotation: d.rotation,
        zIndex: d.zIndex,
      };
    },
  });

  registerConnectorObjectAdapter({
    kind: 'textbox',
    listTargets: (): ConnectorTargetBounds[] =>
      useTextBoxesStore.getState().textBoxes.map((b) => ({
        id: b.id,
        kind: 'textbox',
        label: b.text.trim().slice(0, 26) || 'Text box',
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        rotation: 0,
        zIndex: b.zIndex,
      })),
    getTarget: (id) => {
      const b = useTextBoxesStore.getState().textBoxes.find((item) => item.id === id);
      if (!b) return null;
      return {
        id: b.id,
        kind: 'textbox',
        label: b.text.trim().slice(0, 26) || 'Text box',
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        rotation: 0,
        zIndex: b.zIndex,
      };
    },
  });

  registerConnectorObjectAdapter({
    kind: 'shape',
    listTargets: (): ConnectorTargetBounds[] => {
      const state = useShapesStore.getState();
      const customById = new Map(state.customShapes.map((c) => [c.id, c]));
      return state.shapes.map((sh) => {
        const customAsset =
          sh.shapeType === 'custom' && sh.customShapeId
            ? customById.get(sh.customShapeId)
            : undefined;
        const label =
          sh.label?.trim() ||
          customAsset?.name ||
          getShapeDefinition(sh.builtInKind).label;
        return {
          id: sh.id,
          kind: 'shape',
          label: label.slice(0, 26),
          x: sh.x,
          y: sh.y,
          width: sh.width,
          height: sh.height,
          rotation: sh.rotation,
          zIndex: sh.zIndex,
          boundary: buildShapeBoundarySpec(sh, customAsset),
        };
      });
    },
    getTarget: (id) => {
      const state = useShapesStore.getState();
      const sh = state.shapes.find((item) => item.id === id);
      if (!sh) return null;
      const customAsset =
        sh.shapeType === 'custom' && sh.customShapeId
          ? state.customShapes.find((c) => c.id === sh.customShapeId)
          : undefined;
      const label =
        sh.label?.trim() ||
        customAsset?.name ||
        getShapeDefinition(sh.builtInKind).label;
      return {
        id: sh.id,
        kind: 'shape',
        label: label.slice(0, 26),
        x: sh.x,
        y: sh.y,
        width: sh.width,
        height: sh.height,
        rotation: sh.rotation,
        zIndex: sh.zIndex,
        boundary: buildShapeBoundarySpec(sh, customAsset),
      };
    },
  });
}
