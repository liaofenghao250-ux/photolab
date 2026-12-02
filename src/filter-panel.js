import { S, activeLayer, invalidate, refresh, setHint } from './state.js';
import { ctx2d, makeCanvas, pushHistory } from './doc.js';
import { FILTER_NAMES, applyAdjustment, applyFilter } from './filters.js';
import { focusBlur, disperse } from './effects.js';

const range = (key, label, min, max, value, step = 1) => ({ key, label, min, max, value, step });
const color = (key, label, value) => ({ key, label, value, color: true });

export const FILTER_OPTIONS = {
  levels: [range('inputBlack', 'Negro entrada', 0, 255, 0), range('inputWhite', 'Blanco entrada', 0, 255, 255), range('gamma', 'Gamma', 0.1, 4, 1, 0.05), range('outputBlack', 'Negro salida', 0, 255, 0), range('outputWhite', 'Blanco salida', 0, 255, 255)],
  curves: [],
  exposure: [range('ev', 'Exposición EV', -3, 3, 0, 0.1)],
  vibrance: [range('amount', 'Vibrancia', -100, 100, 30)],
  temperatureTint: [range('temperature', 'Temperatura', -100, 100, 0), range('tint', 'Tinte', -100, 100, 0)],
  highlightsShadows: [range('highlights', 'Altas luces', -100, 100, 0), range('shadows', 'Sombras', -100, 100, 0)],
  posterize: [range('levels', 'Niveles', 2, 32, 4)],
  threshold: [range('value', 'Umbral', 0, 255, 128)],
  solarize: [range('value', 'Umbral', 0, 255, 128)],
  brightnessContrast: [range('brightness', 'Brillo', -100, 100, 0), range('contrast', 'Contraste', -100, 100, 0)],
  hueSaturation: [range('hue', 'Tono', -180, 180, 0), range('saturation', 'Saturación', -100, 100, 0), range('lightness', 'Luminosidad', -100, 100, 0)],
  gaussianBlur: [range('radius', 'Radio', 1, 40, 5)],
  motionBlur: [range('distance', 'Distancia', 1, 100, 15), range('angle', 'Ángulo', 0, 360, 0)],
  radialBlur: [range('amount', 'Cantidad', 1, 20, 4)],
  zoomBlur: [range('amount', 'Cantidad', 1, 30, 8)],
  sharpen: [range('amount', 'Cantidad', 0, 5, 1, 0.1)],
  noise: [range('amount', 'Cantidad', 1, 100, 20)],
  grain: [range('amount', 'Cantidad', 1, 100, 20)],
  vignette: [range('amount', 'Cantidad', 0, 100, 50)],
  pixelate: [range('size', 'Tamaño', 2, 80, 12)],
  mosaic: [range('size', 'Tamaño', 2, 80, 12)],
  halftone: [range('size', 'Tamaño', 2, 30, 6)],
  bloom: [range('threshold', 'Umbral', 0, 255, 200), range('amount', 'Cantidad', 0, 5, 1, 0.1)],
  dropShadow: [range('offsetX', 'Desplazamiento X', -50, 50, 8), range('offsetY', 'Desplazamiento Y', -50, 50, 8), range('blur', 'Desenfoque', 0, 40, 8), range('opacity', 'Opacidad', 0, 100, 60), color('color', 'Color', '#000000')],
  innerShadow: [range('offsetX', 'Desplazamiento X', -50, 50, 8), range('offsetY', 'Desplazamiento Y', -50, 50, 8), range('blur', 'Desenfoque', 0, 40, 8), range('opacity', 'Opacidad', 0, 100, 60)],
  outerGlow: [range('blur', 'Desenfoque', 1, 40, 12), range('opacity', 'Opacidad', 0, 100, 70), color('color', 'Color', '#ffffff')],
  innerGlow: [range('blur', 'Desenfoque', 1, 40, 12), range('opacity', 'Opacidad', 0, 100, 70), color('color', 'Color', '#ffffff')],
  outline: [range('width', 'Grosor', 1, 30, 4), color('color', 'Color', '#000000')],
  bevel: [range('depth', 'Profundidad', 1, 30, 8), range('angle', 'Ángulo', 0, 360, 45)],
  rgbSplit: [range('offset', 'Separación', 1, 40, 6)],
  scanlines: [range('spacing', 'Espaciado', 2, 30, 4), range('opacity', 'Opacidad', 0, 100, 30)],
  kaleidoscope: [range('segments', 'Segmentos', 2, 24, 8)],
  wave: [range('amplitude', 'Amplitud', 1, 80, 12), range('wavelength', 'Longitud', 2, 200, 40)],
  fishEye: [range('amount', 'Cantidad', 0, 100, 50)],
  slice: [range('offset', 'Desplazamiento', -100, 100, 20)],
  fringe: [range('amount', 'Cantidad', 1, 50, 8)],
  interference: [range('amount', 'Cantidad', 1, 100, 20)],
  clarity: [range('amount', 'Cantidad', 0, 100, 40)],
  dehaze: [range('amount', 'Cantidad', 0, 100, 40)],
  glamour: [range('amount', 'Cantidad', 0, 100, 40)],
  smooth: [range('amount', 'Cantidad', 0, 100, 40)],
  focusBlur: [range('amount', 'Desenfoque', 1, 30, 8), range('radius', 'Radio', 10, 1000, 200), range('cx', 'Centro X', 0, 4000, 0), range('cy', 'Centro Y', 0, 4000, 0)],
  disperse: [range('count', 'Partículas', 10, 2000, 200), range('radius', 'Radio', 10, 1000, 150), range('cx', 'Centro X', 0, 4000, 0), range('cy', 'Centro Y', 0, 4000, 0)],
  denoise: [range('amount', 'Cantidad', 1, 10, 3)],
  reflect: [],
  sobel: [],
  polarCoordinates: [],
  superSharp: [],
  monochrome: [],
  autoBW: [],
};

