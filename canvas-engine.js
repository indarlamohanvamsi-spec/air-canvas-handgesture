/**
 * AirCanvas AI — Vector-Backed Drawing Engine & Shape Beautifier
 * Stores strokes as vector primitives for lossless undo/redo, crisp DPR rendering,
 * high-contrast OCR preprocessing, and geometric shape auto-snapping.
 */

export class CanvasEngine {
  constructor(inkCanvas, overlayCanvas) {
    this.inkCanvas = inkCanvas;
    this.inkCtx = inkCanvas.getContext('2d');
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas.getContext('2d');

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;

    this.strokes = [];
    this.redoStack = [];
    this.activeStroke = null;
    this.laserPoints = [];

    this.glowEnabled = true;
    this.autoShape = false;
    this.surfaceMode = 'dark';
    this.onChange = null;

    this.resize();
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    for (const c of [this.inkCanvas, this.overlayCanvas]) {
      c.width = Math.floor(this.width * this.dpr);
      c.height = Math.floor(this.height * this.dpr);
      c.style.width = `${this.width}px`;
      c.style.height = `${this.height}px`;
    }

    this.inkCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.overlayCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.redrawAll();
  }

  getStrokeCount() {
    return this.strokes.filter((s) => s.tool !== 'eraser').length;
  }

  hasInk() {
    return this.strokes.some((s) => s.tool !== 'eraser');
  }

