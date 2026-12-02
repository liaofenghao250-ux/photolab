// Pure RGBA effects. Images are { data: Uint8ClampedArray, width, height }.

const TAU = Math.PI * 2;
const clamp = (value, min = 0, max = 1) => Math.max(min, Math.min(max, value));
const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
const smoothstep = value => value * value * (3 - 2 * value);

function validateImage(img) {
  if (!img || !(img.data instanceof Uint8ClampedArray)) {
    throw new TypeError('Image data must be a Uint8ClampedArray');
  }
  if (!Number.isInteger(img.width) || !Number.isInteger(img.height) || img.width < 0 || img.height < 0) {
    throw new TypeError('Image width and height must be non-negative integers');
  }
  if (img.data.length !== img.width * img.height * 4) {
    throw new RangeError('Image data length does not match its dimensions');
  }
}

function cloneImage(img) {
  return { data: new Uint8ClampedArray(img.data), width: img.width, height: img.height };
}

// Premultiplied interpolation keeps RGB hidden by transparent pixels out of the result.
function sampleBilinear(img, x, y, out, offset) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  let r = 0, g = 0, b = 0, a = 0;
  for (let n = 0; n < 4; n++) {
    const sx = x0 + (n & 1), sy = y0 + (n >> 1);
    const weight = (n & 1 ? fx : 1 - fx) * (n & 2 ? fy : 1 - fy);
    if (!weight || sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue;
    const i = (sy * img.width + sx) * 4;
    const alpha = img.data[i + 3];
    r += img.data[i] * alpha / 255 * weight;
    g += img.data[i + 1] * alpha / 255 * weight;
    b += img.data[i + 2] * alpha / 255 * weight;
    a += alpha * weight;
  }
  if (a > 0) {
    out[offset] = r * 255 / a;
    out[offset + 1] = g * 255 / a;
    out[offset + 2] = b * 255 / a;
    out[offset + 3] = a;
  } else {
    out[offset] = out[offset + 1] = out[offset + 2] = out[offset + 3] = 0;
  }
}

export function liquify(img, options = {}) {
  validateImage(img);
  const mode = options.mode || 'move';
  const modes = ['move', 'grow', 'shrink', 'swirl-cw', 'swirl-ccw', 'restore'];
  if (!modes.includes(mode)) throw new RangeError(`Unknown liquify mode: ${mode}`);
  const out = cloneImage(img);
  const radius = Math.max(0, finite(options.radius, Math.min(img.width, img.height) / 2));
  const strength = clamp(finite(options.strength, 1));
  if (!radius || !strength || !img.data.length) return out;

  let original = null;
  if (mode === 'restore') {
    original = options.original;
    if (!original) return out;
    validateImage(original);
    if (original.width !== img.width || original.height !== img.height) {
      throw new RangeError('Original image dimensions must match');
    }
  }

  const cx = finite(options.cx, (img.width - 1) / 2);
  const cy = finite(options.cy, (img.height - 1) / 2);
  const dx = finite(options.dx, 0), dy = finite(options.dy, 0);
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(img.width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(img.height - 1, Math.ceil(cy + radius));
  const sample = new Uint8ClampedArray(4);

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const ox = x - cx, oy = y - cy;
      const distance = Math.hypot(ox, oy);
      if (distance >= radius) continue;
      const weight = (1 - distance * distance / (radius * radius)) ** 2 * strength;
      let sx = x, sy = y;
      if (mode === 'move') {
        sx -= dx * weight;
        sy -= dy * weight;
      } else if (mode === 'grow' || mode === 'shrink') {
        const scale = mode === 'grow' ? 1 - 0.45 * weight : 1 + 0.45 * weight;
        sx = cx + ox * scale;
        sy = cy + oy * scale;
      } else if (mode === 'swirl-cw' || mode === 'swirl-ccw') {
        const angle = (mode === 'swirl-cw' ? -1 : 1) * Math.PI * 0.75 * weight;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        sx = cx + ox * cos - oy * sin;
        sy = cy + ox * sin + oy * cos;
      }
      const i = (y * img.width + x) * 4;
      if (mode === 'restore') {
        sampleBilinear(original, x, y, sample, 0);
        const baseAlpha = out.data[i + 3], sampleAlpha = sample[3];
        const alpha = baseAlpha + (sampleAlpha - baseAlpha) * weight;
        if (alpha > 0) {
          for (let c = 0; c < 3; c++) {
            out.data[i + c] = (out.data[i + c] * baseAlpha * (1 - weight) + sample[c] * sampleAlpha * weight) / alpha;
          }
          out.data[i + 3] = alpha;
        } else {
          out.data[i] = out.data[i + 1] = out.data[i + 2] = out.data[i + 3] = 0;
        }
      } else {
        sampleBilinear(img, sx, sy, out.data, i);
      }
    }
  }
  return out;
}

