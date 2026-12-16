import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBoardStore } from '../../store/useBoardStore';
import {
  selectPrimaryAnnotationId,
  useDrawingsStore,
} from '../../store/useDrawingsStore';
import { useHudAnchors } from '../../store/useHudAnchors';
import {
  ARROW_STYLE_PRESETS,
  type ArrowEndpointCap,
  type ArrowLineStyle,
  type ArrowRouteStyle,
  BOARD_SURFACE_HEX,
  DRAWING_COLORS,
  DRAWING_THICKNESS_PRESETS,
  ERASER_SIZE_PRESETS,
  type FreehandTool,
  TEXTBOX_FONT_OPTIONS,
  TEXTBOX_SIZE_WORLD_HEIGHT,
  type TextBoxAlign,
  type TextBoxBgStyle,
  type TextBoxFontFamily,
  type TextBoxSizePreset,
  resolveArrowCaps,
  shapeSupportsFill,
} from '../../types/drawing';
import {
  MIN_BOARD_CONTRAST_AA,
  MIN_VISIBLE_CONTRAST,
  TEXTBOX_DARK_INK_HEX,
  TEXTBOX_SWATCH_COLORS,
  getDrawBoardContrast,
  getEffectiveTextBoxBackdropHex,
  getReadableTextInkForBackdrop,
  getTextContrastAssessment,
  isDrawPaletteColor,
  isTextBoxPaletteColor,
} from '../../utils/drawColors';
import {
  type PanelToolDefaults,
  buildPropertiesPanelSnapshot,
} from '../../utils/drawPanelModel';
import { getDockToolHint } from '../../utils/drawToolState';
import { computeHudLayout } from '../../utils/hudLayout';
import { normalizeHexColor } from '../../utils/noteColors';
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  ChalkIcon,
  CheckMarkIcon,
  CloseIcon,
  CopyStyleIcon,
  DuplicateIcon,
  LayerBottomIcon,
  LayerDownIcon,
  LayerTopIcon,
  LayerUpIcon,
  NoFillIcon,
  PaletteIcon,
  PenIcon,
  PencilIcon,
  TrashIcon,
  UnlinkIcon,
} from './DrawIcons';

const OPACITY_STEPS: ReadonlyArray<{ label: string; value: number }> = [
  { label: '25%', value: 0.25 },
  { label: '50%', value: 0.5 },
  { label: '75%', value: 0.75 },
  { label: '100%', value: 1 },
];

const BRUSH_LIST: ReadonlyArray<{ id: FreehandTool; label: string }> = [
  { id: 'pen', label: 'Pen' },
  { id: 'pencil', label: 'Pencil' },
  { id: 'chalk', label: 'Chalk' },
];

function MixedBadge() {
  return (
    <span className="rounded-[2px] border border-[var(--hud-ink)]/40 bg-[#EADBB8] px-1.5 py-0.5 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
      Mixed
    </span>
  );
}

/**
 * Contextual Left Properties Panel (desktop) / Closable Bottom Sheet (mobile < 768px).
 * Exposes ONLY properties that truly exist in `src/types/drawing.ts`.
 */
