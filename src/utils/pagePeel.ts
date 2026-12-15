export interface Vec2 {
  x: number;
  y: number;
}

export type PeelDirection = 'next' | 'prev';

export interface FoldPolygonResult {
  progress: number;
  frontPoly: Vec2[];
  backPoly: Vec2[];
  revealedPoly: Vec2[];
  foldLineStart: Vec2;
  foldLineEnd: Vec2;
  /** Unit normal pointing from spine side toward turned/revealed side */
  foldNormal: Vec2;
  /** Fold line position on canvas for shadow/highlight gradients */
  foldAnchor: Vec2;
}

export function reflectPointAcrossLine(p: Vec2, linePt: Vec2, unitNormal: Vec2): Vec2 {
  const dx = p.x - linePt.x;
  const dy = p.y - linePt.y;
  const dist = dx * unitNormal.x + dy * unitNormal.y;
  return {
    x: p.x - 2 * dist * unitNormal.x,
    y: p.y - 2 * dist * unitNormal.y,
  };
}

/**
 * Clips a convex polygon against half-plane `(p - linePt) . normal <= 0` (when keepNegative = true)
 * or `>= 0` (when keepNegative = false).
 */
export function clipConvexPolygonHalfPlane(
  poly: ReadonlyArray<Vec2>,
  linePt: Vec2,
  unitNormal: Vec2,
  keepNegative: boolean
): Vec2[] {
  if (poly.length === 0) return [];
  const sign = keepNegative ? -1 : 1;
  const side = (p: Vec2) =>
    ((p.x - linePt.x) * unitNormal.x + (p.y - linePt.y) * unitNormal.y) * sign;

  const out: Vec2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const nxt = poly[(i + 1) % poly.length];
    const sCur = side(cur);
    const sNxt = side(nxt);
    const inCur = sCur >= -1e-6;
    const inNxt = sNxt >= -1e-6;

    if (inCur && inNxt) {
      out.push(nxt);
    } else if (inCur && !inNxt) {
      const t = sCur / (sCur - sNxt || 1);
      out.push({
        x: cur.x + (nxt.x - cur.x) * t,
        y: cur.y + (nxt.y - cur.y) * t,
      });
    } else if (!inCur && inNxt) {
      const t = sCur / (sCur - sNxt || 1);
      out.push({
        x: cur.x + (nxt.x - cur.x) * t,
        y: cur.y + (nxt.y - cur.y) * t,
      });
      out.push(nxt);
    }
  }
  return out;
}

/**
 * Computes pure 2D flat-diagonal-fold geometry for a single-page turn:
 * - For `direction === 'next'`: folds top/bottom right corner/edge leftward with spine constraint on `x = 0`.
 * - For `direction === 'prev'`: mirrors the fold in cleanly from left-to-right across the sheet.
 */
