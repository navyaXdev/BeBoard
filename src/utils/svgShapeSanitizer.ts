import { MAX_SVG_FILE_BYTES } from '../types/shape';

export interface SanitizedSvgResult {
  ok: true;
  svgMarkup: string;
  viewBoxMinX: number;
  viewBoxMinY: number;
  viewBoxWidth: number;
  viewBoxHeight: number;
  aspect: number;
}

export interface SanitizedSvgError {
  ok: false;
  error: string;
}

export type SvgValidationResult = SanitizedSvgResult | SanitizedSvgError;

const ALLOWED_ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'polygon',
  'polyline',
  'line',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'title',
  'desc',
]);

const FORBIDDEN_ELEMENTS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'audio',
  'video',
  'canvas',
  'animate',
  'animatemotion',
  'animatetransform',
  'set',
  'use',
  'image',
  'style',
  'link',
  'meta',
  'a',
]);

const ALLOWED_ATTRS = new Set([
  'id',
  'viewbox',
  'width',
  'height',
  'xmlns',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'dx',
  'dy',
  'points',
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'transform',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'clip-path',
  'preserveaspectratio',
]);

const MAX_SVG_NODES = 2500;
const CANONICAL_SVG_TAGS: Record<string, string> = {
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient',
  clippath: 'clipPath',
};

const CANONICAL_SVG_ATTRS: Record<string, string> = {
  viewbox: 'viewBox',
  gradientunits: 'gradientUnits',
  gradienttransform: 'gradientTransform',
  spreadmethod: 'spreadMethod',
  preserveaspectratio: 'preserveAspectRatio',
};

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function hasUnsafeUriOrScript(val: string): boolean {
  const lower = val.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  if (
    lower.includes('javascript:') ||
    lower.includes('vbscript:') ||
    lower.includes('data:') ||
    lower.includes('expression(') ||
    lower.includes('http://') ||
    lower.includes('https://') ||
    lower.includes('//')
  ) {
    return true;
  }
  // Allow purely internal `url(#localId)` references for gradients/clipPaths; reject any other url(...)
  const urlMatches = val.match(/url\s*\(([^)]*)\)/gi);
  if (urlMatches) {
    for (const match of urlMatches) {
      const inner = match.replace(/^url\s*\(/i, '').replace(/\)$/, '').trim().replace(/^['"]|['"]$/g, '');
      if (!/^#[A-Za-z0-9_-]+$/.test(inner)) {
        return true;
      }
    }
  }
  return false;
}

function parseLengthNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const m = /^([+-]?\d+(?:\.\d+)?|\.\d+)(?:px)?$/i.exec(trimmed);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseViewBox(
  raw: string | undefined
): { minX: number; minY: number; width: number; height: number } | null {
  if (!raw) return null;
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p))) {
    return null;
  }
  if (parts[2] <= 0 || parts[3] <= 0) return null;
  return {
    minX: parts[0],
    minY: parts[1],
    width: parts[2],
    height: parts[3],
  };
}

function parseTagAttributes(attrSegment: string): {
  ok: true;
  attrs: Map<string, string>;
} | { ok: false; error: string } {
  const attrs = new Map<string, string>();
  let idx = 0;
  const len = attrSegment.length;

  while (idx < len) {
    while (idx < len && /\s/.test(attrSegment[idx])) idx++;
    if (idx >= len) break;

    const nameStart = idx;
    while (idx < len && /[A-Za-z0-9_.:-]/.test(attrSegment[idx])) idx++;
    const rawName = attrSegment.slice(nameStart, idx);
    if (!rawName) {
      return { ok: false, error: 'Malformed SVG attribute syntax.' };
    }
    const lowerName = rawName.toLowerCase();

    if (lowerName.startsWith('on')) {
      return { ok: false, error: `Unsafe event attribute "${rawName}" is not allowed.` };
    }

    while (idx < len && /\s/.test(attrSegment[idx])) idx++;
    let value = '';
    if (attrSegment[idx] === '=') {
      idx++;
      while (idx < len && /\s/.test(attrSegment[idx])) idx++;
      const quote = attrSegment[idx];
      if (quote === '"' || quote === "'") {
        idx++;
        const valStart = idx;
        const closeIdx = attrSegment.indexOf(quote, valStart);
        if (closeIdx === -1) {
          return { ok: false, error: 'Unterminated SVG attribute string.' };
        }
        value = attrSegment.slice(valStart, closeIdx);
        idx = closeIdx + 1;
      } else {
        const valStart = idx;
        while (idx < len && !/\s/.test(attrSegment[idx])) idx++;
        value = attrSegment.slice(valStart, idx);
      }
    }

    if (lowerName === 'href' || lowerName === 'xlink:href' || lowerName === 'src') {
      return { ok: false, error: `External reference attribute "${rawName}" is not allowed.` };
    }

    if (lowerName === 'xmlns' || lowerName.startsWith('xmlns:')) {
      const normalizedNs = value.trim();
      const allowedNs =
        normalizedNs === 'http://www.w3.org/2000/svg' ||
        normalizedNs === 'http://www.w3.org/1999/xlink' ||
        normalizedNs === 'http://www.w3.org/XML/1998/namespace';
      if (!allowedNs) {
        return { ok: false, error: `Unsupported XML namespace "${normalizedNs}" in "${rawName}".` };
      }
      if (lowerName === 'xmlns') {
        attrs.set('xmlns', normalizedNs);
      }
      continue;
    }

    if (hasUnsafeUriOrScript(value)) {
      return { ok: false, error: `Unsafe URI or script expression in attribute "${rawName}".` };
    }

    if (ALLOWED_ATTRS.has(lowerName)) {
      const canonical = CANONICAL_SVG_ATTRS[lowerName] ?? lowerName;
      attrs.set(canonical, value);
    }
  }

  return { ok: true, attrs };
}

