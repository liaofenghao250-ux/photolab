import { S, activeLayer, refresh, setHint, invalidate } from './state.js';
import {
  makeCanvas, ctx2d, renderDoc, commitStroke, cropDoc, selectionFromMask,
  selectionMask, clearSelection, pushHistory,
} from './doc.js';
import { rectFromPoints, floodMask, paintFlood, hexToRgb } from './ops.js';
import { getViewCanvas, screenToDoc, zoomAt, draw } from './render.js';
import {
  beginTransform, updateTransform, commitTransform, cancelTransform,
  hitTransformHandle, transformCenter,
} from './transform.js';
import { createTextLayer, createShapeLayer } from './content.js';
import { retouchStart, retouchMove, retouchEnd, setCloneSource } from './retouch.js';
import { liquify as liquifyEffect, artisticBrush } from './effects.js';

let canvas = null;
let session = null;
let spaceHeld = false;

const CURSORS = {
  move: 'move', marquee: 'crosshair', lasso: 'crosshair', wand: 'crosshair', crop: 'crosshair',
  brush: 'none', eraser: 'none', fill: 'crosshair', gradient: 'crosshair', shape: 'crosshair',
  text: 'text', picker: 'crosshair', hand: 'grab', zoom: 'zoom-in',
  clone: 'none', heal: 'none', detail: 'none', toning: 'none', temper: 'none', replace: 'none',
  liquify: 'none', pen: 'none',
};

export function initTools() {
  canvas = getViewCanvas();
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', () => { S.pointer = null; invalidate(); });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('dblclick', () => {
    if (S.tmpPath?.length > 2 && S.lassoType === 'polygon') {
      const points = S.tmpPath;
      S.tmpPath = null;
      setSelectionPolygon(points);
      invalidate();
      return;
    }
    if (S.transform) { applyTransform(); return; }
    const layer = activeLayer();
    if (layer?.kind === 'text' && window.__openTextDialog) {
      window.__openTextDialog({ x: layer.text.x, y: layer.text.y }, layer);
    }
  });
  window.addEventListener('keydown', e => { if (e.code === 'Space') spaceHeld = true; });
  window.addEventListener('keyup', e => { if (e.code === 'Space') spaceHeld = false; });
}

export function setTool(name) {
  if (S.transform && name !== 'move') applyTransform();
  S.tool = name;
  canvas.style.cursor = CURSORS[name] || 'default';
  if (name !== 'crop') S.crop = null;
  invalidate();
}

function pointFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  const sx = e.clientX - rect.left;
  const sy = e.clientY - rect.top;
  return { sx, sy, ...screenToDoc(sx, sy) };
}

