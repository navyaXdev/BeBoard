import type { NoteAlign, NoteBlock } from '../types/note';
import { getLineRanges, normalizeBlocks } from './noteBlocks';
import { buildColoredSegments, type ColorRun } from './noteRuns';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

export interface MinimalNode {
  nodeType: number;
  nodeValue: string | null;
  nodeName: string;
  childNodes: ArrayLike<MinimalNode>;
  getAttribute?: (name: string) => string | null;
}

function isSentinelBr(node: MinimalNode): boolean {
  return (
    node.nodeType === ELEMENT_NODE &&
    node.nodeName.toUpperCase() === 'BR' &&
    (node.getAttribute?.('data-beboard-sentinel') === 'true' ||
      node.getAttribute?.('data-beboard-line-empty') === 'true')
  );
}

function isBlockTag(tagName: string): boolean {
  const upper = tagName.toUpperCase();
  return upper === 'DIV' || upper === 'P' || upper === 'LI';
}

function hasAnyBlockChild(parent: MinimalNode): boolean {
  const children = parent.childNodes;
  for (let i = 0; i < children.length; i++) {
    const ch = children[i];
    if (ch.nodeType === ELEMENT_NODE && isBlockTag(ch.nodeName)) {
      return true;
    }
  }
  return false;
}

/**
 * Serializes a contentEditable element back into plain text where every newline
 * is a single "\n" character. Handles `[data-beboard-line]` block rows as well as
 * flat text nodes with coloured spans.
 */
export function serializeEditorElement(rootEl: MinimalNode): string {
  let out = '';
  let seenBlockAtRoot = false;

  function walkChildren(parent: MinimalNode, inBlock: boolean, isRoot: boolean): void {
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

      const tag = child.nodeName.toUpperCase();
      if (tag === 'BR') {
        if (isSentinelBr(child)) continue;
        const isOnlyChildInBlock = inBlock && children.length === 1;
        const isTrailingInBlock = inBlock && i === children.length - 1;
        if (!isOnlyChildInBlock && !isTrailingInBlock) {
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
        if (isRoot) {
          seenBlockAtRoot = true;
        }
        walkChildren(child, true, false);
        continue;
      }

      walkChildren(child, inBlock, false);
    }
  }

  walkChildren(rootEl, false, true);
  return out;
}

/**
 * Renders plain text + colour runs + per-line block styling into the contentEditable container
 * using `[data-beboard-line]` rows so markers live cleanly in an external gutter.
 */
export function renderRunsIntoEditor(
  rootEl: HTMLElement,
  text: string,
  runs: ReadonlyArray<ColorRun>,
  defaultTextColor: string,
  blocks?: ReadonlyArray<NoteBlock>,
  align: NoteAlign = 'left',
  lineIndentsPx?: ReadonlyArray<number>
): void {
  rootEl.replaceChildren();

  const lineRanges = getLineRanges(text);
  const normBlocks = normalizeBlocks(blocks, text);
  const segments = buildColoredSegments(text, runs, defaultTextColor);

  for (let i = 0; i < lineRanges.length; i++) {
    const line = lineRanges[i];
    const block = normBlocks[i];
    const isChecked = block.type === 'check' && block.checked;

    const lineDiv = document.createElement('div');
    lineDiv.setAttribute('data-beboard-line', String(i));
    lineDiv.setAttribute('data-block-type', block.type);
    lineDiv.className = 'note-editable-line';
    lineDiv.style.textAlign = block.type === 'text' ? align : 'left';
    lineDiv.style.opacity = isChecked ? '0.55' : '1';
    lineDiv.style.textDecoration = isChecked ? 'line-through' : 'none';
    lineDiv.style.paddingLeft = `${lineIndentsPx?.[i] ?? 0}px`;

    if (line.start === line.end) {
      const br = document.createElement('br');
      br.setAttribute('data-beboard-line-empty', 'true');
      lineDiv.appendChild(br);
    } else {
      for (const seg of segments) {
        if (seg.end <= line.start) continue;
        if (seg.start >= line.end) break;
        const s = Math.max(seg.start, line.start);
        const e = Math.min(seg.end, line.end);
        const slice = seg.text.slice(s - seg.start, e - seg.start);
        if (slice.length === 0) continue;

        if (seg.isDefault) {
          lineDiv.appendChild(document.createTextNode(slice));
        } else {
          const span = document.createElement('span');
          span.setAttribute('data-run-color', seg.color);
          span.style.color = seg.color;
          span.appendChild(document.createTextNode(slice));
          lineDiv.appendChild(span);
        }
      }
    }

    rootEl.appendChild(lineDiv);
  }
}

