import {
  DEFAULT_TEXTBOX_FONT_FAMILY,
  DEFAULT_TEXTBOX_TEXT_STYLE,
  TEXTBOX_DEFAULT_COLOR,
  TEXTBOX_DEFAULT_FONT_SIZE,
  type TextBoxBlock,
  type TextBoxFontFamily,
  type TextBoxFormatRun,
  type TextBoxTextStyle,
  getTextBoxStyleOption,
  resolveTextBoxFontFace,
} from '../types/textBox';
import {
  computeTextBoxNumberLabels,
  normalizeTextBoxBlocks,
} from './textBoxBlocks';
import { buildTextBoxStyledSegments } from './textBoxRuns';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

export interface MinimalDomNode {
  nodeType: number;
  nodeValue: string | null;
  nodeName: string;
  childNodes: ArrayLike<MinimalDomNode>;
  getAttribute?: (name: string) => string | null;
}

function isSentinelBr(node: MinimalDomNode): boolean {
  return (
    node.nodeType === ELEMENT_NODE &&
    node.nodeName.toUpperCase() === 'BR' &&
    node.getAttribute?.('data-tb-empty-br') === 'true'
  );
}

function isMarkerNode(node: MinimalDomNode): boolean {
  return (
    node.nodeType === ELEMENT_NODE &&
    node.getAttribute?.('data-tb-marker') === 'true'
  );
}

function isBlockTag(tagName: string): boolean {
  const u = tagName.toUpperCase();
  return u === 'DIV' || u === 'P' || u === 'LI';
}

function hasBlockChildren(parent: MinimalDomNode): boolean {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const ch = parent.childNodes[i];
    if (ch.nodeType === ELEMENT_NODE && isBlockTag(ch.nodeName)) return true;
  }
  return false;
}

/**
 * Serializes a rich-text `contentEditable` container back into plain text where
 * every logical newline equals one `"\n"` character. List markers (`data-tb-marker`) are skipped.
 */
export function serializeTextBoxEditorElement(rootEl: MinimalDomNode): string {
  let out = '';
  let seenBlockAtRoot = false;

  function walk(parent: MinimalDomNode, inBlock: boolean, isRoot: boolean): void {
    const children = parent.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child.nodeType === TEXT_NODE) {
        if (child.nodeValue) {
          out += child.nodeValue.replace(/\r/g, '');
        }
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;
      if (isMarkerNode(child)) continue;

      const tag = child.nodeName.toUpperCase();
      if (tag === 'BR') {
        if (isSentinelBr(child)) continue;
        const onlyInBlock = inBlock && children.length === 1;
        const trailingInBlock = inBlock && i === children.length - 1;
        if (!onlyInBlock && !trailingInBlock) {
          out += '\n';
        }
        continue;
      }

      if (isBlockTag(tag)) {
        if (isRoot && seenBlockAtRoot) {
          out += '\n';
        } else if (!isRoot && out.length > 0 && !out.endsWith('\n')) {
          out += '\n';
        }
        if (isRoot) seenBlockAtRoot = true;
        walk(child, true, false);
        continue;
      }

      walk(child, inBlock, false);
    }
  }

  walk(rootEl, false, true);
  return out;
}

/**
 * Renders styled segments into per-line `[data-tb-line]` blocks with non-editable
 * bullet/number/checkbox markers and inline font, weight, italic, underline, strike, size & color spans.
 */