const LABELS = {
  levels: 'Niveles', curves: 'Curvas', exposure: 'Exposición', vibrance: 'Vibrancia',
  temperatureTint: 'Temperatura y tinte', highlightsShadows: 'Luces y sombras',
  posterize: 'Posterizar', threshold: 'Umbral', solarize: 'Solarizar', monochrome: 'Monocromo',
  autoBW: 'Auto B&W', brightnessContrast: 'Brillo y contraste', hueSaturation: 'Tono y saturación',
  gaussianBlur: 'Desenfoque gaussiano', motionBlur: 'Desenfoque de movimiento', radialBlur: 'Desenfoque radial',
  zoomBlur: 'Desenfoque de zoom', sharpen: 'Enfocar', superSharp: 'Súper enfoque', noise: 'Ruido',
  denoise: 'Quitar ruido', grain: 'Grano', vignette: 'Viñeta', pixelate: 'Pixelar', mosaic: 'Mosaico',
  halftone: 'Semitono', bloom: 'Bloom', dropShadow: 'Sombra exterior', innerShadow: 'Sombra interior',
  outerGlow: 'Resplandor exterior', innerGlow: 'Resplandor interior', outline: 'Contorno', bevel: 'Bisel',
  rgbSplit: 'Separación RGB', scanlines: 'Líneas de escaneo', kaleidoscope: 'Caleidoscopio', wave: 'Onda',
  fishEye: 'Ojo de pez', polarCoordinates: 'Coordenadas polares', reflect: 'Reflejo', sobel: 'Sobel',
  slice: 'Cortes', fringe: 'Franja', interference: 'Interferencia', clarity: 'Claridad', dehaze: 'Quitar neblina',
  glamour: 'Glamour', smooth: 'Suavizar', focusBlur: 'Focus / Bokeh', disperse: 'Dispersión',
};

let currentFamily = 'filter';
let currentName = 'gaussianBlur';

export function initFilterPanel() {
  const family = document.getElementById('filter-family');
  const name = document.getElementById('filter-name');
  if (!family || !name) return;
  family.onchange = () => {
    currentFamily = family.value;
    currentName = FILTER_NAMES[currentFamily][0];
    renderNames();
  };
  name.onchange = () => {
    currentName = name.value;
    renderOptions();
  };
  document.getElementById('filter-apply').onclick = applyCurrent;
  renderNames();
}