/**
 * Computes plain-text character offset [0..text.length] for a DOM boundary (container, domOffset)
 * inside `rootEl`, matching serializeEditorElement character-for-character.
 */
export function getPlainTextOffsetFromDomPoint(
  rootEl: MinimalNode,
  targetContainer: MinimalNode,
  targetDomOffset: number
): number {
  let offset = 0;
  let found = false;
  let seenBlockAtRoot = false;

  function walk(node: MinimalNode, inBlock: boolean, isRoot: boolean): void {
    if (found) return;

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
        const tag = child.nodeName.toUpperCase();
        if (tag === 'BR') {
          if (child === targetContainer) {
            found = true;
            return;
          }
          if (!isSentinelBr(child)) {
            const isOnly = inBlock && children.length === 1;
            const isTrailing = inBlock && i === children.length - 1;
            if (!isOnly && !isTrailing) {
              offset += 1;
            }
          }
        } else if (isBlockTag(tag)) {
          if (isRoot && seenBlockAtRoot) {
            offset += 1;
          } else if (!isRoot && offset > 0) {
            offset += 1;
          }
          if (isRoot) {
            seenBlockAtRoot = true;
          }
          walk(child, true, false);
        } else {
          walk(child, inBlock, false);
        }
      }
    }
  }

  function countWholeNode(
    node: MinimalNode,
    inBlock: boolean,
    idx: number,
    siblings: ArrayLike<MinimalNode>,
    parentIsRoot: boolean
  ): void {
    if (node.nodeType === TEXT_NODE) {
      offset += (node.nodeValue ?? '').replace(/\r/g, '').length;
      return;
    }
    if (node.nodeType !== ELEMENT_NODE) return;
    const tag = node.nodeName.toUpperCase();
    if (tag === 'BR') {
      if (!isSentinelBr(node)) {
        const isOnly = inBlock && siblings.length === 1;
        const isTrailing = inBlock && idx === siblings.length - 1;
        if (!isOnly && !isTrailing) {
          offset += 1;
        }
      }
      return;
    }
    if (isBlockTag(tag)) {
      if (parentIsRoot && seenBlockAtRoot) {
        offset += 1;
      } else if (!parentIsRoot && offset > 0) {
        offset += 1;
      }
      if (parentIsRoot) {
        seenBlockAtRoot = true;
      }
    }
    const nextInBlock = inBlock || isBlockTag(tag);
    for (let i = 0; i < node.childNodes.length; i++) {
      countWholeNode(node.childNodes[i], nextInBlock, i, node.childNodes, false);
    }
  }

  walk(rootEl, false, true);
  return offset;
}

export function getPlainTextSelectionOffsets(
  rootEl: HTMLElement
): { start: number; end: number } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!rootEl.contains(range.startContainer) || !rootEl.contains(range.endContainer)) {
    return null;
  }
  const a = getPlainTextOffsetFromDomPoint(
    rootEl,
    range.startContainer,
    range.startOffset
  );
  const b = getPlainTextOffsetFromDomPoint(
    rootEl,
    range.endContainer,
    range.endOffset
  );
  return {
    start: Math.min(a, b),
    end: Math.max(a, b),
  };
}

function collectTextNodes(container: Node): Text[] {
  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let cur = walker.nextNode();
  while (cur) {
    textNodes.push(cur as Text);
    cur = walker.nextNode();
  }
  return textNodes;
}

