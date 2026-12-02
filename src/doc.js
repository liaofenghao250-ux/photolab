import { S, activeLayer } from './state.js';
import { uid, boundsOfMask } from './ops.js';

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function ctx2d(c) {
  return c.getContext('2d', { willReadFrequently: true });
}

export function makeLayer(w, h, name) {
  const canvas = makeCanvas(w, h);
  return {
    id: uid(),
    name: name || 'Capa',
    canvas,
    mask: null,
    opacity: 1,
    blend: 'source-over',
    visible: true,
    locked: false,
    kind: 'raster',
  };
}

export function newDoc(w, h, bg) {
  const doc = { width: w, height: h, layers: [], activeId: null, composite: null };
  const layer = makeLayer(w, h, 'Fondo');
  if (bg && bg !== 'transparent') {
    const c = ctx2d(layer.canvas);
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
  }
  doc.layers.push(layer);
  doc.activeId = layer.id;
  return doc;
}

export function addLayer(doc, name) {
  const layer = makeLayer(doc.width, doc.height, name || `Capa ${doc.layers.length + 1}`);
  const at = doc.layers.findIndex(l => l.id === doc.activeId);
  doc.layers.splice(at < 0 ? doc.layers.length : at + 1, 0, layer);
  doc.activeId = layer.id;
  return layer;
}

export function duplicateLayer(doc, layer) {
  const copy = makeLayer(doc.width, doc.height, layer.name + ' copia');
  ctx2d(copy.canvas).drawImage(layer.canvas, 0, 0);
  if (layer.mask) {
    copy.mask = makeCanvas(doc.width, doc.height);
    ctx2d(copy.mask).drawImage(layer.mask, 0, 0);
  }
  copy.opacity = layer.opacity;
  copy.blend = layer.blend;
  copy.locked = layer.locked;
  copy.kind = layer.kind || 'raster';
  if (layer.text) copy.text = { ...layer.text };
  if (layer.shape) copy.shape = { ...layer.shape };
  const at = doc.layers.indexOf(layer);
  doc.layers.splice(at + 1, 0, copy);
  doc.activeId = copy.id;
  return copy;
}

export function deleteLayer(doc, layer) {
  if (doc.layers.length <= 1) return false;
  const at = doc.layers.indexOf(layer);
  doc.layers.splice(at, 1);
  doc.activeId = doc.layers[Math.max(0, at - 1)].id;
  return true;
}

export function mergeDown(doc, layer) {
  const at = doc.layers.indexOf(layer);
  if (at <= 0) return false;
  const below = doc.layers[at - 1];
  const c = ctx2d(below.canvas);
  const t = makeCanvas(doc.width, doc.height);
  const tc = ctx2d(t);
  tc.drawImage(layer.canvas, 0, 0);
  if (layer.mask) {
    tc.globalCompositeOperation = 'destination-in';
    tc.drawImage(layer.mask, 0, 0);
    tc.globalCompositeOperation = 'source-over';
  }
  c.save();
  c.globalAlpha = layer.opacity;
  c.globalCompositeOperation = layer.blend;
  c.drawImage(t, 0, 0);
  c.restore();
  doc.layers.splice(at, 1);
  doc.activeId = below.id;
  return true;
}

export function addMask(doc, layer) {
  if (!layer.mask) {
    layer.mask = makeCanvas(doc.width, doc.height);
    const c = ctx2d(layer.mask);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, doc.width, doc.height);
  }
  return layer.mask;
}

// --- Compositing -----------------------------------------------------------

const tmpCanvases = new WeakMap();
let strokeTmp = null;

function tmpFor(layer, w, h) {
  let c = tmpCanvases.get(layer);
  if (!c || c.width !== w || c.height !== h) {
    c = makeCanvas(w, h);
    tmpCanvases.set(layer, c);
  }
  return c;
}

function strokeCanvas(w, h) {
  if (!strokeTmp || strokeTmp.width !== w || strokeTmp.height !== h) strokeTmp = makeCanvas(w, h);
  return strokeTmp;
}