/**
 * Validates and sanitizes an uploaded SVG file string strictly without DOM side effects.
 * Rejects scripts, event handlers, embedded HTML/foreignObject, DTDs, external URLs, and invalid structure.
 */
export function validateAndSanitizeSvg(
  rawInput: string,
  byteLength?: number
): SvgValidationResult {
  if (typeof rawInput !== 'string') {
    return { ok: false, error: 'Invalid SVG file content.' };
  }

  const sizeBytes =
    byteLength ??
    (typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(rawInput).byteLength
      : rawInput.length * 2);

  if (sizeBytes <= 0 || rawInput.trim().length === 0) {
    return { ok: false, error: 'SVG file is empty.' };
  }
  if (sizeBytes > MAX_SVG_FILE_BYTES) {
    return {
      ok: false,
      error: `SVG file exceeds the ${Math.round(MAX_SVG_FILE_BYTES / 1024)} KB limit.`,
    };
  }

  const stripped = rawInput
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  if (/<!(?:doctype|entity|element|attlist)/i.test(stripped)) {
    return { ok: false, error: 'SVG DOCTYPE and DTD declarations are rejected for security.' };
  }

  if (!/^<svg[\s>]/i.test(stripped)) {
    return { ok: false, error: 'File must contain a valid <svg> root element.' };
  }

  const tokenRe = /<(\/?)([A-Za-z][A-Za-z0-9_.:-]*)([^>]*)>|([^<]+)/g;
  const stack: string[] = [];
  const outParts: string[] = [];
  let nodeCount = 0;
  let rootCount = 0;
  let rootAttrs: Map<string, string> | null = null;
  let match: RegExpExecArray | null;
  let consumedUntil = 0;

  while ((match = tokenRe.exec(stripped)) !== null) {
    if (match.index !== consumedUntil) {
      return { ok: false, error: 'Malformed XML markup in SVG.' };
    }
    consumedUntil = tokenRe.lastIndex;

    const textNode = match[4];
    if (textNode !== undefined) {
      const currentParent = stack[stack.length - 1];
      if (!currentParent) {
        if (textNode.trim().length > 0) {
          return { ok: false, error: 'Unexpected text outside <svg> root.' };
        }
        continue;
      }
      if (currentParent === 'title' || currentParent === 'desc') {
        outParts.push(escapeXmlText(textNode));
      } else if (textNode.trim().length > 0) {
        // Ignore harmless whitespace inside graphic tags; reject unexpected inline text scripts
        outParts.push(escapeXmlText(textNode));
      }
      continue;
    }

    const isClose = match[1] === '/';
    const rawTag = match[2];
    const tagLocal = (rawTag.includes(':') ? rawTag.split(':')[1] : rawTag).toLowerCase();
    let attrPart = match[3] ?? '';
    const selfClosing = !isClose && attrPart.trimEnd().endsWith('/');
    if (selfClosing) {
      attrPart = attrPart.trimEnd().slice(0, -1);
    }

    if (FORBIDDEN_ELEMENTS.has(tagLocal)) {
      return { ok: false, error: `Unsafe SVG element <${rawTag}> is not allowed.` };
    }
    if (!ALLOWED_ELEMENTS.has(tagLocal)) {
      return { ok: false, error: `Unsupported SVG element <${rawTag}>.` };
    }

    const canonicalTag = CANONICAL_SVG_TAGS[tagLocal] ?? tagLocal;

    if (isClose) {
      const top = stack.pop();
      if (top !== tagLocal) {
        return { ok: false, error: 'Mismatched SVG closing tags.' };
      }
      outParts.push(`</${canonicalTag}>`);
      continue;
    }

    nodeCount++;
    if (nodeCount > MAX_SVG_NODES) {
      return { ok: false, error: `SVG exceeds maximum complexity (${MAX_SVG_NODES} elements).` };
    }

    if (stack.length === 0) {
      if (tagLocal !== 'svg') {
        return { ok: false, error: 'Root element must be <svg>.' };
      }
      rootCount++;
      if (rootCount > 1) {
        return { ok: false, error: 'Multiple root <svg> elements are not allowed.' };
      }
    }

    const parsedAttrs = parseTagAttributes(attrPart);
    if (!parsedAttrs.ok) return parsedAttrs;

    if (stack.length === 0) {
      rootAttrs = parsedAttrs.attrs;
      rootAttrs.set('xmlns', 'http://www.w3.org/2000/svg');
      // Compute clean viewBox below and emit normalized root later via placeholder index
      outParts.push('__SVG_ROOT_OPEN__');
    } else {
      const attrStr = Array.from(parsedAttrs.attrs.entries())
        .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
        .join('');
      outParts.push(`<${canonicalTag}${attrStr}${selfClosing ? ' /' : ''}>`);
    }

    if (!selfClosing) {
      stack.push(tagLocal);
    }
  }

  if (consumedUntil !== stripped.length || stack.length !== 0 || !rootAttrs) {
    return { ok: false, error: 'Malformed or unclosed SVG document.' };
  }

  const vb = parseViewBox(rootAttrs.get('viewBox'));
  const explicitW = parseLengthNumber(rootAttrs.get('width'));
  const explicitH = parseLengthNumber(rootAttrs.get('height'));

  const viewBoxMinX = vb ? vb.minX : 0;
  const viewBoxMinY = vb ? vb.minY : 0;
  const viewBoxWidth = vb ? vb.width : explicitW ?? 100;
  const viewBoxHeight = vb ? vb.height : explicitH ?? 100;
  const aspect = Math.max(0.2, Math.min(5.0, viewBoxWidth / viewBoxHeight));

  rootAttrs.set('viewBox', `${viewBoxMinX} ${viewBoxMinY} ${viewBoxWidth} ${viewBoxHeight}`);
  rootAttrs.delete('width');
  rootAttrs.delete('height');
  if (!rootAttrs.has('preserveAspectRatio')) {
    rootAttrs.set('preserveAspectRatio', 'xMidYMid meet');
  }

  const rootAttrStr = Array.from(rootAttrs.entries())
    .map(([k, v]) => ` ${k}="${escapeXmlAttr(v)}"`)
    .join('');

  const svgMarkup = outParts
    .map((part) => (part === '__SVG_ROOT_OPEN__' ? `<svg${rootAttrStr}>` : part))
    .join('');

  return {
    ok: true,
    svgMarkup,
    viewBoxMinX,
    viewBoxMinY,
    viewBoxWidth,
    viewBoxHeight,
    aspect,
  };
}