function renderNames() {
  const family = document.getElementById('filter-family');
  const name = document.getElementById('filter-name');
  family.value = currentFamily;
  name.innerHTML = '';
  const names = currentFamily === 'filter' ? [...FILTER_NAMES.filter, 'focusBlur', 'disperse'] : FILTER_NAMES[currentFamily];
  for (const key of names) {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = LABELS[key] || key;
    name.appendChild(option);
  }
  name.value = currentName;
  renderOptions();
}

function renderOptions() {
  const container = document.getElementById('filter-options');
  container.innerHTML = '';
  const definitions = FILTER_OPTIONS[currentName] || [];
  if (!definitions.length) {
    container.innerHTML = '<p class="hint">Sin parámetros. Se aplica sobre la capa activa o la selección.</p>';
    if (currentName === 'curves') renderCurves(container);
    return;
  }
  for (const def of definitions) {
    const label = document.createElement('label');
    if (def.color) {
      label.innerHTML = `<span>${def.label}</span><input type="color" data-key="${def.key}" value="${def.value}">`;
    } else {
      label.innerHTML = `<div class="head"><span>${def.label}</span><output>${def.value}</output></div><input type="range" data-key="${def.key}" min="${def.min}" max="${def.max}" step="${def.step}" value="${def.value}">`;
      const input = label.querySelector('input');
      input.oninput = () => { label.querySelector('output').textContent = input.value; };
    }
    container.appendChild(label);
  }
}

function renderCurves(container) {
  const select = document.createElement('select');
  select.innerHTML = '<option value="linear">Lineal</option><option value="contrast">Contraste suave</option><option value="fade">Desvanecido</option><option value="invert">Invertir</option>';
  select.onchange = () => { container.dataset.curve = select.value; };
  container.appendChild(select);
  container.dataset.curve = 'linear';
}

function currentOptions() {
  const options = {};
  document.querySelectorAll('#filter-options [data-key]').forEach(input => {
    options[input.dataset.key] = input.type === 'color' ? input.value : Number(input.value);
  });
  if (currentName === 'curves') {
    const curves = {
      linear: [{ x: 0, y: 0 }, { x: 255, y: 255 }],
      contrast: [{ x: 0, y: 0 }, { x: 64, y: 40 }, { x: 192, y: 215 }, { x: 255, y: 255 }],
      fade: [{ x: 0, y: 35 }, { x: 128, y: 160 }, { x: 255, y: 220 }],
      invert: [{ x: 0, y: 255 }, { x: 255, y: 0 }],
    };
    options.points = curves[document.getElementById('filter-options').dataset.curve || 'linear'];
  }
  return options;
}

function applyCurrent() {
  const layer = activeLayer();
  if (!layer || layer.locked) return;
  const ctx = ctx2d(layer.canvas);
  const input = ctx.getImageData(0, 0, S.doc.width, S.doc.height);
  const options = currentOptions();
  if (['focusBlur', 'disperse'].includes(currentName)) {
    if (!options.cx) options.cx = S.doc.width / 2;
    if (!options.cy) options.cy = S.doc.height / 2;
  }
  const operation = currentFamily === 'filter' ? applyFilter : applyAdjustment;
  const output = currentName === 'focusBlur' ? focusBlur(input, options)
    : currentName === 'disperse' ? disperse(input, options)
    : operation(input, currentName, options);
  const filtered = makeCanvas(S.doc.width, S.doc.height);
  ctx2d(filtered).putImageData(new ImageData(output.data, output.width, output.height), 0, 0);

  if (S.selection) {
    const masked = makeCanvas(S.doc.width, S.doc.height);
    const mc = ctx2d(masked);
    mc.drawImage(filtered, 0, 0);
    mc.globalCompositeOperation = 'destination-in';
    mc.drawImage(S.selection.canvas, 0, 0);
    ctx.drawImage(masked, 0, 0);
  } else {
    layer.canvas = filtered;
  }
  pushHistory(LABELS[currentName] || currentName);
  invalidate();
  refresh();
  setHint(`${LABELS[currentName] || currentName} aplicado`);
}
