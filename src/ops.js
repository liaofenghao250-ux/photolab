// Pure helpers: pixel math and geometry. No DOM/canvas so node can test them.

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rectFromPoints(x0, y0, x1, y1, docW, docH) {
  let x = Math.floor(Math.min(x0, x1));
  let y = Math.floor(Math.min(y0, y1));
  let w = Math.ceil(Math.abs(x1 - x0));
  let h = Math.ceil(Math.abs(y1 - y0));
  x = clamp(x, 0, docW);
  y = clamp(y, 0, docH);
  w = clamp(w, 0, docW - x);
  h = clamp(h, 0, docH - y);
  return { x, y, w, h };
}

// Contiguous flood selection over RGBA bytes. Returns Uint8Array mask (1 = match).
export function floodMask(data, width, height, sx, sy, tolerance) {
  if (sx < 0 || sy < 0 || sx >= width || sy >= height) return new Uint8Array(0);
  const mask = new Uint8Array(width * height);
  const start = (sy * width + sx) * 4;
  const tr = data[start], tg = data[start + 1], tb = data[start + 2], ta = data[start + 3];
  const limit = (tolerance / 100) * 255;
  const stack = [sx, sy];

  while (stack.length) {
    const y = stack.pop();
    const x = stack.pop();
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const p = y * width + x;
    if (mask[p]) continue;
    const i = p * 4;
    const dr = Math.abs(data[i] - tr);
    const dg = Math.abs(data[i + 1] - tg);
    const db = Math.abs(data[i + 2] - tb);
    const da = Math.abs(data[i + 3] - ta);
    // Alpha mismatch (transparent vs opaque) dominates the distance.
    if (Math.max(dr, dg, db, da) > limit) continue;

    // Fill the horizontal run, then seed the rows above and below.
    let xl = x;
    while (xl > 0 && !mask[y * width + xl - 1] && closeAt(data, (y * width + xl - 1) * 4, tr, tg, tb, ta, limit)) xl--;
    let xr = x;
    while (xr < width - 1 && !mask[y * width + xr + 1] && closeAt(data, (y * width + xr + 1) * 4, tr, tg, tb, ta, limit)) xr++;
    for (let cx = xl; cx <= xr; cx++) {
      mask[y * width + cx] = 1;
      if (y > 0) stack.push(cx, y - 1);
      if (y < height - 1) stack.push(cx, y + 1);
    }
  }
  return mask;
}

function closeAt(data, i, tr, tg, tb, ta, limit) {
  return (
    Math.abs(data[i] - tr) <= limit &&
    Math.abs(data[i + 1] - tg) <= limit &&
    Math.abs(data[i + 2] - tb) <= limit &&
    Math.abs(data[i + 3] - ta) <= limit
  );
}

export function boundsOfMask(mask, width, height) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

// Unit boundary edges of a mask, for marching-ants outlines.
export function maskEdges(mask, width, height) {
  const segs = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      if (x === 0 || !mask[y * width + x - 1]) segs.push(x, y, x, y + 1);
      if (x === width - 1 || !mask[y * width + x + 1]) segs.push(x + 1, y, x + 1, y + 1);
      if (y === 0 || !mask[(y - 1) * width + x]) segs.push(x, y, x + 1, y);
      if (y === height - 1 || !mask[(y + 1) * width + x]) segs.push(x, y + 1, x + 1, y + 1);
    }
  }
  return segs;
}

// Flood-fill paint into an RGBA buffer, restricted by an optional mask.
export function paintFlood(data, width, height, sx, sy, tolerance, rgb, regionMask) {
  const target = floodMask(data, width, height, sx, sy, tolerance);
  let count = 0;
  for (let p = 0; p < target.length; p++) {
    if (!target[p]) continue;
    if (regionMask && !regionMask[p]) continue;
    const i = p * 4;
    data[i] = rgb.r;
    data[i + 1] = rgb.g;
    data[i + 2] = rgb.b;
    data[i + 3] = 255;
    count++;
  }
  return count;
}

export function filterString(v) {
  const parts = [];
  if (v.brightness) parts.push(`brightness(${1 + v.brightness / 100})`);
  if (v.contrast) parts.push(`contrast(${1 + v.contrast / 100})`);
  if (v.saturate) parts.push(`saturate(${1 + v.saturate / 100})`);
  if (v.hue) parts.push(`hue-rotate(${v.hue}deg)`);
  if (v.blur) parts.push(`blur(${v.blur}px)`);
  if (v.gray) parts.push('grayscale(1)');
  if (v.sepia) parts.push('sepia(1)');
  if (v.invert) parts.push('invert(1)');
  return parts.length ? parts.join(' ') : 'none';
}

export function fitRect(srcW, srcH, dstW, dstH) {
  const scale = Math.min(dstW / srcW, dstH / srcH, 1);
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));
  return { x: Math.round((dstW - w) / 2), y: Math.round((dstH - h) / 2), w, h };
}