function onDown(e) {
  if (!S.doc) return;
  // Only the primary touch drives a tool; extra fingers would paint duplicate strokes.
  if (e.pointerType === 'touch' && e.isPrimary === false) return;
  const p = pointFromEvent(e);
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  S.pointer = { sx: p.sx, sy: p.sy, down: true, inside: true };

  if (spaceHeld || e.button === 1 || S.tool === 'hand') {
    session = { kind: 'pan', sx: p.sx, sy: p.sy, vx: S.view.x, vy: S.view.y };
    canvas.style.cursor = 'grabbing';
    return;
  }
  if (e.button === 2) return;

  const tool = e.altKey && ['brush', 'eraser', 'fill'].includes(S.tool) ? 'picker' : S.tool;
  const layer = activeLayer();
  const project = (fn) => { if (layer) fn(layer); };

  if (tool === 'zoom') {
    zoomAt(e.altKey ? 1 / 1.4 : 1.4, p.sx, p.sy);
    return;
  }

  if (tool === 'picker') {
    pickColor(p);
    return;
  }

  if (tool === 'move') {
    if (!layer || layer.locked) return;
    const tr = beginTransform(S.doc, layer);
    if (!tr) return;
    const hit = hitTransformHandle(tr, p, S.view.zoom);
    const center = transformCenter(tr);
    session = {
      kind: 'transform', mode: hit?.kind || 'move', handle: hit?.index,
      start: p, center,
      initial: { dx: tr.dx, dy: tr.dy, sx: tr.sx, sy: tr.sy, angle: tr.angle },
      startDistance: Math.hypot(p.x - center.x, p.y - center.y) || 1,
      startAngle: Math.atan2(p.y - center.y, p.x - center.x),
    };
    return;
  }

  if (tool === 'marquee') {
    session = { kind: 'marquee', start: p, shift: e.shiftKey };
    S.marquee = { x: p.x, y: p.y, w: 0, h: 0 };
    invalidate();
    return;
  }

  if (tool === 'lasso') {
    if (S.lassoType === 'polygon') {
      if (!S.tmpPath) S.tmpPath = [];
      S.tmpPath.push({ x: p.x, y: p.y });
      session = null;
      setHint('Lazo poligonal: haz clic por vértice y doble clic para cerrar');
      invalidate();
      return;
    }
    S.tmpPath = [{ x: p.x, y: p.y }];
    session = { kind: 'lasso' };
    invalidate();
    return;
  }

  if (tool === 'wand') {
    wandAt(p);
    return;
  }

  if (tool === 'crop') {
    session = { kind: 'crop' };
    S.crop = { x: Math.round(p.x), y: Math.round(p.y), w: 0, h: 0 };
    S.cropStart = { x: p.x, y: p.y };
    invalidate();
    return;
  }

  if (tool === 'liquify') {
    if (!layer || layer.locked) return;
    session = { kind: 'liquify', last: p, layer };
    invalidate();
    return;
  }

  if (tool === 'pen') {
    if (!layer || layer.locked) return;
    const stroke = makeCanvas(S.doc.width, S.doc.height);
    S.stroke = { canvas: stroke, mode: 'paint', layerId: layer.id };
    session = { kind: 'pen', points: [{ x: p.x, y: p.y }], last: p, layer };
    paintSegment(stroke, p, p, false);
    invalidate();
    return;
  }

  if (['clone', 'heal', 'detail', 'toning', 'temper', 'replace'].includes(tool)) {
    if (!layer || layer.locked) return;
    if (tool === 'clone' && (e.altKey || !S.cloneSource)) {
      setCloneSource(p);
      setHint(`Origen de clonado: ${Math.round(p.x)}, ${Math.round(p.y)}`);
      return;
    }
    session = retouchStart(tool, layer, p);
    retouchMove(session, p);
    invalidate();
    return;
  }

  if (['brush', 'eraser'].includes(tool)) {
    if (!layer) return;
    if (layer.mask && S.editMask) {
      session = { kind: 'maskpaint', layer, erase: tool === 'eraser', last: p };
      paintMaskSegment(session, p, p, true);
      return;
    }
    const stroke = makeCanvas(S.doc.width, S.doc.height);
    S.stroke = { canvas: stroke, mode: tool === 'eraser' ? 'erase' : 'paint', layerId: layer.id };
    session = { kind: 'brush', last: p, erase: tool === 'eraser', layer };
    paintSegment(stroke, p, p, session.erase);
    invalidate();
    return;
  }

  if (tool === 'fill') {
    project(l => bucketFill(l, p));
    return;
  }

  if (tool === 'gradient' || tool === 'shape') {
    if (!layer) return;
    const stroke = makeCanvas(S.doc.width, S.doc.height);
    S.stroke = { canvas: stroke, mode: 'paint', layerId: layer.id };
    session = { kind: tool, start: p, shift: e.shiftKey, layer };
    paintGradientOrShape(stroke, session, p);
    invalidate();
    return;
  }

  if (tool === 'text') {
    session = null;
    if (window.__openTextDialog) window.__openTextDialog(p);
    return;
  }
}

