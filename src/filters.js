// Pure RGBA pixel operations. Images are { data: Uint8ClampedArray, width, height }.

export const FILTER_NAMES = {
  adjustment: [
    'levels', 'curves', 'exposure', 'vibrance', 'temperatureTint',
    'highlightsShadows', 'posterize', 'threshold', 'solarize', 'monochrome',
    'autoBW', 'brightnessContrast', 'hueSaturation',
  ],
  filter: [
    'gaussianBlur', 'motionBlur', 'radialBlur', 'zoomBlur', 'sharpen',
    'superSharp', 'noise', 'denoise', 'grain', 'vignette', 'pixelate',
    'mosaic', 'halftone', 'bloom', 'dropShadow', 'innerShadow', 'outerGlow',
    'innerGlow', 'outline', 'bevel', 'rgbSplit', 'scanlines', 'kaleidoscope',
    'wave', 'fishEye', 'polarCoordinates', 'reflect', 'sobel', 'slice',
    'fringe', 'interference', 'clarity', 'dehaze', 'glamour', 'smooth',
  ],
};

const TAU = Math.PI * 2;
const clamp = (value, min = 0, max = 255) => Math.max(min, Math.min(max, value));
const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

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

function blankImage(img) {
  return { data: new Uint8ClampedArray(img.data.length), width: img.width, height: img.height };
}

function mapColors(img, callback) {
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i += 4) {
    const rgb = callback(img.data[i], img.data[i + 1], img.data[i + 2], i, img.data[i + 3]);
    out.data[i] = rgb[0];
    out.data[i + 1] = rgb[1];
    out.data[i + 2] = rgb[2];
  }
  return out;
}

function levels(img, options) {
  const inputBlack = finite(options.inputBlack, 0);
  const inputWhite = finite(options.inputWhite, 255);
  const gamma = Math.max(0.001, finite(options.gamma, 1));
  const outputBlack = finite(options.outputBlack, 0);
  const outputWhite = finite(options.outputWhite, 255);
  const span = inputWhite - inputBlack;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const normalized = span === 0 ? (i >= inputWhite ? 1 : 0) : clamp((i - inputBlack) / span, 0, 1);
    lut[i] = outputBlack + Math.pow(normalized, 1 / gamma) * (outputWhite - outputBlack);
  }
  return mapColors(img, (r, g, b) => [lut[r], lut[g], lut[b]]);
}

function curves(img, options) {
  const source = Array.isArray(options.points) && options.points.length
    ? options.points
    : [{ x: 0, y: 0 }, { x: 255, y: 255 }];
  const points = source
    .filter(point => point && Number.isFinite(point.x) && Number.isFinite(point.y))
    .map(point => ({ x: clamp(point.x), y: clamp(point.y) }))
    .sort((a, b) => a.x - b.x);
  if (!points.length) return cloneImage(img);

  // Piecewise-linear curves are deterministic and cannot overshoot between points.
  const lut = new Uint8ClampedArray(256);
  let segment = 0;
  for (let x = 0; x < 256; x++) {
    if (x <= points[0].x) {
      lut[x] = points[0].y;
      continue;
    }
    while (segment < points.length - 2 && x > points[segment + 1].x) segment++;
    const a = points[segment];
    const b = points[Math.min(segment + 1, points.length - 1)];
    if (x >= b.x) {
      lut[x] = b.y;
    } else {
      lut[x] = a.y + (x - a.x) * (b.y - a.y) / (b.x - a.x);
    }
  }
  return mapColors(img, (r, g, b) => [lut[r], lut[g], lut[b]]);
}

function exposure(img, options) {
  const factor = Math.pow(2, finite(options.ev, 0));
  return mapColors(img, (r, g, b) => [r * factor, g * factor, b * factor]);
}

function vibrance(img, options) {
  const amount = finite(options.amount, 0) / 100;
  return mapColors(img, (r, g, b) => {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const factor = amount >= 0 ? 1 + amount * (1 - saturation) : 1 + amount;
    const gray = luminance(r, g, b);
    return [gray + (r - gray) * factor, gray + (g - gray) * factor, gray + (b - gray) * factor];
  });
}

function temperatureTint(img, options) {
  const temperature = finite(options.temperature, 0);
  const tint = finite(options.tint, 0);
  // Percentage controls: warm adds red/removes blue; positive tint moves toward magenta.
  return mapColors(img, (r, g, b) => [
    r + temperature * 1.5 + tint * 0.5,
    g - tint * 0.8,
    b - temperature * 1.5 + tint * 0.5,
  ]);
}