export function renderTextBoxStyledDom(
  rootEl: HTMLElement,
  text: string,
  runs: ReadonlyArray<TextBoxFormatRun>,
  defaultColor: string = TEXTBOX_DEFAULT_COLOR,
  defaultFont: TextBoxFontFamily = DEFAULT_TEXTBOX_FONT_FAMILY,
  defaultBold = false,
  defaultItalic = false,
  defaultUnderline = false,
  defaultFontSize: number = TEXTBOX_DEFAULT_FONT_SIZE,
  defaultTextStyle: TextBoxTextStyle = DEFAULT_TEXTBOX_TEXT_STYLE,
  defaultStrike = false,
  blocks?: ReadonlyArray<TextBoxBlock>
): void {
  rootEl.replaceChildren();

  const segments = buildTextBoxStyledSegments(
    text,
    runs,
    defaultColor,
    defaultFont,
    defaultBold,
    defaultItalic,
    defaultUnderline,
    defaultFontSize,
    defaultTextStyle,
    defaultStrike
  );
  const normBlocks = normalizeTextBoxBlocks(blocks, text);
  const numberLabels = computeTextBoxNumberLabels(normBlocks);

  const lineRanges: Array<{ start: number; end: number }> = [];
  let lineStart = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text.charCodeAt(i) === 10) {
      lineRanges.push({ start: lineStart, end: i });
      lineStart = i + 1;
    }
  }
  if (lineRanges.length === 0) lineRanges.push({ start: 0, end: 0 });

  const safeBaseSize = Math.max(0.05, defaultFontSize);

  for (let i = 0; i < lineRanges.length; i++) {
    const lr = lineRanges[i];
    const block = normBlocks[i] ?? { type: 'text', checked: false };
    const isCheckedLine = block.type === 'check' && block.checked;
    const lineDiv = document.createElement('div');
    lineDiv.setAttribute('data-tb-line', String(i));
    lineDiv.className = 'relative min-h-[1.28em]';

    if (block.type !== 'text') {
      lineDiv.style.paddingLeft = block.type === 'number' ? '1.6em' : '1.4em';
      const marker = document.createElement('span');
      marker.setAttribute('data-tb-marker', 'true');
      marker.setAttribute('contenteditable', 'false');
      marker.style.position = 'absolute';
      marker.style.left = '0';
      marker.style.top = '0.05em';
      marker.style.userSelect = 'none';

      if (block.type === 'bullet') {
        marker.textContent = '•';
        marker.style.fontWeight = '700';
        marker.style.pointerEvents = 'none';
      } else if (block.type === 'number') {
        marker.textContent = `${numberLabels[i] ?? i + 1}.`;
        marker.style.fontWeight = '600';
        marker.style.pointerEvents = 'none';
      } else if (block.type === 'check') {
        const cb = document.createElement('button');
        cb.type = 'button';
        cb.setAttribute('role', 'checkbox');
        cb.setAttribute('aria-checked', String(block.checked));
        cb.setAttribute('aria-label', `Toggle checklist line ${i + 1}`);
        cb.setAttribute('data-tb-check-idx', String(i));
        cb.textContent = block.checked ? '✓' : '';
        cb.style.display = 'inline-flex';
        cb.style.alignItems = 'center';
        cb.style.justifyContent = 'center';
        cb.style.width = '0.92em';
        cb.style.height = '0.92em';
        cb.style.fontSize = '0.85em';
        cb.style.lineHeight = '1';
        cb.style.borderRadius = '2px';
        cb.style.border = `1.5px solid ${defaultColor}`;
        cb.style.background = block.checked ? defaultColor : 'transparent';
        cb.style.color = block.checked ? '#16281D' : defaultColor;
        cb.style.fontWeight = '700';
        cb.style.cursor = 'pointer';
        marker.appendChild(cb);
      }

      lineDiv.appendChild(marker);
    }

    if (lr.start === lr.end) {
      const br = document.createElement('br');
      br.setAttribute('data-tb-empty-br', 'true');
      lineDiv.appendChild(br);
    } else {
      for (const seg of segments) {
        if (seg.end <= lr.start) continue;
        if (seg.start >= lr.end) break;
        const s = Math.max(seg.start, lr.start);
        const e = Math.min(seg.end, lr.end);
        const slice = seg.text.slice(s - seg.start, e - seg.start);
        if (slice.length === 0) continue;

        const needsSpan =
          !seg.isDefaultColor ||
          !seg.isDefaultFont ||
          !seg.isDefaultBold ||
          !seg.isDefaultItalic ||
          !seg.isDefaultUnderline ||
          !seg.isDefaultStrike ||
          !seg.isDefaultFontSize ||
          !seg.isDefaultTextStyle ||
          isCheckedLine;

        if (!needsSpan) {
          lineDiv.appendChild(document.createTextNode(slice));
        } else {
          const span = document.createElement('span');
          const face = resolveTextBoxFontFace(seg.fontFamily, seg.bold, seg.italic);
          const styleOpt = getTextBoxStyleOption(seg.textStyle);
          span.setAttribute('data-tb-run', 'true');
          span.style.color = seg.color;
          span.style.fontFamily = face.cssFamily;
          span.style.fontWeight = face.weight;
          span.style.fontStyle = face.style;

          const decos: string[] = [];
          if (seg.underline) decos.push('underline');
          if (seg.strike || isCheckedLine) decos.push('line-through');
          span.style.textDecoration = decos.length > 0 ? decos.join(' ') : 'none';
          if (isCheckedLine) {
            span.style.opacity = '0.58';
          }

          if (!seg.isDefaultFontSize) {
            span.style.fontSize = `${(seg.fontSize / safeBaseSize).toFixed(4)}em`;
          }
          if (!seg.isDefaultTextStyle) {
            span.style.lineHeight = String(styleOpt.lineHeight);
          }
          span.appendChild(document.createTextNode(slice));
          lineDiv.appendChild(span);
        }
      }
    }

    rootEl.appendChild(lineDiv);
  }
}