function onMove(e) {
  if (!S.doc) return;
  const p = pointFromEvent(e);
  if (S.pointer) S.pointer.sx = p.sx, S.pointer.sy = p.sy, S.pointer.inside = true;
  else S.pointer = { sx: p.sx, sy: p.sy, down: false, inside: true };

  const pos = document.getElementById('stat-pos');
  if (pos) pos.textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;

  if (!session) { invalidate(); return; }

  switch (session.kind) {
    case 'pan': {
      S.view.x = session.vx + (p.sx - session.sx);
      S.view.y = session.vy + (p.sy - session.sy);
      break;
    }
    case 'transform': {
      const tr = S.transform;
      if (!tr) break;
      if (session.mode === 'scale') {
        const distance = Math.hypot(p.x - session.center.x, p.y - session.center.y);
        const ratio = Math.max(0.02, distance / session.startDistance);
        const rx = Math.abs(p.x - session.center.x) / Math.max(1, Math.abs(session.start.x - session.center.x));
        const ry = Math.abs(p.y - session.center.y) / Math.max(1, Math.abs(session.start.y - session.center.y));
        tr.sx = session.initial.sx * (e.shiftKey ? Math.max(0.02, rx) : ratio);
        tr.sy = session.initial.sy * (e.shiftKey ? Math.max(0.02, ry) : ratio);
      } else if (session.mode === 'rotate') {
        const angle = Math.atan2(p.y - session.center.y, p.x - session.center.x);
        tr.angle = session.initial.angle + angle - session.startAngle;
        if (e.shiftKey) tr.angle = Math.round(tr.angle / (Math.PI / 12)) * (Math.PI / 12);
      } else {
        tr.dx = session.initial.dx + p.x - session.start.x;
        tr.dy = session.initial.dy + p.y - session.start.y;
      }
      updateTransform(S.doc);
      break;
    }
    case 'marquee': {
      S.marquee = rectFromPoints(session.start.x, session.start.y, p.x, p.y, S.doc.width, S.doc.height);
      if (e.shiftKey || session.shift) {
        const side = Math.max(S.marquee.w, S.marquee.h);
        S.marquee.w = side;
        S.marquee.h = side;
      }
      break;
    }
    case 'lasso': {
      const last = S.tmpPath[S.tmpPath.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) > 1.5) S.tmpPath.push({ x: p.x, y: p.y });
      break;
    }
    case 'crop': {
      S.crop = rectFromPoints(S.cropStart.x, S.cropStart.y, p.x, p.y, S.doc.width, S.doc.height);
      break;
    }
    case 'brush': {
      paintSegment(S.stroke.canvas, session.last, p, session.erase);
      session.last = p;
      break;
    }
    case 'maskpaint': {
      paintMaskSegment(session, session.last, p, false);
      session.last = p;
      break;
    }
    case 'retouch': {
      retouchMove(session, p);
      break;
    }
    case 'liquify': {
      applyLiquify(session, p);
      session.last = p;
      break;
    }
    case 'pen': {
      session.points.push({ x: p.x, y: p.y });
      paintSegment(S.stroke.canvas, session.last, p, false);
      session.last = p;
      break;
    }
    case 'gradient':
    case 'shape': {
      paintGradientOrShape(S.stroke.canvas, session, p);
      break;
    }
  }
  invalidate();
}