function highlightsShadows(img, options) {
  const highlights = finite(options.highlights, 0) / 100;
  const shadows = finite(options.shadows, 0) / 100;
  return mapColors(img, (r, g, b) => {
    const light = luminance(r, g, b) / 255;
    const delta = 255 * (shadows * (1 - light) ** 2 + highlights * light ** 2);
    return [r + delta, g + delta, b + delta];
  });
}

function posterize(img, options) {
  const count = Math.round(clamp(finite(options.levels, 4), 2, 256));
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = Math.round(i / 255 * (count - 1)) / (count - 1) * 255;
  }
  return mapColors(img, (r, g, b) => [lut[r], lut[g], lut[b]]);
}

function threshold(img, options) {
  const value = finite(options.value, 128);
  return mapColors(img, (r, g, b) => {
    const result = luminance(r, g, b) >= value ? 255 : 0;
    return [result, result, result];
  });
}

function solarize(img, options) {
  const value = finite(options.value, 128);
  return mapColors(img, (r, g, b) => [
    r > value ? 255 - r : r,
    g > value ? 255 - g : g,
    b > value ? 255 - b : b,
  ]);
}

function monochrome(img) {
  return mapColors(img, (r, g, b) => {
    const gray = luminance(r, g, b);
    return [gray, gray, gray];
  });
}

function autoBW(img) {
  let min = 255;
  let max = 0;
  for (let i = 0; i < img.data.length; i += 4) {
    if (!img.data[i + 3]) continue;
    const gray = luminance(img.data[i], img.data[i + 1], img.data[i + 2]);
    min = Math.min(min, gray);
    max = Math.max(max, gray);
  }
  if (min > max) return cloneImage(img);
  const span = max - min;
  return mapColors(img, (r, g, b) => {
    const gray = luminance(r, g, b);
    const stretched = span ? (gray - min) * 255 / span : gray;
    return [stretched, stretched, stretched];
  });
}

function brightnessContrast(img, options) {
  const brightness = finite(options.brightness, 0) * 2.55;
  const contrast = 1 + finite(options.contrast, 0) / 100;
  return mapColors(img, (r, g, b) => [
    (r - 128) * contrast + 128 + brightness,
    (g - 128) * contrast + 128 + brightness,
    (b - 128) * contrast + 128 + brightness,
  ]);
}

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  if (max === min) return [0, 0, light];
  const delta = max - min;
  const saturation = light > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue;
  if (max === r) hue = (g - b) / delta + (g < b ? 6 : 0);
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return [hue / 6, saturation, light];
}

function hueChannel(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(hue, saturation, light) {
  hue = ((hue % 1) + 1) % 1;
  if (saturation === 0) {
    const gray = light * 255;
    return [gray, gray, gray];
  }
  const q = light < 0.5 ? light * (1 + saturation) : light + saturation - light * saturation;
  const p = 2 * light - q;
  return [
    hueChannel(p, q, hue + 1 / 3) * 255,
    hueChannel(p, q, hue) * 255,
    hueChannel(p, q, hue - 1 / 3) * 255,
  ];
}

function hueSaturation(img, options) {
  const hue = finite(options.hue, 0) / 360;
  const saturation = 1 + finite(options.saturation, 0) / 100;
  const lightness = finite(options.lightness, 0) / 100;
  return mapColors(img, (r, g, b) => {
    const [h, s, l] = rgbToHsl(r, g, b);
    return hslToRgb(h + hue, clamp(s * saturation, 0, 1), clamp(l + lightness, 0, 1));
  });
}

function kernelRows(kernel, options) {
  if (!Array.isArray(kernel) || !kernel.length) throw new TypeError('Kernel must be a non-empty array');
  if (Array.isArray(kernel[0])) {
    const width = kernel[0].length;
    if (!width || kernel.some(row => !Array.isArray(row) || row.length !== width)) {
      throw new TypeError('Kernel rows must have equal, non-zero lengths');
    }
    return kernel;
  }
  const width = finite(options.width, Math.sqrt(kernel.length));
  const height = finite(options.height, kernel.length / width);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width * height !== kernel.length) {
    throw new TypeError('A flat kernel needs matching integer width and height');
  }
  return Array.from({ length: height }, (_, y) => kernel.slice(y * width, (y + 1) * width));
}

