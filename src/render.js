import { S } from './state.js';
import { renderDoc } from './doc.js';
import { maskEdges } from './ops.js';
import { transformHandles } from './transform.js';

let viewCanvas, overlayCanvas, viewCtx, ovCtx, dpr = 1, pattern = null;
let edgesCache = null;

export function initRenderer() {
  viewCanvas = document.getElementById('view');
  overlayCanvas = document.getElementById('overlay');
  viewCtx = viewCanvas.getContext('2d');
  ovCtx = overlayCanvas.getContext('2d');

  const stage = document.getElementById('stage');
  new ResizeObserver(() => {
    resize();
    S.dirty = true;
  }).observe(stage);

  viewCanvas.addEventListener('wheel', onWheel, { passive: false });
  resize();
  loop();
}

export function getViewCanvas() {
  return viewCanvas;
}

function resize() {
  const stage = document.getElementById('stage');
  dpr = window.devicePixelRatio || 1;
  for (const c of [viewCanvas, overlayCanvas]) {
    c.width = Math.max(1, Math.round(stage.clientWidth * dpr));
    c.height = Math.max(1, Math.round(stage.clientHeight * dpr));
  }
}

export function stageSize() {
  return { w: viewCanvas.clientWidth, h: viewCanvas.clientHeight };
}

export function fitView(center = true) {
  if (!S.doc) return;
  const { w, h } = stageSize();
  const pad = 48;
  const zoom = Math.min((w - pad * 2) / S.doc.width, (h - pad * 2) / S.doc.height);
  S.view.zoom = Math.max(0.02, Math.min(zoom, 8));
  if (center) {
    S.view.x = (w - S.doc.width * S.view.zoom) / 2;
    S.view.y = (h - S.doc.height * S.view.zoom) / 2;
  }
  S.dirty = true;
}

export function zoomAt(factor, sx, sy) {
  const before = screenToDoc(sx, sy);
  S.view.zoom = Math.max(0.02, Math.min(32, S.view.zoom * factor));
  const after = screenToDoc(sx, sy);
  S.view.x += (after.x - before.x) * S.view.zoom;
  S.view.y += (after.y - before.y) * S.view.zoom;
  S.dirty = true;
}

export function screenToDoc(sx, sy) {
  return { x: (sx - S.view.x) / S.view.zoom, y: (sy - S.view.y) / S.view.zoom };
}

export function docToScreen(x, y) {
  return { x: S.view.x + x * S.view.zoom, y: S.view.y + y * S.view.zoom };
}

function onWheel(e) {
  if (!S.doc) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) {
    zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.offsetX, e.offsetY);
  } else {
    S.view.x -= e.deltaX;
    S.view.y -= e.deltaY;
    S.dirty = true;
  }
}

function checker() {
  if (pattern) return pattern;
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2a2d34';
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = '#22252b';
  ctx.fillRect(0, 0, 8, 8);
  ctx.fillRect(8, 8, 8, 8);
  pattern = viewCtx.createPattern(c, 'repeat');
  return pattern;
}

function loop() {
  requestAnimationFrame(loop);
  if (S.dirty) drawView();
  if (S.selection || S.crop || S.stroke || S.tmpPath || S.marquee) drawOverlay();
}

export function draw() {
  drawView();
  drawOverlay();
}

export function drawView() {
  S.dirty = false;
  const { w, h } = stageSize();
  viewCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  viewCtx.clearRect(0, 0, w, h);
  viewCtx.fillStyle = '#0f1115';
  viewCtx.fillRect(0, 0, w, h);

  if (!S.doc) {
    viewCtx.fillStyle = '#5b6274';
    viewCtx.font = '13px system-ui, sans-serif';
    viewCtx.textAlign = 'center';
    viewCtx.fillText('Abre una imagen (Ctrl+O) o crea un documento (Ctrl+N)', w / 2, h / 2);
    return;
  }

  const composite = renderDoc(S.doc);
  const { zoom } = S.view;
  const dw = S.doc.width * zoom, dh = S.doc.height * zoom;

  viewCtx.save();
  viewCtx.translate(S.view.x, S.view.y);
  viewCtx.scale(zoom, zoom);
  viewCtx.fillStyle = checker();
  viewCtx.fillRect(0, 0, S.doc.width, S.doc.height);
  viewCtx.restore();

  viewCtx.save();
  viewCtx.imageSmoothingEnabled = zoom < 1;
  viewCtx.imageSmoothingQuality = 'high';
  viewCtx.drawImage(composite, S.view.x, S.view.y, dw, dh);
  viewCtx.restore();

  viewCtx.strokeStyle = 'rgba(255,255,255,.14)';
  viewCtx.lineWidth = 1;
  viewCtx.strokeRect(S.view.x - 0.5, S.view.y - 0.5, dw + 1, dh + 1);

  const zoomLabel = document.getElementById('stat-zoom');
  if (zoomLabel) zoomLabel.textContent = Math.round(zoom * 100) + '%';
}