export function computeFoldGeometry(
  pageW: number,
  pageH: number,
  rawProgress: number,
  dragYRatio: number,
  direction: PeelDirection
): FoldPolygonResult {
  const p = Math.max(0, Math.min(1, rawProgress));
  const pageRect: Vec2[] = [
    { x: 0, y: 0 },
    { x: pageW, y: 0 },
    { x: pageW, y: pageH },
    { x: 0, y: pageH },
  ];

  // Clamp diagonal tilt angle smoothly so corner drag feels tactile while edge drag sweeps clean
  const normalizedY = Math.max(0.15, Math.min(0.95, dragYRatio));
  const tiltFactor = (normalizedY - 0.5) * 0.42;

  if (direction === 'next') {
    if (p <= 0.001) {
      return {
        progress: 0,
        frontPoly: pageRect,
        backPoly: [],
        revealedPoly: [],
        foldLineStart: { x: pageW, y: 0 },
        foldLineEnd: { x: pageW, y: pageH },
        foldNormal: { x: 1, y: 0 },
        foldAnchor: { x: pageW, y: pageH / 2 },
      };
    }

    const corner: Vec2 = { x: pageW, y: pageH };
    // Spine-constrained fold tip sweeps from (W, H) across to (-W, H * (1 - tilt*0.5))
    const targetX = pageW * (1 - 2 * p);
    const liftY = Math.sin(p * Math.PI) * pageH * (0.14 + Math.abs(tiltFactor) * 0.35);
    const tip: Vec2 = {
      x: targetX,
      y: Math.max(0.15 * pageH, pageH - liftY),
    };

    const vx = corner.x - tip.x;
    const vy = corner.y - tip.y;
    const len = Math.hypot(vx, vy) || 1;
    const normal: Vec2 = { x: vx / len, y: vy / len };
    const mid: Vec2 = { x: (corner.x + tip.x) / 2, y: (corner.y + tip.y) / 2 };

    // Keep fold anchor inside left spine (`x >= 0`) at high progress so sheet doesn't vanish abruptly before p=1
    if (p >= 0.999) {
      return {
        progress: 1,
        frontPoly: [],
        backPoly: [],
        revealedPoly: pageRect,
        foldLineStart: { x: 0, y: 0 },
        foldLineEnd: { x: 0, y: pageH },
        foldNormal: { x: 1, y: 0 },
        foldAnchor: { x: 0, y: pageH / 2 },
      };
    }

    const frontPoly = clipConvexPolygonHalfPlane(pageRect, mid, normal, true);
    const revealedPoly = clipConvexPolygonHalfPlane(pageRect, mid, normal, false);
    const backRaw = revealedPoly.map((pt) => reflectPointAcrossLine(pt, mid, normal));

    const dirX = -normal.y;
    const dirY = normal.x;
    const span = Math.max(pageW, pageH) * 2;
    return {
      progress: p,
      frontPoly,
      backPoly: backRaw,
      revealedPoly,
      foldLineStart: { x: mid.x - dirX * span, y: mid.y - dirY * span },
      foldLineEnd: { x: mid.x + dirX * span, y: mid.y + dirY * span },
      foldNormal: normal,
      foldAnchor: mid,
    };
  }

  // Backward ('prev'): incoming previous page enters cleanly from left spine edge x = 0 toward right x = W
  // Caller supplies topSource = incoming previous page, underSource = receding current page.
  const inv = 1 - p;
  if (p >= 0.999) {
    return {
      progress: 1,
      frontPoly: pageRect,
      backPoly: [],
      revealedPoly: [],
      foldLineStart: { x: pageW, y: 0 },
      foldLineEnd: { x: pageW, y: pageH },
      foldNormal: { x: 1, y: 0 },
      foldAnchor: { x: pageW, y: pageH / 2 },
    };
  }
  if (p <= 0.001) {
    return {
      progress: 0,
      frontPoly: [],
      backPoly: [],
      revealedPoly: pageRect,
      foldLineStart: { x: 0, y: 0 },
      foldLineEnd: { x: 0, y: pageH },
      foldNormal: { x: 1, y: 0 },
      foldAnchor: { x: 0, y: pageH / 2 },
    };
  }

  const corner: Vec2 = { x: pageW, y: pageH };
  const tipX = pageW * (1 - 2 * inv);
  const liftY = Math.sin(inv * Math.PI) * pageH * (0.14 + Math.abs(tiltFactor) * 0.35);
  const tip: Vec2 = { x: tipX, y: Math.max(0.15 * pageH, pageH - liftY) };
  const vx = corner.x - tip.x;
  const vy = corner.y - tip.y;
  const len = Math.hypot(vx, vy) || 1;
  const normal: Vec2 = { x: vx / len, y: vy / len };
  const mid: Vec2 = { x: (corner.x + tip.x) / 2, y: (corner.y + tip.y) / 2 };

  const frontPoly = clipConvexPolygonHalfPlane(pageRect, mid, normal, true);
  const revealedPoly = clipConvexPolygonHalfPlane(pageRect, mid, normal, false);
  const backRaw = revealedPoly.map((pt) => reflectPointAcrossLine(pt, mid, normal));
  const dirX = -normal.y;
  const dirY = normal.x;
  const span = Math.max(pageW, pageH) * 2;

  return {
    progress: p,
    frontPoly,
    backPoly: backRaw,
    revealedPoly,
    foldLineStart: { x: mid.x - dirX * span, y: mid.y - dirY * span },
    foldLineEnd: { x: mid.x + dirX * span, y: mid.y + dirY * span },
    foldNormal: normal,
    foldAnchor: mid,
  };
}

export function shouldCompletePeelRelease(progress: number): boolean {
  return progress >= 0.5;
}

export function easeOutQuart(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 4);
}

function tracePoly(ctx: CanvasRenderingContext2D, pts: ReadonlyArray<Vec2>): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();
}

export interface RenderPeelFrameParams {
  ctx: CanvasRenderingContext2D;
  displayW: number;
  displayH: number;
  topSource: HTMLCanvasElement | null;
  underSource: HTMLCanvasElement | null;
  fold: FoldPolygonResult;
}