export function convolve(img, kernel, options = {}) {
  validateImage(img);
  options ||= {};
  const rows = kernelRows(kernel, options);
  const kernelHeight = rows.length;
  const kernelWidth = rows[0].length;
  const centerX = Math.floor(kernelWidth / 2);
  const centerY = Math.floor(kernelHeight / 2);
  const sum = rows.flat().reduce((total, value) => total + value, 0);
  const divisor = finite(options.divisor, sum) || 1;
  const bias = finite(options.bias, 0);
  const preserveAlpha = options.preserveAlpha !== false;
  const clampEdges = options.edge !== 'transparent';
  const out = blankImage(img);

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let ky = 0; ky < kernelHeight; ky++) {
        for (let kx = 0; kx < kernelWidth; kx++) {
          let sx = x + kx - centerX;
          let sy = y + ky - centerY;
          if (clampEdges) {
            sx = clamp(sx, 0, img.width - 1);
            sy = clamp(sy, 0, img.height - 1);
          } else if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) {
            continue;
          }
          const weight = rows[ky][kx];
          const source = (sy * img.width + sx) * 4;
          if (preserveAlpha) {
            red += img.data[source] * weight;
            green += img.data[source + 1] * weight;
            blue += img.data[source + 2] * weight;
          } else {
            const a = img.data[source + 3] / 255;
            red += img.data[source] * a * weight;
            green += img.data[source + 1] * a * weight;
            blue += img.data[source + 2] * a * weight;
            alpha += img.data[source + 3] * weight;
          }
        }
      }
      const target = (y * img.width + x) * 4;
      if (preserveAlpha) {
        out.data[target] = red / divisor + bias;
        out.data[target + 1] = green / divisor + bias;
        out.data[target + 2] = blue / divisor + bias;
        out.data[target + 3] = img.data[target + 3];
      } else {
        const outputAlpha = alpha / divisor;
        if (alpha > 0.00001) {
          // Convolution happens on premultiplied RGB; convert back exactly once.
          out.data[target] = red * 255 / alpha + bias;
          out.data[target + 1] = green * 255 / alpha + bias;
          out.data[target + 2] = blue * 255 / alpha + bias;
        }
        out.data[target + 3] = outputAlpha;
      }
    }
  }
  return out;
}

function gaussianKernel(radius) {
  const sigma = Math.max(0.1, radius / 2);
  const values = [];
  for (let i = -radius; i <= radius; i++) values.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  return values;
}

function gaussianBlur(img, options) {
  const radius = Math.max(0, Math.round(finite(options.radius, 1)));
  if (!radius) return cloneImage(img);
  const values = gaussianKernel(radius);
  const horizontal = convolve(img, [values], { preserveAlpha: false });
  return convolve(horizontal, values.map(value => [value]), { preserveAlpha: false });
}

// Bilinear sample in premultiplied space: [premulR, premulG, premulB, alpha].
function samplePremul(img, x, y, edge = 'transparent') {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  let red = 0, green = 0, blue = 0, alpha = 0;
  for (let oy = 0; oy <= 1; oy++) {
    for (let ox = 0; ox <= 1; ox++) {
      let sx = x0 + ox, sy = y0 + oy;
      if (edge === 'clamp') {
        sx = clamp(sx, 0, img.width - 1);
        sy = clamp(sy, 0, img.height - 1);
      } else if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) {
        continue;
      }
      const weight = (ox ? fx : 1 - fx) * (oy ? fy : 1 - fy);
      const source = (sy * img.width + sx) * 4;
      const a = img.data[source + 3];
      alpha += a * weight;
      red += img.data[source] * a / 255 * weight;
      green += img.data[source + 1] * a / 255 * weight;
      blue += img.data[source + 2] * a / 255 * weight;
    }
  }
  return [red, green, blue, alpha];
}

function writePremul(data, target, sample, alphaDivisor = 1) {
  const [red, green, blue, alpha] = sample;
  if (alpha > 0.00001) {
    data[target] = red * 255 / alpha;
    data[target + 1] = green * 255 / alpha;
    data[target + 2] = blue * 255 / alpha;
  }
  data[target + 3] = alpha / alphaDivisor;
}

function straightSample(sample) {
  const [red, green, blue, alpha] = sample;
  return alpha > 0.00001 ? [red * 255 / alpha, green * 255 / alpha, blue * 255 / alpha, alpha] : [0, 0, 0, 0];
}

function spatialMap(img, mapper, edge = 'transparent') {
  const out = blankImage(img);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const [sx, sy] = mapper(x, y);
      writePremul(out.data, (y * img.width + x) * 4, samplePremul(img, sx, sy, edge));
    }
  }
  return out;
}

function sampledBlur(img, steps, mapper) {
  const out = blankImage(img);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const total = [0, 0, 0, 0];
      for (let step = 0; step < steps; step++) {
        const [sx, sy] = mapper(x, y, steps === 1 ? 0 : step / (steps - 1));
        const sample = samplePremul(img, sx, sy);
        for (let c = 0; c < 4; c++) total[c] += sample[c];
      }
      writePremul(out.data, (y * img.width + x) * 4, total, steps);
    }
  }
  return out;
}