export function getTextBoxOffsetFromDomPoint(
  rootEl: MinimalDomNode,
  targetContainer: MinimalDomNode,
  targetDomOffset: number
): number {
  let offset = 0;
  let found = false;
  let seenBlockAtRoot = false;

  function countWholeNode(
    node: MinimalDomNode,
    inBlock: boolean,
    idx: number,
    siblings: ArrayLike<MinimalDomNode>,
    parentIsRoot: boolean
  ): void {
    if (node.nodeType === TEXT_NODE) {
      offset += (node.nodeValue ?? '').replace(/\r/g, '').length;
      return;
    }
    if (node.nodeType !== ELEMENT_NODE || isMarkerNode(node)) return;
    const tag = node.nodeName.toUpperCase();
    if (tag === 'BR') {
      if (!isSentinelBr(node)) {
        const only = inBlock && siblings.length === 1;
        const trailing = inBlock && idx === siblings.length - 1;
        if (!only && !trailing) offset += 1;
      }
      return;
    }
    if (isBlockTag(tag)) {
      if (parentIsRoot && seenBlockAtRoot) offset += 1;
      else if (!parentIsRoot && offset > 0) offset += 1;
      if (parentIsRoot) seenBlockAtRoot = true;
    }
    const nextInBlock = inBlock || isBlockTag(tag);
    for (let i = 0; i < node.childNodes.length; i++) {
      countWholeNode(node.childNodes[i], nextInBlock, i, node.childNodes, false);
    }
  }

  function walk(node: MinimalDomNode, inBlock: boolean, isRoot: boolean): void {
    if (found) return;
    if (isMarkerNode(node)) return;

    if (node === targetContainer) {
      if (node.nodeType === TEXT_NODE) {
        const val = (node.nodeValue ?? '').replace(/\r/g, '');
        offset += Math.min(targetDomOffset, val.length);
        found = true;
        return;
      }
      const limit = Math.min(targetDomOffset, node.childNodes.length);
      for (let i = 0; i < limit; i++) {
        if (found) return;
        countWholeNode(node.childNodes[i], inBlock, i, node.childNodes, isRoot);
      }
      found = true;
      return;
    }

    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
      if (found) return;
      const child = children[i];
      if (child.nodeType === TEXT_NODE) {
        if (child === targetContainer) {
          const val = (child.nodeValue ?? '').replace(/\r/g, '');
          offset += Math.min(targetDomOffset, val.length);
          found = true;
          return;
        }
        offset += (child.nodeValue ?? '').replace(/\r/g, '').length;
      } else if (child.nodeType === ELEMENT_NODE) {
        if (isMarkerNode(child)) continue;
        const tag = child.nodeName.toUpperCase();
        if (tag === 'BR') {
          if (child === targetContainer) {
            found = true;
            return;
          }
          if (!isSentinelBr(child)) {
            const only = inBlock && children.length === 1;
            const trailing = inBlock && i === children.length - 1;
            if (!only && !trailing) offset += 1;
          }
        } else if (isBlockTag(tag)) {
          if (isRoot && seenBlockAtRoot) offset += 1;
          else if (!isRoot && offset > 0) offset += 1;
          if (isRoot) seenBlockAtRoot = true;
          walk(child, true, false);
        } else {
          walk(child, inBlock, false);
        }
      }
    }
  }

  walk(rootEl, false, true);
  return offset;
}