function blurMask(mode, x, y, cx, cy, radius, invert) {
  let value;
  if (mode === 'radial') {
    const distance = Math.hypot(x - cx, y - cy);
    value = radius ? clamp(distance / radius) : (distance > 0 ? 1 : 0);
  } else if (mode === 'linear') {
    value = radius ? clamp((x - cx + radius) / (2 * radius)) : (x > cx ? 1 : 0);
  } else {
    const distance = Math.abs(y - cy);
    value = radius ? clamp(distance / radius) : (distance > 0 ? 1 : 0);
  }
  value = smoothstep(value);
  return invert ? 1 - value : value;
}

// Separable normalized Gaussian, stored as premultiplied RGB plus alpha.
function gaussianBlur(img, amount) {
  const radius = Math.max(1, Math.ceil(amount));
  const sigma = Math.max(0.5, amount / 2);
  const kernel = new Float64Array(radius * 2 + 1);
  for (let d = -radius; d <= radius; d++) kernel[d + radius] = Math.exp(-d * d / (2 * sigma * sigma));
  const horizontal = new Float64Array(img.data.length);
  const blurred = new Float64Array(img.data.length);

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      let r = 0, g = 0, b = 0, a = 0, total = 0;
      for (let d = -radius; d <= radius; d++) {
        const sx = x + d;
        if (sx < 0 || sx >= img.width) continue;
        const weight = kernel[d + radius];
        const i = (y * img.width + sx) * 4;
        const alpha = img.data[i + 3];
        r += img.data[i] * alpha / 255 * weight;
        g += img.data[i + 1] * alpha / 255 * weight;
        b += img.data[i + 2] * alpha / 255 * weight;
        a += alpha * weight;
        total += weight;
      }
      const i = (y * img.width + x) * 4;
      horizontal[i] = r / total;
      horizontal[i + 1] = g / total;
      horizontal[i + 2] = b / total;
      horizontal[i + 3] = a / total;
    }
  }

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      let r = 0, g = 0, b = 0, a = 0, total = 0;
      for (let d = -radius; d <= radius; d++) {
        const sy = y + d;
        if (sy < 0 || sy >= img.height) continue;
        const weight = kernel[d + radius];
        const i = (sy * img.width + x) * 4;
        r += horizontal[i] * weight;
        g += horizontal[i + 1] * weight;
        b += horizontal[i + 2] * weight;
        a += horizontal[i + 3] * weight;
        total += weight;
      }
      const i = (y * img.width + x) * 4;
      blurred[i] = r / total;
      blurred[i + 1] = g / total;
      blurred[i + 2] = b / total;
      blurred[i + 3] = a / total;
    }
  }
  return blurred;
}

export function focusBlur(img, options = {}) {
  validateImage(img);
  const mode = options.mode || 'radial';
  if (!['radial', 'linear', 'symmetric'].includes(mode)) {
    throw new RangeError(`Unknown focus blur mode: ${mode}`);
  }
  const out = cloneImage(img);
  const amount = Math.max(0, finite(options.amount, 8));
  if (!amount || !img.data.length) return out;
  const blurred = gaussianBlur(img, amount);
  const cx = finite(options.cx, (img.width - 1) / 2);
  const cy = finite(options.cy, (img.height - 1) / 2);
  const radius = Math.max(0, finite(options.radius, Math.min(img.width, img.height) / 2));
  const invert = Boolean(options.invert);

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const mask = blurMask(mode, x, y, cx, cy, radius, invert);
      if (!mask) continue;
      const i = (y * img.width + x) * 4;
      const baseAlpha = img.data[i + 3], blurredAlpha = blurred[i + 3];
      const alpha = baseAlpha * (1 - mask) + blurredAlpha * mask;
      if (alpha > 0) {
        for (let c = 0; c < 3; c++) {
          const base = img.data[i + c] * baseAlpha / 255;
          out.data[i + c] = (base * (1 - mask) + blurred[i + c] * mask) * 255 / alpha;
        }
        out.data[i + 3] = alpha;
      } else {
        out.data[i] = out.data[i + 1] = out.data[i + 2] = out.data[i + 3] = 0;
      }
    }
  }
  return out;
}

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