  canUndo() {
    return this.strokes.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  beginStroke({ x, y, color, size, tool = 'pen' }) {
    if (tool === 'laser') {
      this.addLaserPoint(x, y);
      return;
    }

    this.activeStroke = {
      id: Date.now() + Math.random(),
      tool,
      color,
      size: tool === 'eraser' ? Math.max(size * 4.2, 26) : size,
      glow: tool === 'pen' ? this.glowEnabled : false,
      points: [{ x, y }],
      shape: null,
    };

    this.redoStack = [];
    this.renderLiveSegment();
  }

  appendPoint(x, y, tool = 'pen') {
    if (tool === 'laser') {
      this.addLaserPoint(x, y);
      return;
    }
    if (!this.activeStroke) return;

    const pts = this.activeStroke.points;
    const last = pts[pts.length - 1];
    const dist = Math.hypot(x - last.x, y - last.y);
    if (dist < 1.5) return;

    pts.push({ x, y });
    this.redrawAll();
  }

  endStroke() {
    if (!this.activeStroke) return null;

    const stroke = this.activeStroke;
    this.activeStroke = null;

    if (stroke.tool === 'pen' && this.autoShape && stroke.points.length >= 6) {
      const detected = detectShape(stroke.points);
      if (detected) {
        stroke.shape = detected;
      }
    }

    this.strokes.push(stroke);
    this.redrawAll();
    this._emitChange();
    return stroke.shape ? stroke.shape.type : null;
  }

  addLaserPoint(x, y) {
    this.laserPoints.push({ x, y, t: performance.now() });
  }

  undo() {
    if (this.strokes.length === 0) return false;
    this.redoStack.push(this.strokes.pop());
    this.redrawAll();
    this._emitChange();
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.strokes.push(this.redoStack.pop());
    this.redrawAll();
    this._emitChange();
    return true;
  }

  clear() {
    if (this.strokes.length === 0 && !this.activeStroke) return false;
    this.activeStroke = null;
    this.strokes = [];
    this.redoStack = [];
    this.redrawAll();
    this._emitChange();
    return true;
  }

  beautifyAll() {
    let converted = 0;
    for (const s of this.strokes) {
      if (s.tool === 'pen' && !s.shape && s.points.length >= 6) {
        const detected = detectShape(s.points);
        if (detected) {
          s.shape = detected;
          converted++;
        }
      }
    }
    if (converted > 0) {
      this.redrawAll();
      this._emitChange();
    }
    return converted;
  }

  renderLiveSegment() {
    this.redrawAll();
  }

  redrawAll() {
    const ctx = this.inkCtx;
    ctx.clearRect(0, 0, this.width, this.height);

    for (const stroke of this.strokes) {
      this._drawStroke(ctx, stroke);
    }
    if (this.activeStroke) {
      this._drawStroke(ctx, this.activeStroke);
    }
  }

  _drawStroke(ctx, stroke) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (stroke.tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.fillStyle = 'rgba(0,0,0,1)';
      ctx.lineWidth = stroke.size;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      if (stroke.glow && this.surfaceMode !== 'white') {
        ctx.shadowColor = stroke.color;
        ctx.shadowBlur = Math.max(8, stroke.size * 1.9);
      }
    }

    if (stroke.shape) {
      this._drawShape(ctx, stroke.shape);
      ctx.restore();
      return;
    }

    const pts = stroke.points;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, stroke.size / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) * 0.5;
      const my = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
  }

  _drawShape(ctx, shape) {
    ctx.beginPath();
    if (shape.type === 'line') {
      ctx.moveTo(shape.x1, shape.y1);
      ctx.lineTo(shape.x2, shape.y2);
      ctx.stroke();
    } else if (shape.type === 'circle') {
      ctx.ellipse(shape.cx, shape.cy, shape.rx, shape.ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (shape.type === 'rect') {
      ctx.rect(shape.x, shape.y, shape.w, shape.h);
      ctx.stroke();
    } else if (shape.type === 'triangle') {
      const [p1, p2, p3] = shape.vertices;
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.closePath();
      ctx.stroke();
    }
  }

  /**
   * Renders transient overlays: laser trail, hand cursor, hold-progress ring,
   * and optional MediaPipe hand skeleton.
   */
  renderOverlay({ pointer = null, landmarks = null, showSkeleton = true, holdProgress = 0, holdColor = '#fb7185' } = {}) {
    const ctx = this.overlayCtx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Laser pointer decaying trail
    const now = performance.now();
    this.laserPoints = this.laserPoints.filter((p) => now - p.t < 420);
    if (this.laserPoints.length > 1) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < this.laserPoints.length; i++) {
        const a = this.laserPoints[i - 1];
        const b = this.laserPoints[i];
        const life = 1 - (now - b.t) / 420;
        ctx.strokeStyle = `rgba(251, 113, 133, ${Math.max(0, life * 0.95)})`;
        ctx.lineWidth = Math.max(1.5, life * 8);
        ctx.shadowColor = '#fb7185';
        ctx.shadowBlur = 14 * life;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // MediaPipe hand skeleton
    if (landmarks && showSkeleton) {
      this._drawHandSkeleton(ctx, landmarks);
    }

    // Active cursor ring
    if (pointer) {
      const { x, y, mode = 'idle', size = 10, color = '#22d3ee' } = pointer;
      ctx.save();
      if (mode === 'erase') {
        const r = Math.max(size * 2.1, 14);
        ctx.strokeStyle = '#fbbf24';
        ctx.fillStyle = 'rgba(251, 191, 36, 0.14)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        const r = mode === 'draw' ? Math.max(size / 2 + 4, 8) : 12;
        const modeColors = {
          hover: '#818cf8',
          clear: '#fb7185',
          recognize: '#34d399',
          undo: '#38bdf8',
          redo: '#a78bfa',
          laser: '#f472b6',
          theme: '#fb923c',
        };
        ctx.strokeStyle = modeColors[mode] || color;
        ctx.lineWidth = mode === 'draw' ? 2.5 : 2;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath();
        ctx.arc(x, y, mode === 'draw' ? 3.5 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Hold-progress ring for Fist (Clear) or Thumbs-Up (Recognize)
      if (holdProgress > 0.02) {
        ctx.setLineDash([]);
        ctx.strokeStyle = holdColor;
        ctx.lineWidth = 4;
        ctx.shadowColor = holdColor;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(x, y, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(holdProgress, 1));
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawHandSkeleton(ctx, lm) {
    const connections = [
      [0, 1], [1, 2], [2, 3], [3, 4],
      [0, 5], [5, 6], [6, 7], [7, 8],
      [5, 9], [9, 10], [10, 11], [11, 12],
      [9, 13], [13, 14], [14, 15], [15, 16],
      [13, 17], [17, 18], [18, 19], [19, 20],
      [0, 17],
    ];

    ctx.save();
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.38)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (const [a, b] of connections) {
      const pa = lm[a];
      const pb = lm[b];
      ctx.moveTo((1 - pa.x) * this.width, pa.y * this.height);
      ctx.lineTo((1 - pb.x) * this.width, pb.y * this.height);
    }
    ctx.stroke();

    for (let i = 0; i < lm.length; i++) {
      const p = lm[i];
      const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
      ctx.fillStyle = i === 8 ? '#22d3ee' : isTip ? '#818cf8' : 'rgba(241, 245, 249, 0.65)';
      ctx.beginPath();
      ctx.arc((1 - p.x) * this.width, p.y * this.height, i === 8 ? 5 : isTip ? 3.5 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Produces a clean PNG data URL with background matching current surface mode.
   */
  exportPNG() {
    const out = document.createElement('canvas');
    out.width = Math.floor(this.width * this.dpr);
    out.height = Math.floor(this.height * this.dpr);
    const ctx = out.getContext('2d');
    ctx.fillStyle = this.surfaceMode === 'white' ? '#f8fafc' : '#0b0f17';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(this.inkCanvas, 0, 0);
    return out.toDataURL('image/png');
  }

  /**
   * Produces a tightly cropped, high-contrast black-ink-on-white-paper canvas
   * specifically tuned for optimal OCR / Gemini Vision accuracy.
   */
  getOCRDataURL() {
    const w = this.inkCanvas.width;
    const h = this.inkCanvas.height;
    const srcCtx = this.inkCanvas.getContext('2d');
    const imgData = srcCtx.getImageData(0, 0, w, h).data;

    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;
    let found = false;

    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const alpha = imgData[(y * w + x) * 4 + 3];
        if (alpha > 20) {
          found = true;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (!found) return null;

    const pad = Math.round(44 * this.dpr);
    const cropX = Math.max(0, minX - pad);
    const cropY = Math.max(0, minY - pad);
    const cropW = Math.min(w - cropX, maxX - minX + pad * 2);
    const cropH = Math.min(h - cropY, maxY - minY + pad * 2);

    // Upscale small handwriting for sharper OCR recognition
    const scale = Math.min(2.5, Math.max(1, 900 / Math.max(cropW, cropH)));
    const out = document.createElement('canvas');
    out.width = Math.max(120, Math.round(cropW * scale));
    out.height = Math.max(120, Math.round(cropH * scale));
    const octx = out.getContext('2d');

    octx.fillStyle = '#ffffff';
    octx.fillRect(0, 0, out.width, out.height);

    // Render strokes cleanly in bold solid black with no glow/blur
    const sctxCanvas = document.createElement('canvas');
    sctxCanvas.width = w;
    sctxCanvas.height = h;
    const sctx = sctxCanvas.getContext('2d');
    sctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    for (const stroke of this.strokes) {
      sctx.save();
      sctx.lineCap = 'round';
      sctx.lineJoin = 'round';
      if (stroke.tool === 'eraser') {
        sctx.globalCompositeOperation = 'destination-out';
        sctx.strokeStyle = '#000';
        sctx.fillStyle = '#000';
        sctx.lineWidth = stroke.size;
      } else {
        sctx.globalCompositeOperation = 'source-over';
        sctx.strokeStyle = '#000000';
        sctx.fillStyle = '#000000';
        sctx.lineWidth = Math.max(stroke.size * 1.15, 5);
      }

      if (stroke.shape) {
        this._drawShape(sctx, stroke.shape);
      } else if (stroke.points.length === 1) {
        sctx.beginPath();
        sctx.arc(stroke.points[0].x, stroke.points[0].y, Math.max(stroke.size * 0.6, 3), 0, Math.PI * 2);
        sctx.fill();
      } else {
        sctx.beginPath();
        sctx.moveTo(stroke.points[0].x, stroke.points[0].y);
        for (let i = 1; i < stroke.points.length - 1; i++) {
          const mx = (stroke.points[i].x + stroke.points[i + 1].x) * 0.5;
          const my = (stroke.points[i].y + stroke.points[i + 1].y) * 0.5;
          sctx.quadraticCurveTo(stroke.points[i].x, stroke.points[i].y, mx, my);
        }
        const last = stroke.points[stroke.points.length - 1];
        sctx.lineTo(last.x, last.y);
        sctx.stroke();
      }
      sctx.restore();
    }

    octx.drawImage(sctxCanvas, cropX, cropY, cropW, cropH, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }

  _emitChange() {
    if (typeof this.onChange === 'function') this.onChange();
  }
}

/* ------------------------------------------------------------------ */
/* Lightweight Geometric Shape Recognizer (no external deps)          */
/* ------------------------------------------------------------------ */

function detectShape(points) {
  if (points.length < 6) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let pathLen = 0;

  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) {
      pathLen += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
    }
  }

  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  if (diag < 38 || pathLen < 38) return null;

  const first = points[0];
  const last = points[points.length - 1];
  const endDist = Math.hypot(last.x - first.x, last.y - first.y);

  // 1. Straight Line: path length nearly equals endpoint distance
  if (endDist / pathLen > 0.91) {
    return { type: 'line', x1: first.x, y1: first.y, x2: last.x, y2: last.y };
  }

  // Closed shape candidate
  const isClosed = endDist < diag * 0.34;
  if (!isClosed) return null;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const rx = Math.max(w * 0.5, 8);
  const ry = Math.max(h * 0.5, 8);

  // 2. Circle / Ellipse: normalized radius variance is low
  let errSum = 0;
  for (const p of points) {
    const nr = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry);
    errSum += Math.abs(nr - 1);
  }
  const ellipseErr = errSum / points.length;
  if (ellipseErr < 0.145) {
    const ratio = rx / ry;
    if (ratio > 0.78 && ratio < 1.28) {
      const r = (rx + ry) * 0.5;
      return { type: 'circle', cx, cy, rx: r, ry: r };
    }
    return { type: 'circle', cx, cy, rx, ry };
  }

  // 3. Simplify polyline to count corners for triangle / rectangle
  const simplified = rdpSimplify(points, diag * 0.09);
  const corners = simplified.slice(0, -1); // remove closing duplicate

  if (corners.length === 3) {
    return { type: 'triangle', vertices: corners };
  }

  if (corners.length === 4 || corners.length === 5) {
    // Check bounding-box hug score for rectangle
    let boxErr = 0;
    for (const p of points) {
      const d = Math.min(
        Math.abs(p.x - minX),
        Math.abs(p.x - maxX),
        Math.abs(p.y - minY),
        Math.abs(p.y - maxY)
      );
      boxErr += d;
    }
    if (boxErr / points.length < diag * 0.075) {
      return { type: 'rect', x: minX, y: minY, w, h };
    }
  }

  return null;
}

function rdpSimplify(pts, epsilon) {
  if (pts.length <= 2) return pts;
  const first = pts[0];
  const last = pts[pts.length - 1];
  let maxDist = 0;
  let index = 0;

  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(pts[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = rdpSimplify(pts.slice(0, index + 1), epsilon);
    const right = rdpSimplify(pts.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

function pointToSegmentDist(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
