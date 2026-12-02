import { S, activeLayer } from './state.js';
import {
  makeCanvas, ctx2d, renderDoc, cropDoc, selectionFromMask,
} from './doc.js';
import { maskEdges } from './ops.js';

export function applyLayerMask(doc, layer) {
  if (!layer.mask) return false;
  const c = ctx2d(layer.canvas);
  c.globalCompositeOperation = 'destination-in';
  c.drawImage(layer.mask, 0, 0);
  c.globalCompositeOperation = 'source-over';
  layer.mask = null;
  return true;
}

export function removeLayerMask(layer) {
  if (!layer.mask) return false;
  layer.mask = null;
  return true;
}

export function invertLayerMask(doc, layer) {
  if (!layer.mask) return false;
  const c = ctx2d(layer.mask);
  const img = c.getImageData(0, 0, doc.width, doc.height);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255 - img.data[i];
  c.putImageData(img, 0, 0);
  return true;
}

export function selectionToMask(doc) {
  const layer = activeLayer();
  if (!layer || !S.selection) return false;
  layer.mask = makeCanvas(doc.width, doc.height);
  ctx2d(layer.mask).drawImage(S.selection.canvas, 0, 0);
  return true;
}

export function maskToSelection(doc, layer) {
  if (!layer?.mask) return false;
  const data = ctx2d(layer.mask).getImageData(0, 0, doc.width, doc.height).data;
  const mask = new Uint8Array(doc.width * doc.height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 0 ? 1 : 0;
  S.selection = selectionFromMask(mask, doc.width, doc.height);
  return true;
}

export function extractMaskAsLayer(doc, layer) {
  if (!layer?.mask) return null;
  const copy = makeCanvas(doc.width, doc.height);
  ctx2d(copy).drawImage(layer.mask, 0, 0);
  return copy;
}

export function trimDoc(doc) {
  const composite = renderDoc(doc);
  const data = ctx2d(composite).getImageData(0, 0, doc.width, doc.height).data;
  let x0 = doc.width, y0 = doc.height, x1 = -1, y1 = -1;
  for (let y = 0; y < doc.height; y++) {
    for (let x = 0; x < doc.width; x++) {
      if (data[(y * doc.width + x) * 4 + 3] > 0) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  }
  if (x1 < 0) return false;
  cropDoc(doc, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  return true;
}

export function resizeCanvas(doc, w, h, anchor = 'center') {
  w = Math.round(w); h = Math.round(h);
  if (!(w > 0 && h > 0)) return false;
  const dx = anchor === 'center' ? Math.round((w - doc.width) / 2) : 0;
  const dy = anchor === 'center' ? Math.round((h - doc.height) / 2) : 0;
  for (const layer of doc.layers) {
    for (const key of ['canvas', 'mask']) {
      if (!layer[key]) continue;
      const next = makeCanvas(w, h);
      ctx2d(next).drawImage(layer[key], dx, dy);
      layer[key] = next;
    }
  }
  doc.width = w; doc.height = h;
  doc.composite = null;
  S.selection = null;
  S.transform = null;
  return true;
}

export function fillActive(doc, color) {
  const layer = activeLayer();
  if (!layer) return false;
  const c = ctx2d(layer.canvas);
  c.fillStyle = color;
  if (S.selection) {
    const t = makeCanvas(doc.width, doc.height);
    const tc = ctx2d(t);
    tc.fillStyle = color;
    tc.fillRect(0, 0, doc.width, doc.height);
    tc.globalCompositeOperation = 'destination-in';
    tc.drawImage(S.selection.canvas, 0, 0);
    c.drawImage(t, 0, 0);
  } else {
    c.fillRect(0, 0, doc.width, doc.height);
  }
  return true;
}

export function strokeActive(doc, color, width = 4) {
  const layer = activeLayer();
  if (!layer) return false;
  const c = ctx2d(layer.canvas);
  c.strokeStyle = color;
  c.lineWidth = width;
  if (S.selection) {
    const data = ctx2d(S.selection.canvas).getImageData(0, 0, doc.width, doc.height).data;
    const mask = new Uint8Array(doc.width * doc.height);
    for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] ? 1 : 0;
    const edges = maskEdges(mask, doc.width, doc.height);
    c.save();
    c.lineWidth = 1;
    for (let i = 0; i < edges.length; i += 4) {
      const [x0, y0, x1, y1] = edges.slice(i, i + 4);
      c.beginPath();
      c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    }
    c.restore();
  } else {
    c.strokeRect(width / 2, width / 2, doc.width - width, doc.height - width);
  }
  return true;
}

export function copyActive(doc, cut = false) {
  const layer = activeLayer();
  if (!layer) return false;
  const t = makeCanvas(doc.width, doc.height);
  const tc = ctx2d(t);
  tc.drawImage(layer.canvas, 0, 0);
  if (S.selection) {
    tc.globalCompositeOperation = 'destination-in';
    tc.drawImage(S.selection.canvas, 0, 0);
  }
  S.clipboard = t;
  if (cut) {
    const c = ctx2d(layer.canvas);
    c.save();
    if (S.selection) {
      c.globalCompositeOperation = 'destination-out';
      c.drawImage(S.selection.canvas, 0, 0);
    } else {
      c.clearRect(0, 0, doc.width, doc.height);
    }
    c.restore();
  }
  return true;
}

export function pasteClipboard(doc) {
  if (!S.clipboard) return null;
  const layer = activeLayer();
  if (!layer) return null;
  const canvas = makeCanvas(doc.width, doc.height);
  ctx2d(canvas).drawImage(S.clipboard, 0, 0);
  return canvas;
}

export function saveSelection() {
  if (!S.selection) return false;
  S.savedSelection = makeCanvas(S.selection.canvas.width, S.selection.canvas.height);
  ctx2d(S.savedSelection).drawImage(S.selection.canvas, 0, 0);
  return true;
}

export function restoreSelection(doc) {
  if (!S.savedSelection) return false;
  const data = ctx2d(S.savedSelection).getImageData(0, 0, doc.width, doc.height).data;
  const mask = new Uint8Array(doc.width * doc.height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] ? 1 : 0;
  S.selection = selectionFromMask(mask, doc.width, doc.height);
  return true;
}