export function renderDoc(doc) {
  const { width: w, height: h } = doc;
  if (!doc.composite || doc.composite.width !== w || doc.composite.height !== h) {
    doc.composite = makeCanvas(w, h);
  }
  const ctx = ctx2d(doc.composite);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';

  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const filter = S.preview && S.preview.layerId === layer.id ? S.preview.filter : 'none';
    const stroking = S.stroke && S.stroke.layerId === layer.id;

    const transformed = S.transform?.layerId === layer.id && S.transform.canvas;
    const source = transformed ? S.transform.canvas : layer.canvas;
    const maskSource = transformed && S.transform.originalMask ? S.transform.maskCanvas : layer.mask;

    if (!maskSource && filter === 'none' && !stroking) {
      ctx.globalAlpha = layer.opacity;
      ctx.globalCompositeOperation = layer.blend;
      ctx.drawImage(source, 0, 0);
      continue;
    }

    const tmp = tmpFor(layer, w, h);
    const tc = ctx2d(tmp);
    tc.setTransform(1, 0, 0, 1, 0, 0);
    tc.globalCompositeOperation = 'source-over';
    tc.globalAlpha = 1;
    tc.clearRect(0, 0, w, h);
    tc.filter = filter;
    tc.drawImage(source, 0, 0);
    tc.filter = 'none';

    if (maskSource) {
      tc.globalCompositeOperation = 'destination-in';
      tc.drawImage(maskSource, 0, 0);
      tc.globalCompositeOperation = 'source-over';
    }

    if (stroking) {
      const s = strokeCanvas(w, h);
      const sc = ctx2d(s);
      sc.setTransform(1, 0, 0, 1, 0, 0);
      sc.globalCompositeOperation = 'source-over';
      sc.clearRect(0, 0, w, h);
      sc.drawImage(S.stroke.canvas, 0, 0);
      if (S.selection) {
        sc.globalCompositeOperation = 'destination-in';
        sc.drawImage(S.selection.canvas, 0, 0);
        sc.globalCompositeOperation = 'source-over';
      }
      tc.globalCompositeOperation = S.stroke.mode === 'erase' ? 'destination-out' : 'source-over';
      tc.drawImage(s, 0, 0);
      tc.globalCompositeOperation = 'source-over';
    }

    ctx.globalAlpha = layer.opacity;
    ctx.globalCompositeOperation = layer.blend;
    ctx.drawImage(tmp, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
  return doc.composite;
}

export function commitStroke(doc, stroke) {
  const layer = doc.layers.find(l => l.id === stroke.layerId);
  if (!layer) return;
  const t = makeCanvas(doc.width, doc.height);
  const tc = ctx2d(t);
  tc.drawImage(stroke.canvas, 0, 0);
  if (S.selection) {
    tc.globalCompositeOperation = 'destination-in';
    tc.drawImage(S.selection.canvas, 0, 0);
    tc.globalCompositeOperation = 'source-over';
  }
  const lc = ctx2d(layer.canvas);
  lc.save();
  lc.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
  lc.globalAlpha = 1;
  lc.drawImage(t, 0, 0);
  lc.restore();
}

// --- Selection -------------------------------------------------------------

export function selectionFromMask(mask, w, h) {
  const bounds = boundsOfMask(mask, w, h);
  if (!bounds) return null;
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const p = i * 4;
    img.data[p] = 255;
    img.data[p + 1] = 255;
    img.data[p + 2] = 255;
    img.data[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, bounds };
}

export function selectionMask(doc) {
  if (!S.selection) return null;
  const data = ctx2d(S.selection.canvas).getImageData(0, 0, doc.width, doc.height).data;
  const mask = new Uint8Array(doc.width * doc.height);
  for (let p = 0; p < mask.length; p++) mask[p] = data[p * 4 + 3] > 0 ? 1 : 0;
  return mask;
}

export function clearSelection() {
  S.selection = null;
}

// --- Document transforms ---------------------------------------------------

export function resizeDoc(doc, w, h) {
  const keep = doc.layers.map(layer => {
    const canvas = makeCanvas(w, h);
    ctx2d(canvas).drawImage(layer.canvas, 0, 0, w, h);
    let mask = null;
    if (layer.mask) {
      mask = makeCanvas(w, h);
      ctx2d(mask).drawImage(layer.mask, 0, 0, w, h);
    }
    return { ...layer, canvas, mask };
  });
  doc.width = w;
  doc.height = h;
  doc.layers = keep;
  doc.composite = null;
  S.selection = null;
  S.transform = null;
}

export function cropDoc(doc, rect) {
  if (rect.w < 1 || rect.h < 1) return;
  const keep = doc.layers.map(layer => {
    const canvas = makeCanvas(rect.w, rect.h);
    ctx2d(canvas).drawImage(layer.canvas, -rect.x, -rect.y);
    let mask = null;
    if (layer.mask) {
      mask = makeCanvas(rect.w, rect.h);
      ctx2d(mask).drawImage(layer.mask, -rect.x, -rect.y);
    }
    return { ...layer, canvas, mask };
  });
  doc.width = rect.w;
  doc.height = rect.h;
  doc.layers = keep;
  doc.composite = null;
  S.selection = null;
  S.transform = null;
}

export function flipDoc(doc, horizontal) {
  for (const layer of doc.layers) {
    for (const target of [layer.canvas, layer.mask]) {
      if (!target) continue;
      const c = ctx2d(target);
      const t = makeCanvas(doc.width, doc.height);
      const tc = ctx2d(t);
      tc.translate(horizontal ? doc.width : 0, horizontal ? 0 : doc.height);
      tc.scale(horizontal ? -1 : 1, horizontal ? 1 : -1);
      tc.drawImage(target, 0, 0);
      c.clearRect(0, 0, doc.width, doc.height);
      c.drawImage(t, 0, 0);
    }
  }
  S.selection = null;
}

export function rotateDoc(doc, clockwise) {
  const w = doc.height, h = doc.width;
  for (const layer of doc.layers) {
    for (const key of ['canvas', 'mask']) {
      if (!layer[key]) continue;
      const t = makeCanvas(w, h);
      const tc = ctx2d(t);
      tc.translate(clockwise ? w : 0, clockwise ? 0 : h);
      tc.rotate(clockwise ? Math.PI / 2 : -Math.PI / 2);
      tc.drawImage(layer[key], 0, 0);
      layer[key] = t;
    }
  }
  doc.width = w;
  doc.height = h;
  doc.composite = null;
  S.selection = null;
  S.transform = null;
}

// --- History ---------------------------------------------------------------

function cloneCanvas(src) {
  if (!src) return null;
  const c = makeCanvas(src.width, src.height);
  ctx2d(c).drawImage(src, 0, 0);
  return c;
}

export function takeSnapshot(doc) {
  return {
    width: doc.width,
    height: doc.height,
    activeId: doc.activeId,
    layers: doc.layers.map(l => ({
      id: l.id, name: l.name, opacity: l.opacity, blend: l.blend, visible: l.visible,
      locked: l.locked, kind: l.kind || 'raster',
      text: l.text ? { ...l.text } : undefined,
      shape: l.shape ? { ...l.shape } : undefined,
      canvas: cloneCanvas(l.canvas), mask: cloneCanvas(l.mask),
    })),
  };
}

export function restoreSnapshot(doc, snap) {
  doc.width = snap.width;
  doc.height = snap.height;
  doc.activeId = snap.activeId;
  doc.layers = snap.layers.map(l => ({
    ...l, canvas: cloneCanvas(l.canvas), mask: cloneCanvas(l.mask),
  }));
  doc.composite = null;
  S.selection = null;
  S.transform = null;
}

export function pushHistory(label) {
  const h = S.history;
  if (!S.doc) return;
  // Canvas snapshots are memory-bound: keep fewer states on large documents.
  h.limit = S.doc.width * S.doc.height > 8e6 ? 6 : 15;
  if (h.index >= 0) h.stack.length = h.index + 1;
  h.stack.push({ label, snap: takeSnapshot(S.doc) });
  if (h.stack.length > h.limit) h.stack.shift();
  h.index = h.stack.length - 1;
  S.saved = false;
}

export function undo() {
  const h = S.history;
  if (h.index <= 0) return false;
  h.index--;
  restoreSnapshot(S.doc, h.stack[h.index].snap);
  S.dirty = true;
  return true;
}

export function redo() {
  const h = S.history;
  if (h.index >= h.stack.length - 1) return false;
  h.index++;
  restoreSnapshot(S.doc, h.stack[h.index].snap);
  S.dirty = true;
  return true;
}

export function resetHistory(label = 'Apertura') {
  S.history.stack = [];
  S.history.index = -1;
  if (S.doc) {
    pushHistory(label);
    S.saved = true;
  }
}

export function reorderLayer(doc, layer, direction) {
  const at = doc.layers.indexOf(layer);
  const to = at + direction;
  if (at < 0 || to < 0 || to >= doc.layers.length) return false;
  doc.layers.splice(at, 1);
  doc.layers.splice(to, 0, layer);
  return true;
}

export function mergeVisible(doc) {
  const visible = doc.layers.filter(l => l.visible);
  if (visible.length < 2) return false;
  const merged = makeLayer(doc.width, doc.height, 'Visibles combinadas');
  const c = ctx2d(merged.canvas);
  for (const layer of visible) {
    c.save();
    c.globalAlpha = layer.opacity;
    c.globalCompositeOperation = layer.blend;
    c.drawImage(layer.canvas, 0, 0);
    c.restore();
  }
  doc.layers = doc.layers.filter(l => !l.visible);
  doc.layers.push(merged);
  doc.activeId = merged.id;
  doc.composite = null;
  return true;
}

export function flattenDoc(doc) {
  const merged = makeLayer(doc.width, doc.height, 'Imagen aplanada');
  ctx2d(merged.canvas).drawImage(renderDoc(doc), 0, 0);
  doc.layers = [merged];
  doc.activeId = merged.id;
  doc.composite = null;
  S.selection = null;
  S.transform = null;
  return merged;
}

export function activeLayerOrNull() {
  return activeLayer();
}