function motionBlur(img, options) {
  const distance = finite(options.distance, 5);
  const angle = finite(options.angle, 0) * Math.PI / 180;
  const steps = Math.max(1, Math.min(128, Math.ceil(Math.abs(distance) * 2) + 1));
  const dx = Math.cos(angle) * distance / 2;
  const dy = Math.sin(angle) * distance / 2;
  return sampledBlur(img, steps, (x, y, t) => [x + (t * 2 - 1) * dx, y + (t * 2 - 1) * dy]);
}

function radialBlur(img, options) {
  const amount = finite(options.amount, 10);
  const cx = finite(options.centerX, img.width / 2);
  const cy = finite(options.centerY, img.height / 2);
  const steps = Math.max(1, Math.min(64, Math.ceil(Math.abs(amount) / 2) + 1));
  // Radial blur is a rotational average; zoomBlur handles radial scale blur.
  return sampledBlur(img, steps, (x, y, t) => {
    const dx = x - cx, dy = y - cy;
    const radius = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx) + (t - 0.5) * amount * Math.PI / 180;
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  });
}

function zoomBlur(img, options) {
  const amount = clamp(finite(options.amount, 10), -95, 95) / 100;
  const cx = finite(options.centerX, img.width / 2);
  const cy = finite(options.centerY, img.height / 2);
  const steps = Math.max(1, Math.min(64, Math.ceil(Math.abs(amount) * 40) + 1));
  return sampledBlur(img, steps, (x, y, t) => {
    const scale = 1 - amount * t;
    return [cx + (x - cx) * scale, cy + (y - cy) * scale];
  });
}

function sharpen(img, options) {
  const amount = Math.max(0, finite(options.amount, 50) / 100);
  if (!amount) return cloneImage(img);
  return convolve(img, [
    [0, -amount, 0],
    [-amount, 1 + 4 * amount, -amount],
    [0, -amount, 0],
  ]);
}

function superSharp(img) {
  // A stronger preset of the same local-contrast operation.
  return sharpen(img, { amount: 150 });
}

function noise(img, options) {
  const amount = finite(options.amount, 20);
  return mapColors(img, (r, g, b) => [
    r + (Math.random() * 2 - 1) * amount,
    g + (Math.random() * 2 - 1) * amount,
    b + (Math.random() * 2 - 1) * amount,
  ]);
}

function grain(img, options) {
  const amount = finite(options.amount, 20);
  return mapColors(img, (r, g, b) => {
    const delta = (Math.random() * 2 - 1) * amount;
    return [r + delta, g + delta, b + delta];
  });
}

function denoise(img) {
  const out = cloneImage(img);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const target = (y * img.width + x) * 4;
      if (!img.data[target + 3]) continue;
      const channels = [[], [], []];
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const sx = clamp(x + ox, 0, img.width - 1);
          const sy = clamp(y + oy, 0, img.height - 1);
          const source = (sy * img.width + sx) * 4;
          if (!img.data[source + 3]) continue;
          for (let c = 0; c < 3; c++) channels[c].push(img.data[source + c]);
        }
      }
      for (let c = 0; c < 3; c++) {
        channels[c].sort((a, b) => a - b);
        out.data[target + c] = channels[c][Math.floor(channels[c].length / 2)];
      }
    }
  }
  return out;
}

function vignette(img, options) {
  const amount = finite(options.amount, 50) / 100;
  const cx = (img.width - 1) / 2, cy = (img.height - 1) / 2;
  const maxDistance = Math.hypot(cx, cy) || 1;
  return mapColors(img, (r, g, b, i) => {
    const p = i / 4;
    const x = p % img.width, y = Math.floor(p / img.width);
    const distance = Math.hypot(x - cx, y - cy) / maxDistance;
    const factor = Math.max(0, 1 - amount * distance * distance);
    return [r * factor, g * factor, b * factor];
  });
}

function pixelate(img, options) {
  const size = Math.max(1, Math.round(finite(options.size, 8)));
  const out = blankImage(img);
  for (let by = 0; by < img.height; by += size) {
    for (let bx = 0; bx < img.width; bx += size) {
      const endX = Math.min(img.width, bx + size);
      const endY = Math.min(img.height, by + size);
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let y = by; y < endY; y++) {
        for (let x = bx; x < endX; x++) {
          const source = (y * img.width + x) * 4;
          const a = img.data[source + 3];
          alpha += a;
          red += img.data[source] * a / 255;
          green += img.data[source + 1] * a / 255;
          blue += img.data[source + 2] * a / 255;
        }
      }
      const count = (endX - bx) * (endY - by);
      for (let y = by; y < endY; y++) {
        for (let x = bx; x < endX; x++) {
          writePremul(out.data, (y * img.width + x) * 4, [red, green, blue, alpha], count);
        }
      }
    }
  }
  return out;
}