const STAR = Array.from({ length: 10 }, (_, i) => {
  const angle = -Math.PI / 2 + i * Math.PI / 5;
  const radius = i % 2 ? 0.42 : 1;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
});
const HEXAGON = Array.from({ length: 6 }, (_, i) => {
  const angle = -Math.PI / 2 + i * Math.PI / 3;
  return [Math.cos(angle), Math.sin(angle)];
});
const GLIMMER = [
  [0, -1], [0.18, -0.18], [1, 0], [0.18, 0.18],
  [0, 1], [-0.18, 0.18], [-1, 0], [-0.18, -0.18],
];

function inPolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function inShape(shape, x, y) {
  if (shape === 'circle') return x * x + y * y <= 1;
  if (shape === 'square') return Math.abs(x) <= 1 && Math.abs(y) <= 1;
  if (shape === 'triangle') return y >= -1 && y <= 1 && Math.abs(x) <= (y + 1) / 2;
  if (shape === 'cross') return Math.abs(x) <= 0.34 || Math.abs(y) <= 0.34;
  if (shape === 'heart') {
    const hy = -y;
    return (x * x + hy * hy - 1) ** 3 - x * x * hy ** 3 <= 0;
  }
  return inPolygon(shape === 'star' ? STAR : shape === 'hexagon' ? HEXAGON : GLIMMER, x, y);
}

function blendPixel(data, i, r, g, b, a) {
  if (a <= 0) return;
  const sourceAlpha = clamp(a, 0, 255) / 255;
  const destinationAlpha = data[i + 3] / 255;
  const alpha = sourceAlpha + destinationAlpha * (1 - sourceAlpha);
  if (!alpha) {
    data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0;
    return;
  }
  data[i] = (r * sourceAlpha + data[i] * destinationAlpha * (1 - sourceAlpha)) / alpha;
  data[i + 1] = (g * sourceAlpha + data[i + 1] * destinationAlpha * (1 - sourceAlpha)) / alpha;
  data[i + 2] = (b * sourceAlpha + data[i + 2] * destinationAlpha * (1 - sourceAlpha)) / alpha;
  data[i + 3] = alpha * 255;
}

function drawParticle(img, x, y, size, angle, shape, color) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const minX = Math.max(0, Math.floor(x - size - 1));
  const maxX = Math.min(img.width - 1, Math.ceil(x + size + 1));
  const minY = Math.max(0, Math.floor(y - size - 1));
  const maxY = Math.min(img.height - 1, Math.ceil(y + size + 1));
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const ox = px - x, oy = py - y;
      const lx = (ox * cos + oy * sin) / size;
      const ly = (-ox * sin + oy * cos) / size;
      if (inShape(shape, lx, ly)) {
        blendPixel(img.data, (py * img.width + px) * 4, ...color);
      }
    }
  }
}

export function disperse(img, options = {}) {
  validateImage(img);
  const shape = options.shape || 'circle';
  const shapes = ['circle', 'square', 'triangle', 'cross', 'star', 'heart', 'hexagon', 'glimmer'];
  if (!shapes.includes(shape)) throw new RangeError(`Unknown disperse shape: ${shape}`);
  const out = cloneImage(img);
  const count = Math.max(0, Math.floor(finite(options.count, 200)));
  const radius = Math.max(0, finite(options.radius, Math.min(img.width, img.height) / 2));
  if (!count || !img.data.length) return out;
  const cx = finite(options.cx, (img.width - 1) / 2);
  const cy = finite(options.cy, (img.height - 1) / 2);
  const sources = [];
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(img.width - 1, Math.ceil(cx + radius));
  const minY = Math.max(0, Math.floor(cy - radius));
  const maxY = Math.min(img.height - 1, Math.ceil(cy + radius));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const i = (y * img.width + x) * 4;
      if (Math.hypot(x - cx, y - cy) <= radius && img.data[i + 3]) sources.push([x, y, i]);
    }
  }
  if (!sources.length) return out;

  const random = createRng(Math.trunc(finite(options.seed, 1)));
  const particles = [];
  for (let n = 0; n < count; n++) {
    const [sx, sy, sourceIndex] = sources[Math.floor(random() * sources.length)];
    const angle = Math.atan2(sy - cy, sx - cx) + (random() - 0.5) * 1.5;
    const travel = radius * (0.35 + random() * 1.25);
    const color = [
      img.data[sourceIndex], img.data[sourceIndex + 1], img.data[sourceIndex + 2],
      img.data[sourceIndex + 3] * (0.55 + random() * 0.45),
    ];
    particles.push({
      sourceIndex,
      x: sx + Math.cos(angle) * travel,
      y: sy + Math.sin(angle) * travel,
      size: Math.max(0.75, radius * (0.025 + random() * 0.055)),
      rotation: random() * TAU,
      color,
    });
  }
  for (const particle of particles) out.data.fill(0, particle.sourceIndex, particle.sourceIndex + 4);
  for (const particle of particles) {
    drawParticle(out, particle.x, particle.y, particle.size, particle.rotation, shape, particle.color);
  }
  return out;
}