/**
 * Applies user-selected fill, stroke, and stroke-width cleanly onto an already-sanitized SVG
 * root element (while respecting explicit `fill="none"` sub-paths on stroke-only shapes cleanly).
 */
export function buildStyledSvgMarkup(
  baseSanitizedSvg: string,
  options: {
    fillColor: string | null;
    strokeColor: string | null;
    strokeWidthRatio?: number;
  }
): string {
  const fillVal = options.fillColor ?? 'none';
  const strokeVal = options.strokeColor ?? 'none';
  const strokeW =
    options.strokeWidthRatio !== undefined && Number.isFinite(options.strokeWidthRatio)
      ? Math.max(0, options.strokeWidthRatio).toFixed(2)
      : undefined;

  return baseSanitizedSvg.replace(/^<svg\b([^>]*)>/i, (_full, attrs: string) => {
    let cleaned = attrs
      .replace(/\s+fill="[^"]*"/gi, '')
      .replace(/\s+stroke="[^"]*"/gi, '')
      .replace(/\s+stroke-width="[^"]*"/gi, '');
    cleaned += ` fill="${escapeXmlAttr(fillVal)}"`;
    cleaned += ` stroke="${escapeXmlAttr(strokeVal)}"`;
    if (strokeW !== undefined) {
      cleaned += ` stroke-width="${strokeW}" stroke-linejoin="round" stroke-linecap="round"`;
    }
    return `<svg${cleaned}>`;
  });
}