export function DrawPropertiesPanel() {
  const isDockOpen = useDrawingsStore((s) => s.isDockOpen);
  const panelOpen = useDrawingsStore((s) => s.panelOpen);
  const mobileSheetOpen = useDrawingsStore((s) => s.mobileSheetOpen);
  const annotations = useDrawingsStore((s) => s.annotations);
  const activeTool = useDrawingsStore((s) => s.activeTool);
  const selectedIds = useDrawingsStore((s) => s.selectedAnnotationIds);
  const editingTextBoxId = useDrawingsStore((s) => s.editingTextBoxId);
  const spacePanActive = useDrawingsStore((s) => s.spacePanActive);
  const recentDrawColors = useDrawingsStore((s) => s.recentDrawColors);
  const copiedStyle = useDrawingsStore((s) => s.copiedStyle);

  const activeBrush = useDrawingsStore((s) => s.activeBrush);
  const activeColor = useDrawingsStore((s) => s.activeColor);
  const activeFillColor = useDrawingsStore((s) => s.activeFillColor);
  const activeSize = useDrawingsStore((s) => s.activeSize);
  const activeOpacity = useDrawingsStore((s) => s.activeOpacity);
  const eraserSizePreset = useDrawingsStore((s) => s.eraserSizePreset);
  const arrowStartHead = useDrawingsStore((s) => s.arrowStartHead);
  const arrowEndHead = useDrawingsStore((s) => s.arrowEndHead);
  const arrowRouteStyle = useDrawingsStore((s) => s.arrowRouteStyle);
  const arrowLineStyle = useDrawingsStore((s) => s.arrowLineStyle);
  const textFontFamily = useDrawingsStore((s) => s.textFontFamily);
  const textSizePreset = useDrawingsStore((s) => s.textSizePreset);
  const textBold = useDrawingsStore((s) => s.textBold);
  const textItalic = useDrawingsStore((s) => s.textItalic);
  const textAlign = useDrawingsStore((s) => s.textAlign);
  const textBgStyle = useDrawingsStore((s) => s.textBgStyle);
  const gridSnapEnabled = useDrawingsStore((s) => s.gridSnapEnabled);

  const setPanelOpen = useDrawingsStore((s) => s.setPanelOpen);
  const setMobileSheetOpen = useDrawingsStore((s) => s.setMobileSheetOpen);
  const setActiveBrush = useDrawingsStore((s) => s.setActiveBrush);
  const setActiveColor = useDrawingsStore((s) => s.setActiveColor);
  const setActiveFillColor = useDrawingsStore((s) => s.setActiveFillColor);
  const setActiveSize = useDrawingsStore((s) => s.setActiveSize);
  const setActiveOpacity = useDrawingsStore((s) => s.setActiveOpacity);
  const setEraserSizePreset = useDrawingsStore((s) => s.setEraserSizePreset);
  const setArrowStyleConfig = useDrawingsStore((s) => s.setArrowStyleConfig);
  const setTextFontFamily = useDrawingsStore((s) => s.setTextFontFamily);
  const setTextSizePreset = useDrawingsStore((s) => s.setTextSizePreset);
  const setTextBold = useDrawingsStore((s) => s.setTextBold);
  const setTextItalic = useDrawingsStore((s) => s.setTextItalic);
  const setTextAlign = useDrawingsStore((s) => s.setTextAlign);
  const setTextBgStyle = useDrawingsStore((s) => s.setTextBgStyle);
  const updateSelectedTextBgStyle = useDrawingsStore(
    (s) => s.updateSelectedTextBgStyle
  );
  const setGridSnapEnabled = useDrawingsStore((s) => s.setGridSnapEnabled);
  const updateSelectedAnnotations = useDrawingsStore(
    (s) => s.updateSelectedAnnotations
  );
  const duplicateSelectedAnnotations = useDrawingsStore(
    (s) => s.duplicateSelectedAnnotations
  );
  const deleteSelectedAnnotations = useDrawingsStore(
    (s) => s.deleteSelectedAnnotations
  );
  const reorderSelectedAnnotations = useDrawingsStore(
    (s) => s.reorderSelectedAnnotations
  );
  const copySelectedStyle = useDrawingsStore((s) => s.copySelectedStyle);
  const pasteStyleToSelected = useDrawingsStore((s) => s.pasteStyleToSelected);
  const recordDrawCustomColor = useDrawingsStore((s) => s.recordDrawCustomColor);
  const { anchors, viewport } = useHudAnchors();

  const [customTarget, setCustomTarget] = useState<'stroke' | 'fill' | 'text' | null>(null);
  const [customDraft, setCustomDraft] = useState('#F2F0E6');
  const [customHexInput, setCustomHexInput] = useState('#F2F0E6');
  const [hexError, setHexError] = useState<string | null>(null);
  const [contrastAnnouncement, setContrastAnnouncement] = useState('');
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const selectedItems = useMemo(() => {
    if (selectedIds.length === 0) return [];
    const set = new Set(selectedIds);
    return annotations.filter((a) => set.has(a.id));
  }, [annotations, selectedIds]);

  const defaults: PanelToolDefaults = useMemo(
    () => ({
      activeColor,
      activeFillColor,
      activeSize,
      activeOpacity,
      arrowRouteStyle,
      arrowLineStyle,
      arrowStartHead,
      arrowEndHead,
      textFontFamily,
      textSizePreset,
      textBold,
      textItalic,
      textAlign,
      textBgStyle,
      activeBrush,
    }),
    [
      activeColor,
      activeFillColor,
      activeSize,
      activeOpacity,
      arrowRouteStyle,
      arrowLineStyle,
      arrowStartHead,
      arrowEndHead,
      textFontFamily,
      textSizePreset,
      textBold,
      textItalic,
      textAlign,
      textBgStyle,
      activeBrush,
    ]
  );

  const snapshot = useMemo(
    () =>
      buildPropertiesPanelSnapshot({
        activeTool,
        selectedItems,
        editingTextBoxId,
        defaults,
      }),
    [activeTool, selectedItems, editingTextBoxId, defaults]
  );

  const hintText = getDockToolHint(spacePanActive ? 'hand' : activeTool, spacePanActive);

  const hudLayout = useMemo(
    () =>
      computeHudLayout(viewport, anchors, {
        isDockOpen,
        isPanelOpen: panelOpen,
        isMobileSheetOpen: mobileSheetOpen,
        hasDockHint: Boolean(hintText),
        fieldControlsExpanded: true,
      }),
    [viewport, anchors, isDockOpen, panelOpen, mobileSheetOpen, hintText]
  );

  const updateScrollCue = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      setHasMoreBelow(false);
      return;
    }
    const more = el.scrollHeight - el.scrollTop - el.clientHeight > 6;
    setHasMoreBelow(more);
  }, []);

  useEffect(() => {
    updateScrollCue();
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => updateScrollCue());
    ro.observe(el);
    return () => ro.disconnect();
  }, [
    updateScrollCue,
    snapshot.sections,
    customTarget,
    hudLayout.panel.maxHeight,
    hudLayout.mobileSheet.maxHeight,
    hudLayout.panel.visible,
    hudLayout.mobileSheet.visible,
  ]);

  if (!isDockOpen) return null;

  const hasSelection = selectedItems.length > 0;
  const shouldShowContent =
    hasSelection ||
    (activeTool !== null &&
      activeTool !== 'select' &&
      activeTool !== 'hand' &&
      activeTool !== 'eyedropper');

  const applyPrimaryColor = (hex: string, recordCustom = false) => {
    if (recordCustom) recordDrawCustomColor(hex);
    if (hasSelection) {
      updateSelectedAnnotations((prev) =>
        prev.kind === 'shape' ? { ...prev, strokeColor: hex } : { ...prev, color: hex }
      );
    } else {
      setActiveColor(hex);
    }
  };

  const applyFillColor = (hex: string | null, recordCustom = false) => {
    if (hex && recordCustom) recordDrawCustomColor(hex);
    if (hasSelection) {
      updateSelectedAnnotations((prev) =>
        prev.kind === 'shape' && shapeSupportsFill(prev.shape)
          ? { ...prev, fillColor: hex }
          : prev
      );
    } else {
      setActiveFillColor(hex);
    }
  };

  const applySize = (size: number) => {
    if (hasSelection) {
      updateSelectedAnnotations((prev) => {
        if (prev.kind === 'freehand') return { ...prev, size };
        if (prev.kind === 'shape' || prev.kind === 'arrow') {
          return { ...prev, strokeWidth: size };
        }
        return prev;
      });
    } else {
      setActiveSize(size);
    }
  };

  const applyOpacity = (val: number) => {
    if (hasSelection) {
      updateSelectedAnnotations((prev) => ({ ...prev, opacity: val }));
    } else {
      setActiveOpacity(val);
    }
  };

  const applyArrowPatch = (patch: {
    routeStyle?: ArrowRouteStyle;
    lineStyle?: ArrowLineStyle;
    startHead?: ArrowEndpointCap;
    endHead?: ArrowEndpointCap;
  }) => {
    if (hasSelection) {
      updateSelectedAnnotations((prev) => {
        if (prev.kind !== 'arrow') return prev;
        const caps = resolveArrowCaps(prev);
        const nextEnd = patch.endHead ?? caps.endHead;
        return {
          ...prev,
          routeStyle: patch.routeStyle ?? prev.routeStyle ?? 'straight',
          lineStyle: patch.lineStyle ?? prev.lineStyle ?? 'solid',
          startHead: patch.startHead ?? caps.startHead,
          endHead: nextEnd,
          headStyle: nextEnd === 'open' ? 'open' : 'filled',
        };
      });
    } else {
      setArrowStyleConfig(patch);
    }
  };

  const applyTextPatch = (patch: {
    fontFamily?: TextBoxFontFamily;
    fontSize?: TextBoxSizePreset;
    bold?: boolean;
    italic?: boolean;
    align?: TextBoxAlign;
    bgStyle?: TextBoxBgStyle;
    color?: string;
  }) => {
    if (hasSelection || editingTextBoxId) {
      updateSelectedAnnotations((prev) =>
        prev.kind === 'textbox' ? { ...prev, ...patch } : prev
      );
    } else {
      if (patch.fontFamily !== undefined) setTextFontFamily(patch.fontFamily);
      if (patch.fontSize !== undefined) setTextSizePreset(patch.fontSize);
      if (patch.bold !== undefined) setTextBold(patch.bold);
      if (patch.italic !== undefined) setTextItalic(patch.italic);
      if (patch.align !== undefined) setTextAlign(patch.align);
      if (patch.bgStyle !== undefined) setTextBgStyle(patch.bgStyle);
      if (patch.color !== undefined) setActiveColor(patch.color);
    }
  };

  const openCustomPicker = (target: 'stroke' | 'fill' | 'text', initialHex: string) => {
    if (customTarget === target) {
      setCustomTarget(null);
      return;
    }
    const norm = normalizeHexColor(initialHex) ?? '#F2F0E6';
    setCustomTarget(target);
    setCustomDraft(norm);
    setCustomHexInput(norm);
    setHexError(null);
  };

  const commitHexDraft = (hex: string, target: 'stroke' | 'fill' | 'text') => {
    const norm = normalizeHexColor(hex);
    if (!norm) {
      setHexError('Enter #RGB or #RRGGBB');
      return;
    }
    setHexError(null);
    setCustomDraft(norm);
    setCustomHexInput(norm);
    if (target === 'stroke') applyPrimaryColor(norm, true);
    else if (target === 'fill') applyFillColor(norm, true);
    else applyTextPatch({ color: norm });
    if (target === 'text') recordDrawCustomColor(norm);
  };

  const activeTextBg: TextBoxBgStyle = snapshot.textBgStyle.value ?? textBgStyle;
  const activeBoxOpacity = snapshot.opacity.value ?? 1;

  const getBackdropForTarget = (target: 'stroke' | 'fill' | 'text') => {
    if (target === 'text') {
      return {
        backdropHex: getEffectiveTextBoxBackdropHex(activeTextBg, activeBoxOpacity),
        fgOpacity: activeBoxOpacity,
        bgLabel:
          activeTextBg === 'paper'
            ? 'paper'
            : activeTextBg === 'highlight'
              ? 'highlight'
              : 'board',
      };
    }
    return {
      backdropHex: BOARD_SURFACE_HEX,
      fgOpacity: 1,
      bgLabel: 'board',
    };
  };

  const renderSwatchRow = (
    target: 'stroke' | 'fill' | 'text',
    activeVal: string | null,
    isMixed: boolean,
    allowTransparent: boolean,
    onSelectColor: (hex: string) => void,
    onSelectTransparent?: () => void
  ) => {
    const swatches = target === 'text' ? TEXTBOX_SWATCH_COLORS : DRAWING_COLORS;
    const isCustomActive =
      !isMixed &&
      activeVal !== null &&
      !(target === 'text'
        ? isTextBoxPaletteColor(activeVal)
        : isDrawPaletteColor(activeVal));
    const backdropMeta = getBackdropForTarget(target);
    const customContrastRatio = getDrawBoardContrast(
      customDraft,
      backdropMeta.backdropHex,
      backdropMeta.fgOpacity
    );

    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {allowTransparent && onSelectTransparent && (
            <button
              type="button"
              aria-pressed={!isMixed && activeVal === null}
              aria-label="Transparent fill"
              title="No Fill (Transparent)"
              onClick={onSelectTransparent}
              className={[
                'flex h-11 w-11 md:h-7 md:w-7 items-center justify-center rounded-full border-2 bg-[#EADBB8]/50 text-[#2B2118]',
                !isMixed && activeVal === null
                  ? 'border-[#2B2118] ring-2 ring-[#8E2F25] ring-offset-1 ring-offset-[#D8C49A]'
                  : 'border-[#5B4735]/70',
              ].join(' ')}
            >
              <NoFillIcon className="h-3.5 w-3.5" />
            </button>
          )}

          {swatches.map((sw) => {
            const active =
              !isMixed &&
              activeVal !== null &&
              activeVal.toUpperCase() === sw.hex.toUpperCase();
            const ratio = getDrawBoardContrast(
              sw.hex,
              backdropMeta.backdropHex,
              backdropMeta.fgOpacity
            );
            const isLowVis = target === 'text' && ratio < MIN_VISIBLE_CONTRAST;
            const isDarkSwatch = sw.hex.toUpperCase() === TEXTBOX_DARK_INK_HEX;
            const tip = isLowVis
              ? `${sw.label} (${ratio.toFixed(1)}:1 contrast on ${backdropMeta.bgLabel} — low visibility)`
              : `${sw.label} (${ratio.toFixed(1)}:1 on ${backdropMeta.bgLabel})`;
            return (
              <button
                key={sw.id}
                type="button"
                aria-pressed={active}
                aria-label={`${target === 'fill' ? 'Fill ' : ''}${tip}`}
                title={tip}
                onClick={() => onSelectColor(sw.hex)}
                style={{ backgroundColor: sw.hex }}
                className={[
                  'relative flex h-11 w-11 md:h-7 md:w-7 items-center justify-center rounded-full border-2 transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-[#2B2118] focus-visible:outline-offset-2',
                  active
                    ? 'scale-105 border-[#2B2118] ring-2 ring-[#8E2F25] ring-offset-1 ring-offset-[#D8C49A]'
                    : 'border-[#5B4735]/75',
                ].join(' ')}
              >
                {active ? (
                  <CheckMarkIcon
                    className={[
                      'h-3.5 w-3.5',
                      isDarkSwatch ? 'text-[#EADBB8]' : 'text-[#231C16]',
                    ].join(' ')}
                  />
                ) : isLowVis ? (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full border border-[#2B2118]/70 bg-[#8E2F25]"
                  />
                ) : null}
              </button>
            );
          })}

          <button
            type="button"
            aria-pressed={customTarget === target || isCustomActive}
            aria-label={`Custom ${target} colour`}
            title="Custom colour picker & recent board colours"
            onClick={() =>
              openCustomPicker(target, activeVal ?? '#F2F0E6')
            }
            style={
              isCustomActive && activeVal
                ? { backgroundColor: activeVal }
                : undefined
            }
            className={[
              'hud-key relative flex h-11 w-11 md:h-7 md:w-7 items-center justify-center rounded-full border-2',
              isCustomActive ? 'ring-2 ring-[#8E2F25] ring-offset-1 ring-offset-[#D8C49A]' : '',
            ].join(' ')}
          >
            <PaletteIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        {customTarget === target && (
          <div className="rounded-[3px] border border-[var(--hud-paper-border)]/70 bg-[var(--hud-paper-top)]/80 p-2 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-hud-data text-[11px] font-bold uppercase text-[var(--hud-ink-soft)]">
                Custom Chalk Colour
              </span>
              <span
                className={[
                  'font-hud-data text-[11px] font-bold',
                  customContrastRatio >= MIN_BOARD_CONTRAST_AA
                    ? 'text-[#2B2118]'
                    : 'text-[#8E2F25]',
                ].join(' ')}
              >
                {customContrastRatio.toFixed(1)}:1 vs {backdropMeta.bgLabel}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="color"
                aria-label="Custom drawing colour picker"
                value={customDraft}
                onChange={(e) => {
                  const norm = normalizeHexColor(e.target.value);
                  if (norm) {
                    setCustomDraft(norm);
                    setCustomHexInput(norm);
                    setHexError(null);
                  }
                }}
                className="h-11 w-11 md:h-8 md:w-9 shrink-0 cursor-pointer rounded-[2px] border border-[var(--hud-ink)] bg-[#EADBB8] p-0.5"
              />
              <input
                type="text"
                value={customHexInput}
                maxLength={8}
                aria-label="Custom drawing hex code"
                onChange={(e) => {
                  setCustomHexInput(e.target.value);
                  if (hexError) setHexError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitHexDraft(customHexInput, target);
                  }
                }}
                className="min-w-0 flex-1 rounded-[2px] border border-[var(--hud-ink)]/60 bg-[#EFE3C7] px-2 py-1.5 font-hud-data text-xs font-bold uppercase text-[var(--hud-ink)] focus:border-[var(--hud-ink)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => commitHexDraft(customHexInput, target)}
                className="hud-key min-h-[44px] md:min-h-[32px] rounded-[2px] px-2.5 font-hud-heading text-[11px]"
              >
                Apply
              </button>
            </div>

            {customContrastRatio < MIN_BOARD_CONTRAST_AA && (
              <p className="font-hud-data text-[11px] font-bold text-[#8E2F25]">
                Low contrast on {backdropMeta.bgLabel}: {customContrastRatio.toFixed(1)}:1
                {customContrastRatio < MIN_VISIBLE_CONTRAST ? ' (nearly invisible)' : ''}
              </p>
            )}
            {hexError && (
              <p role="alert" className="font-hud-data text-[11px] font-bold text-[#8E2F25]">
                {hexError}
              </p>
            )}

            {recentDrawColors.length > 0 && (
              <div className="border-t border-dashed border-[var(--hud-paper-stitch)] pt-1.5">
                <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                  Recent Board Colours
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {recentDrawColors.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Recent board colour ${hex}`}
                      title={hex}
                      style={{ backgroundColor: hex }}
                      onClick={() => commitHexDraft(hex, target)}
                      className="h-9 w-9 md:h-6 md:w-6 rounded-full border border-[#2B2118]/75"
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderSection = (sec: (typeof snapshot.sections)[number]) => {
    switch (sec) {
      case 'strokeColor':
        return (
          <div key={sec}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
                Stroke Colour
              </span>
              {snapshot.strokeColor.isMixed && <MixedBadge />}
            </div>
            {renderSwatchRow(
              'stroke',
              snapshot.strokeColor.value,
              snapshot.strokeColor.isMixed,
              false,
              (hex) => applyPrimaryColor(hex)
            )}
          </div>
        );

      case 'fillColor':
        return (
          <div key={sec}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
                Background / Fill
              </span>
              {snapshot.fillColor.isMixed && <MixedBadge />}
            </div>
            {renderSwatchRow(
              'fill',
              snapshot.fillColor.value,
              snapshot.fillColor.isMixed,
              true,
              (hex) => applyFillColor(hex),
              () => applyFillColor(null)
            )}
          </div>
        );

      case 'strokeWidth':
        return (
          <div key={sec}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
                Stroke Width
              </span>
              {snapshot.strokeWidth.isMixed && <MixedBadge />}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {DRAWING_THICKNESS_PRESETS.map((p) => {
                const active =
                  !snapshot.strokeWidth.isMixed &&
                  snapshot.strokeWidth.value !== null &&
                  Math.abs(snapshot.strokeWidth.value - p.size) < 0.008;
                const dot = p.id === 'fine' ? 5 : p.id === 'medium' ? 8 : 12;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => applySize(p.size)}
                    className="hud-key flex min-h-[44px] md:min-h-[32px] items-center justify-center gap-1.5 rounded-[3px] px-2 font-hud-data text-xs font-bold"
                  >
                    <span
                      aria-hidden="true"
                      className="rounded-full"
                      style={{
                        width: `${dot}px`,
                        height: `${dot}px`,
                        backgroundColor: 'var(--hud-label-color)',
                      }}
                    />
                    <span>{p.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );

      case 'opacity':
        return (
          <div key={sec}>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
                Opacity
              </span>
              {snapshot.opacity.isMixed && <MixedBadge />}
            </div>
            <div className="grid grid-cols-4 gap-1">
              {OPACITY_STEPS.map((op) => {
                const active =
                  !snapshot.opacity.isMixed &&
                  snapshot.opacity.value !== null &&
                  Math.abs(snapshot.opacity.value - op.value) < 0.06;
                return (
                  <button
                    key={op.label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => applyOpacity(op.value)}
                    className="hud-key flex min-h-[44px] md:min-h-[30px] items-center justify-center rounded-[2px] font-hud-data text-xs font-bold"
                  >
                    {op.label}
                  </button>
                );
              })}
            </div>
          </div>
        );

      case 'arrowStyle': {
        const curRoute = snapshot.arrowRouteStyle.value;
        const curLine = snapshot.arrowLineStyle.value;
        const curStart = snapshot.arrowStartHead.value;
        const curEnd = snapshot.arrowEndHead.value;
        const anyMixed =
          snapshot.arrowRouteStyle.isMixed ||
          snapshot.arrowLineStyle.isMixed ||
          snapshot.arrowStartHead.isMixed ||
          snapshot.arrowEndHead.isMixed;

        return (
          <div key={sec} className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
                Arrow Type & Heads
              </span>
              {anyMixed && <MixedBadge />}
            </div>

            <div className="grid grid-cols-4 gap-1">
              {ARROW_STYLE_PRESETS.map((preset) => {
                const active =
                  !anyMixed &&
                  curRoute === preset.routeStyle &&
                  curLine === preset.lineStyle &&
                  curStart === preset.startHead &&
                  curEnd === preset.endHead;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      applyArrowPatch({
                        routeStyle: preset.routeStyle,
                        lineStyle: preset.lineStyle,
                        startHead: preset.startHead,
                        endHead: preset.endHead,
                      })
                    }
                    className="hud-key flex min-h-[44px] md:min-h-[28px] items-center justify-center rounded-[2px] px-1 font-hud-data text-[11px] font-bold"
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                  Route
                </div>
                <div className="flex gap-1">
                  {(['straight', 'curved', 'elbow'] as ArrowRouteStyle[]).map((r) => (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={!snapshot.arrowRouteStyle.isMixed && curRoute === r}
                      onClick={() => applyArrowPatch({ routeStyle: r })}
                      className="hud-key flex min-h-[44px] md:min-h-[28px] flex-1 items-center justify-center rounded-[2px] font-hud-data text-[10px] font-bold capitalize"
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                  Line
                </div>
                <div className="flex gap-1">
                  {(['solid', 'dashed', 'dotted'] as ArrowLineStyle[]).map((ls) => (
                    <button
                      key={ls}
                      type="button"
                      aria-pressed={!snapshot.arrowLineStyle.isMixed && curLine === ls}
                      onClick={() => applyArrowPatch({ lineStyle: ls })}
                      className="hud-key flex min-h-[44px] md:min-h-[28px] flex-1 items-center justify-center rounded-[2px] font-hud-data text-[10px] font-bold capitalize"
                    >
                      {ls}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <div>
                <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                  Start Head
                </div>
                <div className="flex gap-1">
                  {(['none', 'filled', 'open'] as ArrowEndpointCap[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={!snapshot.arrowStartHead.isMixed && curStart === c}
                      onClick={() => applyArrowPatch({ startHead: c })}
                      className="hud-key flex min-h-[44px] md:min-h-[28px] flex-1 items-center justify-center rounded-[2px] font-hud-data text-[10px] font-bold"
                    >
                      {c === 'none' ? 'None' : c === 'filled' ? 'Solid' : 'Open'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                  End Head
                </div>
                <div className="flex gap-1">
                  {(['none', 'filled', 'open'] as ArrowEndpointCap[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={!snapshot.arrowEndHead.isMixed && curEnd === c}
                      onClick={() => applyArrowPatch({ endHead: c })}
                      className="hud-key flex min-h-[44px] md:min-h-[28px] flex-1 items-center justify-center rounded-[2px] font-hud-data text-[10px] font-bold"
                    >
                      {c === 'none' ? 'None' : c === 'filled' ? 'Solid' : 'Open'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        );
      }

      case 'text': {
        const curFont = snapshot.textFontFamily.value ?? textFontFamily;
        const curSize = snapshot.textSizePreset.value;
        const curBold = snapshot.textBold.value ?? false;
        const curItalic = snapshot.textItalic.value ?? false;
        const curAlign = snapshot.textAlign.value;
        const curBg = snapshot.textBgStyle.value;
        const fontMeta =
          TEXTBOX_FONT_OPTIONS.find((f) => f.id === curFont) ?? TEXTBOX_FONT_OPTIONS[0];
        const anyTextMixed =
          snapshot.textFontFamily.isMixed ||
          snapshot.textSizePreset.isMixed ||
          snapshot.textColor.isMixed;

        return (
          <div key={sec} className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
                Text
              </span>
              {anyTextMixed && <MixedBadge />}
            </div>

            <div className="grid grid-cols-4 gap-1">
              {TEXTBOX_FONT_OPTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={!snapshot.textFontFamily.isMixed && curFont === f.id}
                  onClick={() => applyTextPatch({ fontFamily: f.id })}
                  className="hud-key flex min-h-[44px] md:min-h-[30px] items-center justify-center rounded-[2px] px-1 font-hud-data text-[11px] font-bold"
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex gap-1">
                {(Object.keys(TEXTBOX_SIZE_WORLD_HEIGHT) as TextBoxSizePreset[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    aria-pressed={!snapshot.textSizePreset.isMixed && curSize === sz}
                    onClick={() => applyTextPatch({ fontSize: sz })}
                    className="hud-key flex min-h-[44px] min-w-[44px] md:min-h-[28px] md:min-w-[26px] items-center justify-center rounded-[2px] px-1 font-hud-data text-[11px] font-bold uppercase"
                  >
                    {sz}
                  </button>
                ))}
              </div>
              <div className="flex gap-1">
                <button
                  type="button"
                  aria-pressed={!snapshot.textBold.isMixed && curBold}
                  aria-label="Bold text"
                  onClick={() => applyTextPatch({ bold: !curBold })}
                  className="hud-key flex min-h-[44px] min-w-[44px] md:min-h-[28px] md:min-w-[28px] items-center justify-center rounded-[2px] font-hud-heading text-xs"
                >
                  B
                </button>
                <button
                  type="button"
                  disabled={!fontMeta.supportsItalic}
                  aria-pressed={!snapshot.textItalic.isMixed && curItalic && fontMeta.supportsItalic}
                  aria-label="Italic text"
                  onClick={() => applyTextPatch({ italic: !curItalic })}
                  className="hud-key flex min-h-[44px] min-w-[44px] md:min-h-[28px] md:min-w-[28px] items-center justify-center rounded-[2px] font-serif text-xs italic font-bold"
                >
                  I
                </button>
              </div>
            </div>

            <div className="flex gap-1">
              {(['left', 'center', 'right'] as TextBoxAlign[]).map((al) => (
                <button
                  key={al}
                  type="button"
                  aria-pressed={!snapshot.textAlign.isMixed && curAlign === al}
                  aria-label={`Align ${al}`}
                  onClick={() => applyTextPatch({ align: al })}
                  className="hud-key flex min-h-[44px] md:min-h-[28px] flex-1 items-center justify-center rounded-[2px]"
                >
                  {al === 'left' ? (
                    <AlignLeftIcon className="h-3.5 w-3.5" />
                  ) : al === 'center' ? (
                    <AlignCenterIcon className="h-3.5 w-3.5" />
                  ) : (
                    <AlignRightIcon className="h-3.5 w-3.5" />
                  )}
                </button>
              ))}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                  Text Colour
                </span>
                {snapshot.textColor.isMixed && <MixedBadge />}
              </div>
              {renderSwatchRow(
                'text',
                snapshot.textColor.value,
                snapshot.textColor.isMixed,
                false,
                (hex) => applyTextPatch({ color: hex })
              )}

              {!snapshot.textColor.isMixed &&
                !snapshot.textBgStyle.isMixed &&
                snapshot.textColor.value &&
                (() => {
                  const textCheck = getTextContrastAssessment({
                    textColor: snapshot.textColor.value,
                    bgStyle: curBg ?? textBgStyle,
                    opacity: activeBoxOpacity,
                  });
                  if (!textCheck.isLowContrast) return null;
                  const canAutoFix = hasSelection && textCheck.isNearlyInvisible;
                  return (
                    <div
                      role="status"
                      className="mt-1.5 flex items-center justify-between gap-2 rounded-[3px] border border-[#8E2F25]/55 bg-[#F2E6C8]/80 px-2 py-1"
                    >
                      <span className="font-hud-data text-[11px] font-bold leading-snug text-[#8E2F25]">
                        {textCheck.warningText}
                      </span>
                      {canAutoFix && (
                        <button
                          type="button"
                          onClick={() => {
                            const safeInk = getReadableTextInkForBackdrop(
                              curBg ?? textBgStyle,
                              activeBoxOpacity
                            );
                            applyTextPatch({ color: safeInk });
                            setContrastAnnouncement(
                              safeInk.toUpperCase() === TEXTBOX_DARK_INK_HEX
                                ? 'Text colour fixed to dark ink for readability'
                                : 'Text colour fixed to chalk white for readability'
                            );
                          }}
                          className="hud-key shrink-0 rounded-[2px] px-2 py-1 font-hud-data text-[11px] font-bold"
                        >
                          Fix colour
                        </button>
                      )}
                    </div>
                  );
                })()}
            </div>

            <div>
              <div className="mb-1 font-hud-data text-[10px] font-bold uppercase text-[var(--hud-ink-soft)]">
                Text Background
              </div>
              <div className="flex gap-1">
                {(['transparent', 'paper', 'highlight'] as TextBoxBgStyle[]).map((bg) => (
                  <button
                    key={bg}
                    type="button"
                    aria-pressed={!snapshot.textBgStyle.isMixed && curBg === bg}
                    onClick={() => {
                      const res =
                        hasSelection || editingTextBoxId
                          ? updateSelectedTextBgStyle(bg)
                          : { changed: true, ...setTextBgStyle(bg) };
                      if (res.autoSwitchedColor) {
                        setContrastAnnouncement(
                          res.autoSwitchedColor.toUpperCase() === TEXTBOX_DARK_INK_HEX
                            ? 'Text colour changed to dark ink for readability'
                            : 'Text colour changed to chalk white for readability'
                        );
                      }
                    }}
                    className="hud-key flex min-h-[44px] md:min-h-[28px] flex-1 items-center justify-center rounded-[2px] px-1 font-hud-data text-[11px] font-bold"
                  >
                    {bg === 'transparent' ? 'None' : bg === 'paper' ? 'Paper' : 'Highlight'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      }

      case 'brush':
        return (
          <div key={sec}>
            <div className="mb-1.5 font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
              Brush
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {BRUSH_LIST.map((b) => {
                const active = activeTool === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setActiveBrush(b.id)}
                    className="hud-key flex min-h-[44px] md:min-h-[32px] items-center justify-center gap-1.5 rounded-[3px] px-2 font-hud-data text-xs font-bold"
                  >
                    {b.id === 'pen' ? (
                      <PenIcon className="h-3.5 w-3.5" />
                    ) : b.id === 'pencil' ? (
                      <PencilIcon className="h-3.5 w-3.5" />
                    ) : (
                      <ChalkIcon className="h-3.5 w-3.5" />
                    )}
                    <span>{b.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );

      case 'eraserSize':
        return (
          <div key={sec}>
            <div className="mb-1.5 font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
              Eraser Size
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {ERASER_SIZE_PRESETS.map((preset) => {
                const active = eraserSizePreset === preset.id;
                const dot = preset.id === 'small' ? 8 : preset.id === 'medium' ? 12 : 16;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setEraserSizePreset(preset.id)}
                    className="hud-key flex min-h-[44px] md:min-h-[32px] items-center justify-center gap-2 rounded-[3px] px-2 font-hud-data text-xs font-bold"
                  >
                    <span
                      aria-hidden="true"
                      className="rounded-full border-[1.5px]"
                      style={{
                        width: `${dot}px`,
                        height: `${dot}px`,
                        borderColor: 'var(--hud-label-color)',
                      }}
                    />
                    <span>{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );

      case 'layers':
        return (
          <div key={sec}>
            <div className="mb-1.5 font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
              Layers
            </div>
            <div className="grid grid-cols-4 gap-1">
              <button
                type="button"
                aria-label="Send to back"
                title="Send to back"
                onClick={() => reorderSelectedAnnotations('back')}
                className="hud-key flex min-h-[44px] md:min-h-[30px] items-center justify-center rounded-[2px]"
              >
                <LayerBottomIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Send backward"
                title="Send backward"
                onClick={() => reorderSelectedAnnotations('backward')}
                className="hud-key flex min-h-[44px] md:min-h-[30px] items-center justify-center rounded-[2px]"
              >
                <LayerDownIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Bring forward"
                title="Bring forward"
                onClick={() => reorderSelectedAnnotations('forward')}
                className="hud-key flex min-h-[44px] md:min-h-[30px] items-center justify-center rounded-[2px]"
              >
                <LayerUpIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="Bring to front"
                title="Bring to front"
                onClick={() => reorderSelectedAnnotations('front')}
                className="hud-key flex min-h-[44px] md:min-h-[30px] items-center justify-center rounded-[2px]"
              >
                <LayerTopIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        );

      case 'actions':
        return (
          <div key={sec} className="space-y-1.5">
            <div className="font-hud-data text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--hud-ink-soft)]">
              Actions
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                aria-label="Duplicate selected (Ctrl+D)"
                onClick={() => duplicateSelectedAnnotations(useBoardStore.getState().bounds)}
                className="hud-key flex min-h-[44px] md:min-h-[32px] items-center justify-center gap-1.5 rounded-[3px] px-2 font-hud-data text-xs font-bold"
              >
                <DuplicateIcon className="h-3.5 w-3.5" />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                aria-label="Delete selected (Del)"
                onClick={() => deleteSelectedAnnotations()}
                className="hud-key flex min-h-[44px] md:min-h-[32px] items-center justify-center gap-1.5 rounded-[3px] px-2 font-hud-data text-xs font-bold text-[#8E2F25]"
              >
                <TrashIcon className="h-3.5 w-3.5" />
                <span>Delete</span>
              </button>
              <button
                type="button"
                aria-label="Copy style (Ctrl+Alt+C)"
                title="Copy style (Ctrl+Alt+C)"
                onClick={() => copySelectedStyle()}
                className="hud-key flex min-h-[44px] md:min-h-[30px] items-center justify-center gap-1.5 rounded-[3px] px-2 font-hud-data text-xs font-bold"
              >
                <CopyStyleIcon className="h-3.5 w-3.5" />
                <span>Copy style</span>
              </button>
              <button
                type="button"
                disabled={!copiedStyle}
                aria-label="Paste style (Ctrl+Alt+V)"
                title="Paste style (Ctrl+Alt+V)"
                onClick={() => pasteStyleToSelected()}
                className="hud-key flex min-h-[44px] md:min-h-[30px] items-center justify-center gap-1.5 rounded-[3px] px-2 font-hud-data text-xs font-bold"
              >
                <span>Paste style</span>
              </button>
            </div>

            {snapshot.hasBoundArrow && (
              <button
                type="button"
                onClick={() =>
                  updateSelectedAnnotations((prev) =>
                    prev.kind === 'arrow'
                      ? { ...prev, startBinding: null, endBinding: null }
                      : prev
                  )
                }
                className="hud-key flex min-h-[44px] md:min-h-[30px] w-full items-center justify-center gap-1.5 rounded-[3px] font-hud-data text-xs font-bold"
              >
                <UnlinkIcon className="h-3.5 w-3.5" />
                <span>Detach Arrow Endpoints</span>
              </button>
            )}
          </div>
        );
    }
  };

  const primarySelectedId = selectPrimaryAnnotationId({
    selectedAnnotationIds: selectedIds,
  });

  const bodySections = snapshot.sections.filter((sec) => sec !== 'actions');
  const hasActionsFooter = shouldShowContent && snapshot.sections.includes('actions');

  const renderPanelContent = (collapseTarget: 'desktop' | 'mobile') => (
    <>
      <span
        aria-hidden="true"
        className="hud-paper-stitch pointer-events-none absolute inset-[3px] rounded-[2px]"
      />
      <span aria-hidden="true" className="hud-brass-rivet absolute left-1.5 top-1.5" />
      <span aria-hidden="true" className="hud-brass-rivet absolute right-1.5 top-1.5" />

      {/* Aria-live region for automatic contrast colour adjustments */}
      <div className="sr-only" role="status" aria-live="polite">
        {contrastAnnouncement}
      </div>

      {/* Header */}
      <div className="relative flex shrink-0 items-center justify-between gap-2 border-b border-[var(--hud-paper-border)]/55 pb-2">
        <div className="min-w-0">
          <h2 className="truncate font-hud-heading text-xs tracking-[0.1em] text-[var(--hud-ink)]">
            {hasSelection
              ? selectedIds.length > 1
                ? `Selection (${selectedIds.length})`
                : primarySelectedId
                  ? 'Selected Style'
                  : 'Properties'
              : 'Tool Style'}
          </h2>
          <label className="mt-1 flex cursor-pointer items-center gap-1.5 font-hud-data text-[11px] font-bold text-[var(--hud-ink-soft)]">
            <input
              type="checkbox"
              checked={gridSnapEnabled}
              onChange={(e) => setGridSnapEnabled(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#2B2118]"
            />
            <span>0.25u Grid Snap</span>
          </label>
        </div>

        {/* Collapse / Close control shares --hud-control size token (36px mouse, 44px coarse) */}
        <button
          type="button"
          onClick={() =>
            collapseTarget === 'desktop' ? setPanelOpen(false) : setMobileSheetOpen(false)
          }
          aria-label={collapseTarget === 'desktop' ? 'Collapse style panel' : 'Close style sheet'}
          style={{ width: 'var(--hud-control)', height: 'var(--hud-control)' }}
          className="hud-key flex shrink-0 items-center justify-center rounded-[2px]"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable middle + scroll affordance */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollContainerRef}
          onScroll={updateScrollCue}
          className="hud-thin-scroll min-h-0 flex-1 space-y-3 overflow-y-auto pt-2.5 pr-1 pb-2"
        >
          {!shouldShowContent ? (
            <p className="font-hud-data text-xs font-semibold text-[var(--hud-ink-soft)]">
              {activeTool === 'eyedropper'
                ? 'Click any drawing, shape, arrow, or text box to sample its colour.'
                : activeTool === 'hand'
                  ? 'Hand tool active. Drag to move around the board, or select a tool from the Dock.'
                  : 'Select an annotation or choose a drawing tool to configure its style.'}
            </p>
          ) : (
            bodySections.map((sec) => renderSection(sec))
          )}
        </div>

        {hasMoreBelow && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 bottom-0 left-0 flex items-end justify-center bg-gradient-to-t from-[#D8C49A] via-[#D8C49A]/85 to-transparent pt-5 pb-1"
          >
            <span className="rounded-[2px] border border-[var(--hud-paper-border)]/70 bg-[#EADBB8] px-2 py-0.5 font-hud-data text-xs font-bold leading-none text-[var(--hud-ink)] shadow-sm">
              More below ↓
            </span>
          </div>
        )}
      </div>

      {/* Sticky Actions Footer: Duplicate, Delete, Copy/Paste style always reachable without scrolling */}
      {hasActionsFooter && (
        <div className="relative shrink-0 border-t border-dashed border-[var(--hud-paper-stitch)] pt-2 mt-1">
          {renderSection('actions')}
        </div>
      )}
    </>
  );

  return (
    <>
      {/* Desktop (>= 768px): Anchored below dossier tab, clear of bottom deck, Dock, hint & Field Controls */}
      {hudLayout.panel.visible && (
        <aside
          aria-label="Drawing properties"
          data-drawing-popover="true"
          style={{
            left: `${hudLayout.panel.left}px`,
            top: `${hudLayout.panel.top}px`,
            width: `${hudLayout.panel.width}px`,
            maxHeight: `${hudLayout.panel.maxHeight}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            if ((e.target as HTMLElement | null)?.closest('button')) {
              e.preventDefault();
            }
          }}
          className="hud-paper-sheet hud-paper-curl pointer-events-auto fixed z-20 flex flex-col overflow-hidden rounded-[var(--hud-radius)] p-3"
        >
          {renderPanelContent('desktop')}
        </aside>
      )}

      {/* Mobile (< 768px): Closable bottom sheet capped at min(50vh, available space), sticky Actions footer */}
      {hudLayout.mobileSheet.visible && (
        <section
          role="region"
          aria-label="Drawing properties"
          data-drawing-popover="true"
          style={{
            left: `${hudLayout.mobileSheet.left}px`,
            right: `${hudLayout.mobileSheet.right}px`,
            bottom: `${hudLayout.mobileSheet.bottom}px`,
            maxHeight: `${hudLayout.mobileSheet.maxHeight}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => {
            if ((e.target as HTMLElement | null)?.closest('button')) {
              e.preventDefault();
            }
          }}
          className="hud-paper-sheet hud-paper-curl pointer-events-auto fixed z-30 flex flex-col overflow-hidden rounded-[var(--hud-radius)] p-3"
        >
          {renderPanelContent('mobile')}
        </section>
      )}
    </>
  );
}