export function getTextBoxSelectionOffsets(
  rootEl: HTMLElement
): { start: number; end: number } | null {
  if (typeof window === 'undefined') return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!rootEl.contains(range.startContainer) || !rootEl.contains(range.endContainer)) {
    return null;
  }
  const a = getTextBoxOffsetFromDomPoint(rootEl, range.startContainer, range.startOffset);
  const b = getTextBoxOffsetFromDomPoint(rootEl, range.endContainer, range.endOffset);
  return {
    start: Math.min(a, b),
    end: Math.max(a, b),
  };
}

function collectTextNodes(container: Node): Text[] {
  const nodes: Text[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === TEXT_NODE) {
      nodes.push(n as Text);
      return;
    }
    if (n.nodeType === ELEMENT_NODE) {
      if ((n as HTMLElement).getAttribute('data-tb-marker') === 'true') return;
    }
    for (let i = 0; i < n.childNodes.length; i++) {
      walk(n.childNodes[i]);
    }
  };
  walk(container);
  return nodes;
}

function findDomPointForOffset(
  rootEl: HTMLElement,
  targetOffset: number
): { node: Node; offset: number } {
  if (hasBlockChildren(rootEl)) {
    let acc = 0;
    const blocks: HTMLElement[] = [];
    for (let i = 0; i < rootEl.childNodes.length; i++) {
      const ch = rootEl.childNodes[i];
      if (ch.nodeType === ELEMENT_NODE && isBlockTag(ch.nodeName)) {
        blocks.push(ch as HTMLElement);
      }
    }

    for (const lineEl of blocks) {
      const tns = collectTextNodes(lineEl);
      const lineLen = tns.reduce((s, tn) => s + (tn.nodeValue?.length ?? 0), 0);
      if (targetOffset <= acc + lineLen) {
        const local = Math.max(0, targetOffset - acc);
        if (tns.length === 0) {
          const lastChild = lineEl.lastChild;
          const off =
            lastChild && lastChild.nodeName.toUpperCase() === 'BR'
              ? Math.max(0, lineEl.childNodes.length - 1)
              : lineEl.childNodes.length;
          return { node: lineEl, offset: off };
        }
        if (local === 0) return { node: tns[0], offset: 0 };
        let lineAcc = 0;
        for (const tn of tns) {
          const len = tn.nodeValue?.length ?? 0;
          if (local <= lineAcc + len) {
            return { node: tn, offset: local - lineAcc };
          }
          lineAcc += len;
        }
        const last = tns[tns.length - 1];
        return { node: last, offset: last.nodeValue?.length ?? 0 };
      }
      acc += lineLen + 1;
    }

    const lastLine = blocks[blocks.length - 1];
    if (lastLine) {
      const tns = collectTextNodes(lastLine);
      if (tns.length > 0) {
        const last = tns[tns.length - 1];
        return { node: last, offset: last.nodeValue?.length ?? 0 };
      }
      const lastChild = lastLine.lastChild;
      const off =
        lastChild && lastChild.nodeName.toUpperCase() === 'BR'
          ? Math.max(0, lastLine.childNodes.length - 1)
          : lastLine.childNodes.length;
      return { node: lastLine, offset: off };
    }
  }

  const tns = collectTextNodes(rootEl);
  if (tns.length === 0) return { node: rootEl, offset: 0 };
  let acc = 0;
  for (const tn of tns) {
    const len = tn.nodeValue?.length ?? 0;
    if (targetOffset <= acc + len) {
      return { node: tn, offset: targetOffset - acc };
    }
    acc += len;
  }
  const last = tns[tns.length - 1];
  return { node: last, offset: last.nodeValue?.length ?? 0 };
}

export function restoreTextBoxSelectionOffsets(
  rootEl: HTMLElement,
  start: number,
  end: number
): void {
  if (typeof window === 'undefined') return;
  const sel = window.getSelection();
  if (!sel) return;
  const s = Math.max(0, start);
  const e = Math.max(s, end);
  const startPt = findDomPointForOffset(rootEl, s);
  const endPt = findDomPointForOffset(rootEl, e);
  const range = document.createRange();
  range.setStart(startPt.node, startPt.offset);
  range.setEnd(endPt.node, endPt.offset);
  sel.removeAllRanges();
  sel.addRange(range);
}