function halftone(img, options) {
  const size = Math.max(2, Math.round(finite(options.size, 6)));
  const out = cloneImage(img);
  for (let by = 0; by < img.height; by += size) {
    for (let bx = 0; bx < img.width; bx += size) {
      const endX = Math.min(img.width, bx + size);
      const endY = Math.min(img.height, by + size);
      let gray = 0, weight = 0;
      for (let y = by; y < endY; y++) {
        for (let x = bx; x < endX; x++) {
          const i = (y * img.width + x) * 4;
          const a = img.data[i + 3] / 255;
          gray += luminance(img.data[i], img.data[i + 1], img.data[i + 2]) * a;
          weight += a;
        }
      }
      gray = weight ? gray / weight : 0;
      const radius = size * 0.5 * Math.sqrt(1 - gray / 255);
      const cx = (bx + endX - 1) / 2, cy = (by + endY - 1) / 2;
      // Monochrome circular-dot approximation; original alpha is retained per pixel.
      for (let y = by; y < endY; y++) {
        for (let x = bx; x < endX; x++) {
          const value = Math.hypot(x - cx, y - cy) <= radius ? 0 : 255;
          const i = (y * img.width + x) * 4;
          out.data[i] = out.data[i + 1] = out.data[i + 2] = value;
        }
      }
    }
  }
  return out;
}

function bloom(img, options) {
  const cut = finite(options.threshold, 200);
  const amount = finite(options.amount, 50) / 100;
  if (!amount) return cloneImage(img);
  const bright = blankImage(img);
  for (let i = 0; i < img.data.length; i += 4) {
    if (luminance(img.data[i], img.data[i + 1], img.data[i + 2]) < cut) continue;
    bright.data[i] = img.data[i];
    bright.data[i + 1] = img.data[i + 1];
    bright.data[i + 2] = img.data[i + 2];
    bright.data[i + 3] = img.data[i + 3];
  }
  const blurred = gaussianBlur(bright, { radius: Math.max(1, Math.round(Math.abs(amount) * 4)) });
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i += 4) {
    if (!img.data[i + 3]) continue;
    const glow = blurred.data[i + 3] / 255 * amount;
    out.data[i] = img.data[i] + blurred.data[i] * glow;
    out.data[i + 1] = img.data[i + 1] + blurred.data[i + 1] * glow;
    out.data[i + 2] = img.data[i + 2] + blurred.data[i + 2] * glow;
  }
  return out;
}

function parseColor(color) {
  if (Array.isArray(color) || ArrayBuffer.isView(color)) {
    return [finite(color[0], 0), finite(color[1], 0), finite(color[2], 0)];
  }
  if (color && typeof color === 'object') {
    return [finite(color.r, 0), finite(color.g, 0), finite(color.b, 0)];
  }
  if (typeof color === 'string') {
    const hex = color.replace('#', '');
    if (/^[0-9a-f]{3}$/i.test(hex) || /^[0-9a-f]{6}$/i.test(hex)) {
      const full = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
      const value = Number.parseInt(full, 16);
      return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
    }
  }
  return [0, 0, 0];
}

function shiftedColorLayer(img, offsetX, offsetY, color, opacity, invert = false) {
  const layer = blankImage(img);
  const dx = Math.round(offsetX), dy = Math.round(offsetY);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const sx = x - dx, sy = y - dy;
      if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue;
      const source = (sy * img.width + sx) * 4;
      const target = (y * img.width + x) * 4;
      layer.data[target] = color[0];
      layer.data[target + 1] = color[1];
      layer.data[target + 2] = color[2];
      const alpha = invert ? 255 - img.data[source + 3] : img.data[source + 3];
      layer.data[target + 3] = alpha * opacity;
    }
  }
  return layer;
}

function compositeOver(background, foreground) {
  const out = blankImage(background);
  for (let i = 0; i < out.data.length; i += 4) {
    const fa = foreground.data[i + 3] / 255;
    const ba = background.data[i + 3] / 255;
    const alpha = fa + ba * (1 - fa);
    if (alpha > 0.00001) {
      for (let c = 0; c < 3; c++) {
        out.data[i + c] = (foreground.data[i + c] * fa + background.data[i + c] * ba * (1 - fa)) / alpha;
      }
    }
    out.data[i + 3] = alpha * 255;
  }
  return out;
}