function onUp(e) {
  if (!session) { if (S.pointer) S.pointer.down = false; return; }
  const p = pointFromEvent(e);
  const kind = session.kind;

  if (kind === 'pan') canvas.style.cursor = CURSORS[S.tool] || 'default';

  if (kind === 'liquify') {
    pushHistory('Licuado');
  }

  if (kind === 'pen') {
    const layer = session.layer;
    const ctx = ctx2d(layer.canvas);
    const input = ctx.getImageData(0, 0, S.doc.width, S.doc.height);
    const rgb = hexToRgb(S.fg);
    const output = artisticBrush(input, {
      points: session.points, size: S.brush.size, mode: S.penMode || 'ink',
      color: [rgb.r, rgb.g, rgb.b, Math.round(S.brush.opacity * 255)],
    });
    ctx.putImageData(new ImageData(output.data, output.width, output.height), 0, 0);
    S.stroke = null;
    pushHistory('Pluma artística');
  }

  if (kind === 'retouch') {
    retouchEnd(session);
    const labels = { clone: 'Clonar', heal: 'Corregir', detail: 'Detalle', toning: 'Sobre/Subexponer', temper: 'Esponja', replace: 'Reemplazar color' };
    pushHistory(labels[session.tool] || 'Retoque');
  }

  if (kind === 'marquee') {
    const r = S.marquee;
    S.marquee = null;
    if (r && r.w > 1 && r.h > 1) setSelectionRect(r);
  }

  if (kind === 'lasso') {
    const pts = S.tmpPath;
    S.tmpPath = null;
    if (pts && pts.length > 2) setSelectionPolygon(pts);
  }

  if (kind === 'crop') {
    if (!S.crop || S.crop.w < 2 || S.crop.h < 2) S.crop = null;
  }

  if (kind === 'brush') {
    const stroke = S.stroke;
    if (stroke) {
      paintSegment(stroke.canvas, session.last, p, session.erase);
      commitStroke(S.doc, stroke);
      S.stroke = null;
      pushHistory(session.erase ? 'Borrar' : 'Pincel');
    }
  }

  if (kind === 'maskpaint') {
    pushHistory('Máscara');
  }

  if (kind === 'gradient' || kind === 'shape') {
    const stroke = S.stroke;
    if (stroke) {
      if (kind === 'shape' && Math.hypot(p.x - session.start.x, p.y - session.start.y) >= 3) {
        const rect = rectFromPoints(session.start.x, session.start.y, p.x, p.y, S.doc.width, S.doc.height);
        const layer = createShapeLayer(S.doc, rect, {
          kind: S.shape.kind, color: S.fg, fill: S.shape.fill,
          stroke: S.shape.stroke, strokeColor: S.bg, strokeWidth: S.shape.width,
          radius: S.shape.radius || 12,
        });
        S.doc.layers.splice(S.doc.layers.indexOf(session.layer) + 1, 0, layer);
        S.doc.activeId = layer.id;
        pushHistory('Forma');
      } else if (kind === 'gradient') {
        commitStroke(S.doc, stroke);
        pushHistory('Degradado');
      }
      S.stroke = null;
    }
  }

  session = null;
  if (S.pointer) S.pointer.down = false;
  S.dirty = true;
  refresh();
}

function applyLiquify(session, point) {
  const layer = session.layer;
  const radius = Math.max(4, S.brush.size / 2);
  const x0 = Math.max(0, Math.floor(point.x - radius * 2));
  const y0 = Math.max(0, Math.floor(point.y - radius * 2));
  const x1 = Math.min(S.doc.width, Math.ceil(point.x + radius * 2));
  const y1 = Math.min(S.doc.height, Math.ceil(point.y + radius * 2));
  if (x1 <= x0 || y1 <= y0) return;
  const ctx = ctx2d(layer.canvas);
  const region = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
  const output = liquifyEffect(region, {
    cx: point.x - x0, cy: point.y - y0, radius,
    mode: S.liquifyMode || 'move', strength: S.brush.strength || 1,
    dx: point.x - session.last.x, dy: point.y - session.last.y,
  });
  ctx.putImageData(new ImageData(output.data, output.width, output.height), x0, y0);
}

// --- Painting helpers ------------------------------------------------------

