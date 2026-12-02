import { S } from './state.js';
import { ctx2d, renderDoc, selectionMask } from './doc.js';
import { hexToRgb } from './ops.js';

// Retouch tools paint straight into the active layer, one history entry per stroke.
// Healing is a feathered surround-average approximation, not frequency separation.

export function setCloneSource(point) {
  S.cloneSource = { x: point.x, y: point.y };
}

export function retouchStart(tool, layer, point) {
  const source = tool === 'clone'
    ? (S.cloneSampleAll ? renderDoc(S.doc) : layer.canvas)
    : null;
  return {
    kind: 'retouch', tool, layer, last: point,
    offset: tool === 'clone' && S.cloneSource ? { x: point.x - S.cloneSource.x, y: point.y - S.cloneSource.y } : null,
    sourceData: source ? read(source) : null,
    selection: selectionMask(S.doc),
    moved: false,
  };
}

export function retouchMove(session, point) {
  const spacing = Math.max(1, S.brush.size / 5);
  let { x, y } = session.last;
  const dx = point.x - x, dy = point.y - y;
  const distance = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(distance / spacing));
  for (let i = 1; i <= steps; i++) {
    stamp(session, x + (dx * i) / steps, y + (dy * i) / steps);
  }
  session.last = point;
  session.moved = true;
}

export function retouchEnd(session) {
  if (!session.moved) stamp(session, session.last.x, session.last.y);
}

function read(canvas) {
  return ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
}

function stamp(session, cx, cy) {
  const { layer, tool } = session;
  const size = S.brush.size;
  const radius = size / 2;
  const x0 = Math.max(0, Math.floor(cx - radius - 2));
  const y0 = Math.max(0, Math.floor(cy - radius - 2));
  const x1 = Math.min(layer.canvas.width, Math.ceil(cx + radius + 2));
  const y1 = Math.min(layer.canvas.height, Math.ceil(cy + radius + 2));
  if (x1 <= x0 || y1 <= y0) return;

  const ctx = ctx2d(layer.canvas);
  const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
  const original = new Uint8ClampedArray(img.data);
  const w = img.width, h = img.height;
  const hardness = Math.max(0.05, S.brush.hardness);
  const opacity = S.brush.opacity * (S.brush.strength || 1);
  const target = hexToRgb(S.fg);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const docX = x0 + x, docY = y0 + y;
      const distance = Math.hypot(docX - cx, docY - cy);
      if (distance > radius) continue;
      const feather = distance < radius * hardness ? 1 : (radius - distance) / (radius * (1 - hardness));
      const amount = Math.max(0, Math.min(1, feather)) * opacity;
      if (amount <= 0) continue;
      const docIndex = docY * layer.canvas.width + docX;
      if (session.selection && !session.selection[docIndex]) continue;
      const i = (y * w + x) * 4;
      applyEffect(session, img.data, original, i, docX, docY, amount, target, x0, y0, w, h);
    }
  }
  ctx.putImageData(img, x0, y0);
}

function applyEffect(session, data, original, i, x, y, amount, target, x0, y0, w, h) {
  const r = original[i], g = original[i + 1], b = original[i + 2], a = original[i + 3];
  let nr = r, ng = g, nb = b, na = a;

  if (session.tool === 'clone') {
    const sx = Math.round(x - session.offset.x);
    const sy = Math.round(y - session.offset.y);
    const src = session.sourceData;
    if (!src || sx < 0 || sy < 0 || sx >= src.width || sy >= src.height) return;
    const si = (sy * src.width + sx) * 4;
    nr = src.data[si]; ng = src.data[si + 1]; nb = src.data[si + 2]; na = src.data[si + 3];
  } else if (session.tool === 'heal') {
    const avg = surroundAverage(original, x - x0, y - y0, w, h, Math.max(2, Math.round(S.brush.size / 3)));
    nr = avg[0]; ng = avg[1]; nb = avg[2];
  } else if (session.tool === 'detail') {
    const avg = surroundAverage(original, x - x0, y - y0, w, h, 2);
    if (S.detailMode === 'sharpen') {
      nr = r + (r - avg[0]) * 1.5; ng = g + (g - avg[1]) * 1.5; nb = b + (b - avg[2]) * 1.5;
    } else if (S.detailMode === 'smudge') {
      const sx = Math.max(0, Math.min(w - 1, x - x0 + Math.sign(session.last.x - x)));
      const sy = Math.max(0, Math.min(h - 1, y - y0 + Math.sign(session.last.y - y)));
      const si = (sy * w + sx) * 4;
      nr = original[si]; ng = original[si + 1]; nb = original[si + 2];
    } else {
      nr = avg[0]; ng = avg[1]; nb = avg[2];
    }
  } else if (session.tool === 'toning') {
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const range = S.toningRange || 'midtone';
    const weight = range === 'highlight' ? luminance / 255 : range === 'shadow' ? 1 - luminance / 255 : 1 - Math.abs(luminance - 128) / 128;
    const factor = (S.toningMode === 'lighten' ? 0.25 : -0.25) * weight * (S.brush.strength || 1);
    nr = r + 255 * factor; ng = g + 255 * factor; nb = b + 255 * factor;
  } else if (session.tool === 'temper') {
    const avg = (r + g + b) / 3;
    if (S.temperMethod === 'temperature') {
      const delta = (S.temperMode === 'increase' ? 18 : -18) * (S.brush.strength || 1);
      nr = r + delta; nb = b - delta;
    } else {
      let saturation = S.temperMode === 'increase' ? 0.25 : -0.25;
      if (S.temperMethod === 'vibrance') {
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        saturation *= 1 - (max - min) / 255;
      }
      nr = avg + (r - avg) * (1 + saturation);
      ng = avg + (g - avg) * (1 + saturation);
      nb = avg + (b - avg) * (1 + saturation);
    }
  } else if (session.tool === 'replace') {
    const source = hexToRgb(S.replaceSource || '#000000');
    const distance = Math.max(Math.abs(r - source.r), Math.abs(g - source.g), Math.abs(b - source.b));
    if (distance > (S.replaceTolerance || 30) * 2.55) return;
    const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    nr = target.r * luminance; ng = target.g * luminance; nb = target.b * luminance;
  }

  data[i] = r + (nr - r) * amount;
  data[i + 1] = g + (ng - g) * amount;
  data[i + 2] = b + (nb - b) * amount;
  data[i + 3] = a + (na - a) * amount;
}

function surroundAverage(data, cx, cy, w, h, radius) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.max(0, cy - radius); y <= Math.min(h - 1, cy + radius); y++) {
    for (let x = Math.max(0, cx - radius); x <= Math.min(w - 1, cx + radius); x++) {
      if (Math.abs(x - cx) < 2 && Math.abs(y - cy) < 2) continue;
      const i = (y * w + x) * 4;
      if (!data[i + 3]) continue;
      r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}
