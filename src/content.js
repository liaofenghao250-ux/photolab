import { makeCanvas, makeLayer, ctx2d } from './doc.js';

export function createTextLayer(doc, point, opts) {
  const layer = makeLayer(doc.width, doc.height, opts.text.slice(0, 30) || 'Texto');
  layer.kind = 'text';
  layer.text = { ...opts, x: point.x, y: point.y };
  renderTextLayer(layer);
  return layer;
}

export function renderTextLayer(layer) {
  const t = layer.text;
  if (!t) return;
  const ctx = ctx2d(layer.canvas);
  ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  ctx.font = `${t.italic ? 'italic ' : ''}${t.weight || 400} ${t.size}px ${t.font}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = t.align || 'left';
  const lines = String(t.text || '').split('\n');
  const lineHeight = t.size * (t.lineHeight || 1.2);
  lines.forEach((line, i) => {
    const y = t.y + i * lineHeight;
    if (t.shadow) {
      ctx.save();
      ctx.shadowColor = t.shadowColor || '#00000088';
      ctx.shadowBlur = t.shadowBlur || 8;
      ctx.shadowOffsetX = t.shadowX || 3;
      ctx.shadowOffsetY = t.shadowY || 3;
      ctx.fillStyle = t.color;
      ctx.fillText(line, t.x, y);
      ctx.restore();
    }
    if (t.stroke) {
      ctx.strokeStyle = t.strokeColor || '#000';
      ctx.lineWidth = t.strokeWidth || 2;
      ctx.lineJoin = 'round';
      ctx.strokeText(line, t.x, y);
    }
    ctx.fillStyle = t.color;
    ctx.fillText(line, t.x, y);
  });
}

export function createShapeLayer(doc, rect, opts) {
  const layer = makeLayer(doc.width, doc.height, `Forma ${opts.kind}`);
  layer.kind = 'shape';
  layer.shape = { ...opts, ...rect };
  renderShapeLayer(layer);
  return layer;
}

export function renderShapeLayer(layer) {
  const s = layer.shape;
  if (!s) return;
  const ctx = ctx2d(layer.canvas);
  ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
  traceShape(ctx, s);
  if (s.fill !== false) {
    ctx.fillStyle = s.color;
    ctx.fill();
  }
  if (s.stroke) {
    ctx.strokeStyle = s.strokeColor;
    ctx.lineWidth = s.strokeWidth || 4;
    ctx.stroke();
  }
}

export function traceShape(ctx, s) {
  const { x, y, w, h } = s;
  ctx.beginPath();
  if (s.kind === 'ellipse') {
    ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
  } else if (s.kind === 'line') {
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y + h);
  } else if (s.kind === 'rounded') {
    const r = Math.min(s.radius || 12, Math.abs(w / 2), Math.abs(h / 2));
    ctx.roundRect(x, y, w, h, r);
  } else if (s.kind === 'triangle') {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
  } else if (s.kind === 'star') {
    const cx = x + w / 2, cy = y + h / 2;
    const spikes = 5, outer = Math.min(Math.abs(w), Math.abs(h)) / 2, inner = outer * 0.45;
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 ? inner : outer;
      const a = -Math.PI / 2 + (i * Math.PI) / spikes;
      const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
  } else if (s.kind === 'heart') {
    const cx = x + w / 2, cy = y + h / 2;
    ctx.moveTo(cx, y + h * 0.85);
    ctx.bezierCurveTo(x - w * 0.2, y + h * 0.35, x + w * 0.15, y - h * 0.15, cx, y + h * 0.25);
    ctx.bezierCurveTo(x + w * 0.85, y - h * 0.15, x + w * 1.2, y + h * 0.35, cx, y + h * 0.85);
    ctx.closePath();
  } else {
    ctx.rect(x, y, w, h);
  }
}

export function cloneContent(layer, target) {
  target.kind = layer.kind || 'raster';
  if (layer.text) target.text = { ...layer.text };
  if (layer.shape) target.shape = { ...layer.shape };
  return target;
}