function blendInside(img, layer) {
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i += 4) {
    if (!img.data[i + 3]) continue;
    const amount = layer.data[i + 3] / 255;
    out.data[i] = img.data[i] * (1 - amount) + layer.data[i] * amount;
    out.data[i + 1] = img.data[i + 1] * (1 - amount) + layer.data[i + 1] * amount;
    out.data[i + 2] = img.data[i + 2] * (1 - amount) + layer.data[i + 2] * amount;
  }
  return out;
}

function dropShadow(img, options) {
  const opacity = clamp(finite(options.opacity, 50), 0, 100) / 100;
  const layer = shiftedColorLayer(
    img, finite(options.offsetX, 8), finite(options.offsetY, 8),
    parseColor(options.color ?? '#000000'), opacity,
  );
  const blurred = gaussianBlur(layer, { radius: Math.max(0, Math.round(finite(options.blur, 4))) });
  return compositeOver(blurred, img);
}

function innerShadow(img, options) {
  const opacity = clamp(finite(options.opacity, 50), 0, 100) / 100;
  const layer = shiftedColorLayer(
    img, finite(options.offsetX, 4), finite(options.offsetY, 4),
    parseColor(options.color ?? '#000000'), opacity, true,
  );
  const blurred = gaussianBlur(layer, { radius: Math.max(0, Math.round(finite(options.blur, 4))) });
  return blendInside(img, blurred);
}

function outerGlow(img, options) {
  const opacity = clamp(finite(options.opacity, 60), 0, 100) / 100;
  const layer = shiftedColorLayer(img, 0, 0, parseColor(options.color ?? '#ffffff'), opacity);
  const blurred = convolve(layer, [gaussianKernel(Math.max(1, Math.round(finite(options.blur, 8))))], {
    preserveAlpha: false, edge: 'transparent',
  });
  // Use the same two-pass Gaussian as dropShadow, but retain transparency beyond the canvas.
  const vertical = convolve(blurred, gaussianKernel(Math.max(1, Math.round(finite(options.blur, 8)))).map(value => [value]), {
    preserveAlpha: false, edge: 'transparent',
  });
  return compositeOver(vertical, img);
}

function innerGlow(img, options) {
  const opacity = clamp(finite(options.opacity, 60), 0, 100) / 100;
  const blurred = gaussianBlur(img, { radius: Math.max(1, Math.round(finite(options.blur, 8))) });
  const color = parseColor(options.color ?? '#ffffff');
  const layer = blankImage(img);
  for (let i = 0; i < layer.data.length; i += 4) {
    layer.data[i] = color[0];
    layer.data[i + 1] = color[1];
    layer.data[i + 2] = color[2];
    layer.data[i + 3] = Math.max(0, img.data[i + 3] - blurred.data[i + 3]) * opacity;
  }
  return blendInside(img, layer);
}

function outline(img, options) {
  const width = Math.max(0, Math.round(finite(options.width, 1)));
  const color = parseColor(options.color ?? '#000000');
  const layer = blankImage(img);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      let alpha = 0;
      for (let oy = -width; oy <= width; oy++) {
        for (let ox = -width; ox <= width; ox++) {
          const sx = x + ox, sy = y + oy;
          if (sx < 0 || sy < 0 || sx >= img.width || sy >= img.height) continue;
          alpha = Math.max(alpha, img.data[(sy * img.width + sx) * 4 + 3]);
        }
      }
      const target = (y * img.width + x) * 4;
      layer.data[target] = color[0];
      layer.data[target + 1] = color[1];
      layer.data[target + 2] = color[2];
      layer.data[target + 3] = alpha;
    }
  }
  return compositeOver(layer, img);
}

function bevel(img, options) {
  const depth = finite(options.depth, 5);
  const angle = finite(options.angle, 135) * Math.PI / 180;
  const dx = Math.round(Math.cos(angle)), dy = Math.round(Math.sin(angle));
  const out = cloneImage(img);
  const alphaAt = (x, y) => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return 0;
    return img.data[(y * img.width + x) * 4 + 3];
  };
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      const relief = (alphaAt(x - dx, y - dy) - alphaAt(x + dx, y + dy)) / 255 * depth * 12;
      out.data[i] = img.data[i] + relief;
      out.data[i + 1] = img.data[i + 1] + relief;
      out.data[i + 2] = img.data[i + 2] + relief;
    }
  }
  return out;
}