function grain(x, y) {
  let value = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  value = Math.imul(value ^ value >>> 13, 1274126177);
  return ((value ^ value >>> 16) >>> 0) / 4294967295;
}

function drawStamp(img, x, y, radius, color, alpha, textured = false) {
  const minX = Math.max(0, Math.floor(x - radius - 1));
  const maxX = Math.min(img.width - 1, Math.ceil(x + radius + 1));
  const minY = Math.max(0, Math.floor(y - radius - 1));
  const maxY = Math.min(img.height - 1, Math.ceil(y + radius + 1));
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      const distance = Math.hypot(px - x, py - y);
      let coverage = clamp(radius + 0.5 - distance);
      if (textured) coverage *= 0.45 + 0.55 * grain(px, py);
      if (coverage) {
        blendPixel(img.data, (py * img.width + px) * 4, color[0], color[1], color[2], alpha * coverage);
      }
    }
  }
}

function strokeLine(img, a, b, radius, color, alpha) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(length / Math.max(0.5, radius)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    drawStamp(img, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, radius, color, alpha);
  }
}

function strokeSamples(points, spacing) {
  if (points.length === 1) return [{ ...points[0], t: 0 }];
  const lengths = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const length = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    lengths.push(length);
    total += length;
  }
  if (!total) return [{ ...points[0], t: 0 }];
  const samples = [];
  let traveled = 0;
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i];
    if (!length) continue;
    const steps = Math.max(1, Math.ceil(length / spacing));
    for (let step = 0; step < steps; step++) {
      const local = step / steps;
      samples.push({
        x: points[i].x + (points[i + 1].x - points[i].x) * local,
        y: points[i].y + (points[i + 1].y - points[i].y) * local,
        t: (traveled + length * local) / total,
      });
    }
    traveled += length;
  }
  samples.push({ ...points[points.length - 1], t: 1 });
  return samples;
}

export function artisticBrush(img, options = {}) {
  validateImage(img);
  const mode = options.mode || 'ink';
  if (!['ink', 'web', 'crayon', 'tail'].includes(mode)) {
    throw new RangeError(`Unknown artistic brush mode: ${mode}`);
  }
  const out = cloneImage(img);
  const size = Math.max(0, finite(options.size, 10));
  const points = Array.isArray(options.points)
    ? options.points.filter(point => point && Number.isFinite(point.x) && Number.isFinite(point.y))
    : [];
  if (!size || !points.length || !img.data.length) return out;
  const suppliedColor = options.color || [0, 0, 0, 255];
  const color = [0, 1, 2, 3].map(i => clamp(finite(suppliedColor[i], i === 3 ? 255 : 0), 0, 255));
  const radius = size / 2;
  const samples = strokeSamples(points, Math.max(0.4, radius * 0.3));
  const random = createRng(0xA17B013);

  if (mode === 'ink') {
    for (const point of samples) drawStamp(out, point.x, point.y, radius, color, color[3]);
  } else if (mode === 'web') {
    const lineRadius = Math.max(0.4, radius * 0.35);
    for (const point of samples) drawStamp(out, point.x, point.y, lineRadius, color, color[3] * 0.9);
    for (let i = 4; i < samples.length; i += 4) {
      const previous = samples[i - 1 - Math.floor(random() * Math.min(i, 12))];
      strokeLine(out, samples[i], previous, Math.max(0.35, radius * 0.12), color, color[3] * 0.3);
    }
  } else if (mode === 'crayon') {
    for (const point of samples) {
      for (let layer = 0; layer < 3; layer++) {
        const angle = random() * TAU;
        const offset = random() * radius * 0.55;
        drawStamp(
          out, point.x + Math.cos(angle) * offset, point.y + Math.sin(angle) * offset,
          radius * (0.55 + random() * 0.35), color, color[3] * (0.18 + random() * 0.18), true,
        );
      }
    }
  } else {
    for (const point of samples) {
      drawStamp(out, point.x, point.y, radius * (1 - 0.8 * point.t), color, color[3] * (1 - 0.6 * point.t));
    }
  }
  return out;
}