function paintSegment(strokeCanvas, from, to, erase) {
  const ctx = ctx2d(strokeCanvas);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  const color = erase ? '#000' : S.fg;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.globalAlpha = S.brush.opacity;
  ctx.lineWidth = S.brush.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const soft = (1 - S.brush.hardness) * S.brush.size * 0.9;
  if (soft > 0.3) {
    ctx.shadowBlur = soft;
    ctx.shadowColor = color;
  }
  if (from.x === to.x && from.y === to.y) {
    ctx.beginPath();
    ctx.arc(to.x, to.y, S.brush.size / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.restore();
}

function paintMaskSegment(s, from, to, dot) {
  const ctx = ctx2d(s.layer.mask);
  ctx.save();
  ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = S.brush.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (dot) {
    ctx.beginPath();
    ctx.arc(to.x, to.y, S.brush.size / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  }
  ctx.restore();
}

function paintGradientOrShape(target, s, p) {
  const ctx = ctx2d(target);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, S.doc.width, S.doc.height);
  ctx.save();

  if (s.kind === 'gradient') {
    let x2 = p.x, y2 = p.y;
    if (s.shift) {
      if (Math.abs(p.x - s.start.x) > Math.abs(p.y - s.start.y)) y2 = s.start.y;
      else x2 = s.start.x;
    }
    let grad;
    if (S.gradient.kind === 'radial') {
      const r = Math.hypot(x2 - s.start.x, y2 - s.start.y) || 1;
      grad = ctx.createRadialGradient(s.start.x, s.start.y, 0, s.start.x, s.start.y, r);
    } else {
      grad = ctx.createLinearGradient(s.start.x, s.start.y, x2, y2);
    }
    grad.addColorStop(0, S.fg);
    grad.addColorStop(1, S.bg);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S.doc.width, S.doc.height);
  } else {
    const r = rectFromPoints(s.start.x, s.start.y, p.x, p.y, S.doc.width, S.doc.height);
    if (s.shift) {
      const side = Math.max(r.w, r.h);
      r.w = side;
      r.h = side;
    }
    ctx.beginPath();
    if (S.shape.kind === 'ellipse') {
      ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
    } else {
      ctx.rect(r.x, r.y, r.w, r.h);
    }
    if (S.shape.fill) {
      ctx.fillStyle = S.fg;
      ctx.fill();
    }
    if (S.shape.stroke) {
      ctx.strokeStyle = S.bg;
      ctx.lineWidth = S.shape.width;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function bucketFill(layer, p) {
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= S.doc.width || y >= S.doc.height) return;
  const ctx = ctx2d(layer.canvas);
  const img = ctx.getImageData(0, 0, S.doc.width, S.doc.height);
  const mask = selectionMask(S.doc);
  const rgb = hexToRgb(S.fg);
  const n = paintFlood(img.data, S.doc.width, S.doc.height, x, y, S.tolerance, rgb, mask);
  if (!n) return;
  ctx.putImageData(img, 0, 0);
  pushHistory('Relleno');
  refresh();
}

function pickColor(p) {
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= S.doc.width || y >= S.doc.height) return;
  const data = ctx2d(renderDoc(S.doc)).getImageData(x, y, 1, 1).data;
  if (!data[3]) return;
  const hex = '#' + [data[0], data[1], data[2]].map(v => v.toString(16).padStart(2, '0')).join('');
  if (window.__setColor) window.__setColor(hex);
  setHint(`Color tomado: ${hex}`);
}

function wandAt(p) {
  const x = Math.floor(p.x), y = Math.floor(p.y);
  if (x < 0 || y < 0 || x >= S.doc.width || y >= S.doc.height) return;
  const data = ctx2d(renderDoc(S.doc)).getImageData(0, 0, S.doc.width, S.doc.height).data;
  let mask = floodMask(data, S.doc.width, S.doc.height, x, y, S.tolerance);
  if (S.wandContiguous === false) {
    const start = (y * S.doc.width + x) * 4;
    const limit = S.tolerance / 100 * 255;
    mask = new Uint8Array(S.doc.width * S.doc.height);
    for (let i = 0; i < mask.length; i++) {
      const p = i * 4;
      if (Math.max(Math.abs(data[p] - data[start]), Math.abs(data[p+1] - data[start+1]), Math.abs(data[p+2] - data[start+2]), Math.abs(data[p+3] - data[start+3])) <= limit) mask[i] = 1;
    }
  }
  applySelectionMask(mask);
  const sel = S.selection;
  setHint(sel ? `Selección: ${sel.bounds.w} × ${sel.bounds.h}` : 'Sin selección');
  invalidate();
  draw();
}

// --- Selection helpers -----------------------------------------------------

function setSelectionRect(r) {
  if (S.marqueeType === 'ellipse') {
    const c = makeCanvas(r.w, r.h);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(r.w / 2, r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
    ctx.fill();
    const data = ctx.getImageData(0, 0, r.w, r.h).data;
    const mask = new Uint8Array(S.doc.width * S.doc.height);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
      if (data[(y * r.w + x) * 4 + 3] > 96) mask[(r.y + y) * S.doc.width + r.x + x] = 1;
    }
    applySelectionMask(mask);
    return;
  }
  const mask = new Uint8Array(S.doc.width * S.doc.height);
  for (let y = r.y; y < r.y + r.h; y++) {
    mask.fill(1, y * S.doc.width + r.x, y * S.doc.width + r.x + r.w);
  }
  applySelectionMask(mask);
}

function applySelectionMask(mask) {
  const w = S.doc.width, h = S.doc.height;
  const mode = S.selectionMode || 'new';
  if (S.selection && mode !== 'new') {
    const old = ctx2d(S.selection.canvas).getImageData(0, 0, w, h).data;
    for (let i = 0; i < mask.length; i++) {
      const previous = old[i * 4 + 3] > 0 ? 1 : 0;
      if (mode === 'add') mask[i] = mask[i] || previous ? 1 : 0;
      else if (mode === 'remove') mask[i] = mask[i] && !previous ? 1 : 0;
    }
  }
  const feather = S.selectionFeather || 0;
  if (feather > 0) {
    const source = makeCanvas(w, h);
    const ctx = source.getContext('2d');
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < mask.length; i++) if (mask[i]) img.data.fill(255, i * 4, i * 4 + 4);
    ctx.putImageData(img, 0, 0);
    const blurred = makeCanvas(w, h);
    const bc = ctx2d(blurred);
    bc.filter = `blur(${feather}px)`;
    bc.drawImage(source, 0, 0);
    const data = bc.getImageData(0, 0, w, h).data;
    for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 32 ? 1 : 0;
  }
  S.selection = selectionFromMask(mask, w, h);
}

function setSelectionPolygon(points) {
  const c = makeCanvas(S.doc.width, S.doc.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const p of points.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.fill();
  const data = ctx.getImageData(0, 0, S.doc.width, S.doc.height).data;
  const mask = new Uint8Array(S.doc.width * S.doc.height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 96 ? 1 : 0;
  applySelectionMask(mask);
}

export function selectAll() {
  if (!S.doc) return;
  const mask = new Uint8Array(S.doc.width * S.doc.height).fill(1);
  S.selection = selectionFromMask(mask, S.doc.width, S.doc.height);
  invalidate();
}

export function invertSelection() {
  if (!S.doc) return;
  if (!S.selection) { selectAll(); return; }
  const data = ctx2d(S.selection.canvas).getImageData(0, 0, S.doc.width, S.doc.height).data;
  const mask = new Uint8Array(S.doc.width * S.doc.height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] ? 0 : 1;
  S.selection = selectionFromMask(mask, S.doc.width, S.doc.height);
  invalidate();
}

export function deselect() {
  clearSelection();
  invalidate();
  setHint('Selección eliminada');
}

export function applyCrop() {
  if (!S.crop || S.crop.w < 2 || S.crop.h < 2) { S.crop = null; return; }
  const rect = S.crop;
  S.crop = null;
  cropDoc(S.doc, rect);
  pushHistory('Recortar');
  window.__afterDocChange && window.__afterDocChange();
}

export function cancelCrop() {
  S.crop = null;
  invalidate();
}

export function placeText(point, opts) {
  if (!S.doc || !opts.text.trim()) return;
  const layer = createTextLayer(S.doc, point, opts);
  const at = S.doc.layers.findIndex(l => l.id === S.doc.activeId);
  S.doc.layers.splice(at < 0 ? S.doc.layers.length : at + 1, 0, layer);
  S.doc.activeId = layer.id;
  pushHistory('Texto');
  invalidate();
  refresh();
}

export function applyTransform() {
  if (!S.doc || !S.transform) return false;
  const changed = commitTransform(S.doc);
  if (changed) {
    pushHistory('Transformar');
    refresh();
    invalidate();
  }
  return changed;
}

export function discardTransform() {
  cancelTransform();
  invalidate();
  refresh();
}