function rgbSplit(img, options) {
  const offset = Math.round(finite(options.offset, 4));
  const out = cloneImage(img);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const target = (y * img.width + x) * 4;
      const redX = x - offset, blueX = x + offset;
      const red = redX >= 0 && redX < img.width ? (y * img.width + redX) * 4 : -1;
      const blue = blueX >= 0 && blueX < img.width ? (y * img.width + blueX) * 4 : -1;
      out.data[target] = red >= 0 && img.data[red + 3] ? img.data[red] : 0;
      out.data[target + 2] = blue >= 0 && img.data[blue + 3] ? img.data[blue + 2] : 0;
    }
  }
  return out;
}

function scanlines(img, options) {
  const spacing = Math.max(1, Math.round(finite(options.spacing, 4)));
  const opacity = clamp(finite(options.opacity, 30), 0, 100) / 100;
  return mapColors(img, (r, g, b, i) => {
    const y = Math.floor(i / 4 / img.width);
    const factor = y % spacing === 0 ? 1 - opacity : 1;
    return [r * factor, g * factor, b * factor];
  });
}

function kaleidoscope(img, options) {
  const segments = Math.max(1, Math.round(finite(options.segments, 6)));
  const sector = TAU / segments;
  const cx = img.width / 2, cy = img.height / 2;
  return spatialMap(img, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const radius = Math.hypot(dx, dy);
    let angle = ((Math.atan2(dy, dx) % sector) + sector) % sector;
    if (angle > sector / 2) angle = sector - angle;
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  });
}

function wave(img, options) {
  const amplitude = finite(options.amplitude, 5);
  const wavelength = Math.max(0.001, Math.abs(finite(options.wavelength, 20)));
  return spatialMap(img, (x, y) => [x + amplitude * Math.sin(TAU * y / wavelength), y]);
}

function fishEye(img, options) {
  const amount = finite(options.amount, 50) / 100;
  const cx = img.width / 2, cy = img.height / 2;
  const radius = Math.max(1, Math.min(img.width, img.height) / 2);
  return spatialMap(img, (x, y) => {
    const dx = (x - cx) / radius, dy = (y - cy) / radius;
    const r = Math.hypot(dx, dy);
    if (r >= 1 || r === 0) return [x, y];
    const sourceRadius = Math.pow(r, Math.max(0.05, 1 + amount));
    const scale = sourceRadius / r * radius;
    return [cx + dx * scale, cy + dy * scale];
  });
}

function polarCoordinates(img) {
  const cx = img.width / 2, cy = img.height / 2;
  const maxRadius = Math.min(cx, cy);
  // Rectangular output encodes angle on X and radius on Y (rectangular-to-polar view).
  return spatialMap(img, (x, y) => {
    const angle = x / Math.max(1, img.width) * TAU - Math.PI;
    const radius = y / Math.max(1, img.height - 1) * maxRadius;
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  });
}

function reflect(img, options) {
  const mode = options.mode ?? 'horizontal';
  return spatialMap(img, (x, y) => {
    let sx = x, sy = y;
    if (mode === 'horizontal' || mode === 'both') sx = img.width - 1 - x;
    if (mode === 'vertical' || mode === 'both') sy = img.height - 1 - y;
    if (mode === 'diagonal') {
      sx = y / Math.max(1, img.height - 1) * (img.width - 1);
      sy = x / Math.max(1, img.width - 1) * (img.height - 1);
    }
    return [sx, sy];
  });
}

function sobel(img) {
  const out = cloneImage(img);
  const grayAt = (x, y) => {
    x = clamp(x, 0, img.width - 1);
    y = clamp(y, 0, img.height - 1);
    const i = (y * img.width + x) * 4;
    return img.data[i + 3] ? luminance(img.data[i], img.data[i + 1], img.data[i + 2]) : 0;
  };
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const tl = grayAt(x - 1, y - 1), tc = grayAt(x, y - 1), tr = grayAt(x + 1, y - 1);
      const ml = grayAt(x - 1, y), mr = grayAt(x + 1, y);
      const bl = grayAt(x - 1, y + 1), bc = grayAt(x, y + 1), br = grayAt(x + 1, y + 1);
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const edge = Math.hypot(gx, gy);
      const i = (y * img.width + x) * 4;
      out.data[i] = out.data[i + 1] = out.data[i + 2] = edge;
    }
  }
  return out;
}

function slice(img, options) {
  const offset = finite(options.offset, 10);
  // Deterministic per-row glitch shifts; X wraps so no pixels are discarded.
  return spatialMap(img, (x, y) => {
    const shift = Math.round(Math.sin(y * 12.9898) * offset);
    return [((x + shift) % img.width + img.width) % img.width, y];
  });
}

