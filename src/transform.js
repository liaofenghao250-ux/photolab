import { S } from './state.js';
import { makeCanvas, ctx2d } from './doc.js';

function alphaBounds(canvas) {
  const { width: w, height: h } = canvas;
  const data = ctx2d(canvas).getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function copyCanvas(src) {
  const c = makeCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}

export function beginTransform(doc, layer) {
  if (S.transform?.layerId === layer.id) return S.transform;
  if (S.transform) commitTransform(doc);
  const bounds = alphaBounds(layer.canvas);
  if (!bounds) return null;
  S.transform = {
    layerId: layer.id,
    original: copyCanvas(layer.canvas),
    originalMask: layer.mask ? copyCanvas(layer.mask) : null,
    bounds,
    dx: 0, dy: 0, sx: 1, sy: 1, angle: 0,
  };
  updateTransform(doc);
  return S.transform;
}

export function transformCenter(tr) {
  return {
    x: tr.bounds.x + tr.bounds.w / 2 + tr.dx,
    y: tr.bounds.y + tr.bounds.h / 2 + tr.dy,
  };
}

export function transformPoint(tr, x, y) {
  const ox = tr.bounds.x + tr.bounds.w / 2;
  const oy = tr.bounds.y + tr.bounds.h / 2;
  const px = (x - ox) * tr.sx;
  const py = (y - oy) * tr.sy;
  const cos = Math.cos(tr.angle), sin = Math.sin(tr.angle);
  return {
    x: ox + tr.dx + px * cos - py * sin,
    y: oy + tr.dy + px * sin + py * cos,
  };
}

export function transformHandles(tr) {
  const b = tr.bounds;
  const corners = [
    transformPoint(tr, b.x, b.y),
    transformPoint(tr, b.x + b.w, b.y),
    transformPoint(tr, b.x + b.w, b.y + b.h),
    transformPoint(tr, b.x, b.y + b.h),
  ];
  const center = transformCenter(tr);
  const top = {
    x: (corners[0].x + corners[1].x) / 2,
    y: (corners[0].y + corners[1].y) / 2,
  };
  const angle = Math.atan2(top.y - center.y, top.x - center.x);
  const distance = 30 / S.view.zoom;
  return {
    corners,
    center,
    rotate: { x: top.x + Math.cos(angle) * distance, y: top.y + Math.sin(angle) * distance },
  };
}

export function hitTransformHandle(tr, docPoint, zoom = 1) {
  const h = transformHandles(tr);
  const threshold = 12 / zoom;
  const hit = (p) => Math.hypot(p.x - docPoint.x, p.y - docPoint.y) <= threshold;
  if (hit(h.rotate)) return { kind: 'rotate' };
  const index = h.corners.findIndex(hit);
  if (index >= 0) return { kind: 'scale', index };
  if (hit(h.center)) return { kind: 'move' };
  return null;
}

export function updateTransform(doc) {
  const tr = S.transform;
  if (!tr) return;
  const layer = doc.layers.find(l => l.id === tr.layerId);
  if (!layer) return;
  tr.canvas = bakeTransform(doc, tr.original, tr);
  if (tr.originalMask) tr.maskCanvas = bakeTransform(doc, tr.originalMask, tr);
}

function bakeTransform(doc, source, tr) {
  const out = makeCanvas(doc.width, doc.height);
  const ctx = ctx2d(out);
  const ox = tr.bounds.x + tr.bounds.w / 2;
  const oy = tr.bounds.y + tr.bounds.h / 2;
  ctx.translate(ox + tr.dx, oy + tr.dy);
  ctx.rotate(tr.angle);
  ctx.scale(tr.sx, tr.sy);
  ctx.drawImage(source, -ox, -oy);
  return out;
}

export function commitTransform(doc) {
  const tr = S.transform;
  if (!tr) return false;
  const layer = doc.layers.find(l => l.id === tr.layerId);
  if (layer) {
    updateTransform(doc);
    layer.canvas = tr.canvas;
    if (tr.originalMask) layer.mask = tr.maskCanvas;
  }
  S.transform = null;
  return !!layer;
}

export function cancelTransform() {
  S.transform = null;
}

export function transformedSource(layer) {
  return S.transform?.layerId === layer.id && S.transform.canvas ? S.transform.canvas : layer.canvas;
}

export function transformedMask(layer) {
  return S.transform?.layerId === layer.id && S.transform.originalMask ? S.transform.maskCanvas : layer.mask;
}