function findDomPointForOffset(
  rootEl: HTMLElement,
  targetOffset: number
): { node: Node; offset: number } {
  if (hasAnyBlockChild(rootEl)) {
    let acc = 0;
    const blockChildren: HTMLElement[] = [];
    for (let i = 0; i < rootEl.childNodes.length; i++) {
      const ch = rootEl.childNodes[i];
      if (ch.nodeType === ELEMENT_NODE && isBlockTag(ch.nodeName)) {
        blockChildren.push(ch as HTMLElement);
      }
    }

    for (let li = 0; li < blockChildren.length; li++) {
      const lineEl = blockChildren[li];
      const textNodes = collectTextNodes(lineEl);
      const lineLen = textNodes.reduce((s, tn) => s + (tn.nodeValue?.length ?? 0), 0);

      if (targetOffset <= acc + lineLen) {
        const localTarget = Math.max(0, targetOffset - acc);
        if (textNodes.length === 0) {
          return { node: lineEl, offset: 0 };
        }
        if (localTarget === 0) {
          const firstParent = textNodes[0].parentElement;
          if (
            firstParent &&
            firstParent !== lineEl &&
            firstParent.hasAttribute('data-run-color')
          ) {
            return { node: lineEl, offset: 0 };
          }
          return { node: textNodes[0], offset: 0 };
        }

        let lineAcc = 0;
        for (const tn of textNodes) {
          const len = tn.nodeValue?.length ?? 0;
          if (localTarget <= lineAcc + len) {
            return { node: tn, offset: localTarget - lineAcc };
          }
          lineAcc += len;
        }
        const lastInLine = textNodes[textNodes.length - 1];
        return { node: lastInLine, offset: lastInLine.nodeValue?.length ?? 0 };
      }

      acc += lineLen + 1;
    }

    const lastLine = blockChildren[blockChildren.length - 1];
    if (lastLine) {
      const tns = collectTextNodes(lastLine);
      if (tns.length > 0) {
        const lastTn = tns[tns.length - 1];
        return { node: lastTn, offset: lastTn.nodeValue?.length ?? 0 };
      }
      return { node: lastLine, offset: 0 };
    }
  }

  const textNodes = collectTextNodes(rootEl);
  if (textNodes.length === 0) {
    return { node: rootEl, offset: 0 };
  }

  if (targetOffset === 0) {
    const firstParent = textNodes[0].parentElement;
    if (
      firstParent &&
      firstParent !== rootEl &&
      firstParent.hasAttribute('data-run-color')
    ) {
      return { node: rootEl, offset: 0 };
    }
    return { node: textNodes[0], offset: 0 };
  }

  let acc = 0;
  for (let i = 0; i < textNodes.length; i++) {
    const tn = textNodes[i];
    const len = tn.nodeValue?.length ?? 0;
    if (targetOffset <= acc + len) {
      return { node: tn, offset: targetOffset - acc };
    }
    acc += len;
  }

  const last = textNodes[textNodes.length - 1];
  return { node: last, offset: last.nodeValue?.length ?? 0 };
}

export function restorePlainTextSelectionOffsets(
  rootEl: HTMLElement,
  start: number,
  end: number
): void {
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

/**
 * Counts how many visual wrapped rows Chromium rendered per `[data-beboard-line]` block
 * via `Range.getClientRects()` (used in dev mode to detect canvas vs DOM wrap drift).
 */
export function countVisualLinesPerBlock(rootEl: HTMLElement): number[] {
  const counts: number[] = [];
  for (let i = 0; i < rootEl.children.length; i++) {
    const lineEl = rootEl.children[i] as HTMLElement;
    if (!lineEl.hasAttribute('data-beboard-line')) continue;
    const tns = collectTextNodes(lineEl);
    if (tns.length === 0) {
      counts.push(1);
      continue;
    }
    const lineTops: number[] = [];
    for (const tn of tns) {
      const len = tn.nodeValue?.length ?? 0;
      if (len === 0) continue;
      const r = document.createRange();
      r.setStart(tn, 0);
      r.setEnd(tn, len);
      const rects = r.getClientRects();
      for (let j = 0; j < rects.length; j++) {
        const top = rects[j].top;
        if (!lineTops.some((t) => Math.abs(t - top) < 2)) {
          lineTops.push(top);
        }
      }
    }
    counts.push(Math.max(1, lineTops.length));
  }
  return counts;
}