function fringe(img, options) {
  const amount = finite(options.amount, 5);
  const cx = img.width / 2, cy = img.height / 2;
  const maxRadius = Math.hypot(cx, cy) || 1;
  const out = cloneImage(img);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const target = (y * img.width + x) * 4;
      if (!img.data[target + 3]) continue;
      const dx = x - cx, dy = y - cy;
      const radius = Math.hypot(dx, dy);
      const shift = amount * radius / maxRadius;
      const ux = radius ? dx / radius : 0, uy = radius ? dy / radius : 0;
      const red = straightSample(samplePremul(img, x + ux * shift, y + uy * shift));
      const blue = straightSample(samplePremul(img, x - ux * shift, y - uy * shift));
      out.data[target] = red[0];
      out.data[target + 2] = blue[2];
    }
  }
  return out;
}

function interference(img, options) {
  const amount = finite(options.amount, 20);
  return mapColors(img, (r, g, b, i) => {
    const p = i / 4, x = p % img.width, y = Math.floor(p / img.width);
    return [
      r + Math.sin((x + y) * 0.35) * amount,
      g + Math.sin((x - y) * 0.27) * amount,
      b + Math.cos((x + y) * 0.19) * amount,
    ];
  });
}

function clarity(img, options) {
  const amount = finite(options.amount, 30) / 100;
  const blurred = gaussianBlur(img, { radius: 3 });
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i += 4) {
    if (!img.data[i + 3]) continue;
    const light = luminance(img.data[i], img.data[i + 1], img.data[i + 2]) / 255;
    const midtone = 4 * light * (1 - light);
    for (let c = 0; c < 3; c++) {
      out.data[i + c] = img.data[i + c] + (img.data[i + c] - blurred.data[i + c]) * amount * midtone;
    }
  }
  return out;
}

function dehaze(img, options) {
  const amount = finite(options.amount, 30) / 100;
  const contrast = 1 + amount * 0.5;
  const saturation = 1 + amount * 0.3;
  // Global contrast/saturation approximation, not a physical atmospheric-scattering model.
  return mapColors(img, (r, g, b) => {
    const gray = luminance(r, g, b);
    return [r, g, b].map(value => {
      const contrasted = (value - 128) * contrast + 128 - amount * 8;
      return gray + (contrasted - gray) * saturation;
    });
  });
}

function glamour(img, options) {
  const amount = clamp(finite(options.amount, 40), 0, 100) / 100;
  const blurred = gaussianBlur(img, { radius: 2 });
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i += 4) {
    if (!img.data[i + 3]) continue;
    const glow = Math.max(0, luminance(img.data[i], img.data[i + 1], img.data[i + 2]) - 180) * amount * 0.2;
    for (let c = 0; c < 3; c++) {
      out.data[i + c] = img.data[i + c] * (1 - amount * 0.65) + blurred.data[i + c] * amount * 0.65 + glow;
    }
  }
  return out;
}

function smooth(img, options) {
  const amount = clamp(finite(options.amount, 50), 0, 100) / 100;
  const blurred = gaussianBlur(img, { radius: 1 });
  const out = cloneImage(img);
  for (let i = 0; i < out.data.length; i += 4) {
    if (!img.data[i + 3]) continue;
    for (let c = 0; c < 3; c++) {
      out.data[i + c] = img.data[i + c] * (1 - amount) + blurred.data[i + c] * amount;
    }
  }
  return out;
}

const adjustments = {
  levels, curves, exposure, vibrance, temperatureTint, highlightsShadows,
  posterize, threshold, solarize, monochrome, autoBW, brightnessContrast, hueSaturation,
};

const filters = {
  gaussianBlur, motionBlur, radialBlur, zoomBlur, sharpen, superSharp,
  noise, denoise, grain, vignette, pixelate,
  mosaic: pixelate,
  halftone, bloom, dropShadow, innerShadow, outerGlow, innerGlow,
  outline, bevel, rgbSplit, scanlines, kaleidoscope, wave, fishEye,
  polarCoordinates, reflect, sobel, slice, fringe, interference,
  clarity, dehaze, glamour, smooth,
};

export function applyAdjustment(img, name, options = {}) {
  validateImage(img);
  const adjustment = adjustments[name];
  if (!adjustment) throw new RangeError(`Unknown adjustment: ${name}`);
  return adjustment(img, options || {});
}

export function applyFilter(img, name, options = {}) {
  validateImage(img);
  const filter = filters[name];
  if (!filter) throw new RangeError(`Unknown filter: ${name}`);
  return filter(img, options || {});
}