function drawOverlay() {
  const { w, h } = stageSize();
  ovCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ovCtx.clearRect(0, 0, w, h);
  if (!S.doc) return;

  if (S.selection) {
    const path = antsPath();
    if (path) {
      ovCtx.save();
      ovCtx.translate(S.view.x, S.view.y);
      ovCtx.scale(S.view.zoom, S.view.zoom);
      const unit = 1 / S.view.zoom;
      ovCtx.lineWidth = unit;
      ovCtx.setLineDash([4 * unit, 4 * unit]);
      ovCtx.strokeStyle = 'rgba(0,0,0,.85)';
      ovCtx.lineDashOffset = -(performance.now() / 60);
      ovCtx.stroke(path);
      ovCtx.lineDashOffset += 4 * unit;
      ovCtx.strokeStyle = 'rgba(255,255,255,.95)';
      ovCtx.stroke(path);
      ovCtx.restore();
    }
  }

  if (S.selection || S.marquee) {
    const r = S.marquee;
    if (r && r.w > 0 && r.h > 0) {
      const x = S.view.x + r.x * S.view.zoom;
      const y = S.view.y + r.y * S.view.zoom;
      ovCtx.save();
      ovCtx.setLineDash([5, 4]);
      ovCtx.strokeStyle = '#fff';
      ovCtx.lineWidth = 1;
      ovCtx.strokeRect(x + 0.5, y + 0.5, r.w * S.view.zoom, r.h * S.view.zoom);
      ovCtx.restore();
    }
  }

  if (S.crop) {
    const r = S.crop;
    const x = S.view.x + r.x * S.view.zoom;
    const y = S.view.y + r.y * S.view.zoom;
    const cw = r.w * S.view.zoom;
    const ch = r.h * S.view.zoom;
    ovCtx.save();
    ovCtx.fillStyle = 'rgba(0,0,0,.5)';
    ovCtx.fillRect(S.view.x, S.view.y, S.doc.width * S.view.zoom, S.doc.height * S.view.zoom);
    ovCtx.clearRect(x, y, cw, ch);
    ovCtx.strokeStyle = '#fff';
    ovCtx.lineWidth = 1;
    ovCtx.strokeRect(x + 0.5, y + 0.5, cw, ch);
    ovCtx.strokeStyle = 'rgba(255,255,255,.35)';
    ovCtx.beginPath();
    for (let i = 1; i < 3; i++) {
      ovCtx.moveTo(x + (cw * i) / 3, y);
      ovCtx.lineTo(x + (cw * i) / 3, y + ch);
      ovCtx.moveTo(x, y + (ch * i) / 3);
      ovCtx.lineTo(x + cw, y + (ch * i) / 3);
    }
    ovCtx.stroke();
    ovCtx.restore();
  }

  if (S.transform) {
    const h = transformHandles(S.transform);
    const point = (p) => docToScreen(p.x, p.y);
    const corners = h.corners.map(point);
    ovCtx.save();
    ovCtx.strokeStyle = '#4c8dff';
    ovCtx.lineWidth = 1.5;
    ovCtx.beginPath();
    corners.forEach((p, i) => i ? ovCtx.lineTo(p.x, p.y) : ovCtx.moveTo(p.x, p.y));
    ovCtx.closePath();
    ovCtx.stroke();
    const rotate = point(h.rotate);
    const top = point({ x: (h.corners[0].x + h.corners[1].x) / 2, y: (h.corners[0].y + h.corners[1].y) / 2 });
    ovCtx.beginPath();
    ovCtx.moveTo(top.x, top.y);
    ovCtx.lineTo(rotate.x, rotate.y);
    ovCtx.stroke();
    for (const p of corners) {
      ovCtx.fillStyle = '#fff';
      ovCtx.fillRect(p.x - 5, p.y - 5, 10, 10);
      ovCtx.strokeRect(p.x - 5, p.y - 5, 10, 10);
    }
    ovCtx.beginPath();
    ovCtx.arc(rotate.x, rotate.y, 6, 0, Math.PI * 2);
    ovCtx.fillStyle = '#4c8dff';
    ovCtx.fill();
    ovCtx.strokeStyle = '#fff';
    ovCtx.stroke();
    const center = point(h.center);
    ovCtx.beginPath();
    ovCtx.arc(center.x, center.y, 4, 0, Math.PI * 2);
    ovCtx.fillStyle = '#fff';
    ovCtx.fill();
    ovCtx.restore();
  }

  if (S.tmpPath && S.tmpPath.length > 1) {
    ovCtx.save();
    ovCtx.translate(S.view.x, S.view.y);
    ovCtx.scale(S.view.zoom, S.view.zoom);
    ovCtx.strokeStyle = '#fff';
    ovCtx.lineWidth = 1 / S.view.zoom;
    ovCtx.beginPath();
    ovCtx.moveTo(S.tmpPath[0].x, S.tmpPath[0].y);
    for (const p of S.tmpPath.slice(1)) ovCtx.lineTo(p.x, p.y);
    ovCtx.stroke();
    ovCtx.restore();
  }

  if (S.pointer?.inside && ['brush', 'eraser'].includes(S.tool) && !S.pointer.down) {
    const r = Math.max(2, (S.brush.size / 2) * S.view.zoom);
    ovCtx.beginPath();
    ovCtx.arc(S.pointer.sx, S.pointer.sy, r, 0, Math.PI * 2);
    ovCtx.strokeStyle = 'rgba(0,0,0,.65)';
    ovCtx.lineWidth = 2;
    ovCtx.stroke();
    ovCtx.strokeStyle = 'rgba(255,255,255,.9)';
    ovCtx.lineWidth = 1;
    ovCtx.stroke();
  }
}

function antsPath() {
  const sel = S.selection;
  if (!sel) { edgesCache = null; return null; }
  if (edgesCache && edgesCache.source === sel.canvas) return edgesCache.path;

  const data = sel.canvas.getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, sel.canvas.width, sel.canvas.height).data;
  const mask = new Uint8Array(sel.canvas.width * sel.canvas.height);
  for (let p = 0; p < mask.length; p++) mask[p] = data[p * 4 + 3] > 0 ? 1 : 0;
  const segs = maskEdges(mask, sel.canvas.width, sel.canvas.height);
  const path = new Path2D();
  for (let i = 0; i < segs.length; i += 4) {
    path.moveTo(segs[i], segs[i + 1]);
    path.lineTo(segs[i + 2], segs[i + 3]);
  }
  edgesCache = { source: sel.canvas, path };
  return path;
}