/**
 * Draws one crisp 2D canvas frame of a diagonal page curl with:
 * - underneath revealed page + soft moving cast shadow,
 * - remaining upper page clipped cleanly,
 * - white back-of-page curl polygon with curved shading gradient & highlight ridge.
 */
function drawContainedPage(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement | null,
  displayW: number,
  displayH: number
): void {
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, displayW, displayH);
  if (!source || source.width <= 0 || source.height <= 0) return;

  const srcAspect = source.width / source.height;
  const dstAspect = displayW / Math.max(1, displayH);
  if (Math.abs(srcAspect - dstAspect) < 0.01) {
    ctx.drawImage(source, 0, 0, displayW, displayH);
    return;
  }

  const fit = Math.min(displayW / source.width, displayH / source.height);
  const drawW = source.width * fit;
  const drawH = source.height * fit;
  const dx = (displayW - drawW) / 2;
  const dy = (displayH - drawH) / 2;
  ctx.drawImage(source, dx, dy, drawW, drawH);
}

export function renderPeelFrame({
  ctx,
  displayW,
  displayH,
  topSource,
  underSource,
  fold,
}: RenderPeelFrameParams): void {
  ctx.clearRect(0, 0, displayW, displayH);

  // 1. Base / revealed page underneath
  drawContainedPage(ctx, underSource, displayW, displayH);

  // 2. Soft moving cast shadow on the revealed page along the fold normal
  if (fold.revealedPoly.length >= 3) {
    ctx.save();
    tracePoly(ctx, fold.revealedPoly);
    ctx.clip();

    const shadowDepth = Math.min(displayW, displayH) * 0.16;
    const grad = ctx.createLinearGradient(
      fold.foldAnchor.x,
      fold.foldAnchor.y,
      fold.foldAnchor.x + fold.foldNormal.x * shadowDepth,
      fold.foldAnchor.y + fold.foldNormal.y * shadowDepth
    );
    const strength = 0.28 * Math.sin(Math.min(1, Math.max(0.05, fold.progress)) * Math.PI);
    grad.addColorStop(0, `rgba(18, 12, 8, ${strength.toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(18, 12, 8, ${(strength * 0.35).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(18, 12, 8, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, displayW, displayH);
    ctx.restore();
  }

  // 3. Remaining unpeeled front page on spine side
  if (fold.frontPoly.length >= 3) {
    ctx.save();
    tracePoly(ctx, fold.frontPoly);
    ctx.clip();
    drawContainedPage(ctx, topSource, displayW, displayH);

    // Subtle inward spine crease darkening on front side near fold
    const frontCrease = Math.min(displayW, displayH) * 0.04;
    const fg = ctx.createLinearGradient(
      fold.foldAnchor.x - fold.foldNormal.x * frontCrease,
      fold.foldAnchor.y - fold.foldNormal.y * frontCrease,
      fold.foldAnchor.x,
      fold.foldAnchor.y
    );
    fg.addColorStop(0, 'rgba(0,0,0,0)');
    fg.addColorStop(1, 'rgba(20, 14, 8, 0.12)');
    ctx.fillStyle = fg;
    ctx.fillRect(0, 0, displayW, displayH);
    ctx.restore();
  }

  // 4. White back of turning page with curved paper shading & ridge highlight
  if (fold.backPoly.length >= 3) {
    ctx.save();
    // Outer drop shadow behind lifted flap
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetX = -fold.foldNormal.x * 6;
    ctx.shadowOffsetY = -fold.foldNormal.y * 6;

    tracePoly(ctx, fold.backPoly);
    ctx.fillStyle = '#F7F4EC';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();

    // Curved specular/shading band along fold normal on the back paper
    const curlBand = Math.min(displayW, displayH) * 0.18;
    const bg = ctx.createLinearGradient(
      fold.foldAnchor.x,
      fold.foldAnchor.y,
      fold.foldAnchor.x - fold.foldNormal.x * curlBand,
      fold.foldAnchor.y - fold.foldNormal.y * curlBand
    );
    bg.addColorStop(0, 'rgba(35, 25, 16, 0.22)');
    bg.addColorStop(0.18, 'rgba(255, 255, 255, 0.65)');
    bg.addColorStop(0.5, 'rgba(235, 228, 214, 0.28)');
    bg.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, displayW, displayH);

    // Subtle edge stroke along the turned paper back
    ctx.strokeStyle = 'rgba(43, 33, 24, 0.16)';
    ctx.lineWidth = 1;
    tracePoly(ctx, fold.backPoly);
    ctx.stroke();
    ctx.restore();
  }
}
