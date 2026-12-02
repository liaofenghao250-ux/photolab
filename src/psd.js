const PSD_TO_CANVAS = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color dodge': 'color-dodge',
  'color burn': 'color-burn',
  'hard light': 'hard-light',
  'soft light': 'soft-light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
};

const CANVAS_TO_PSD = Object.fromEntries(
  Object.entries(PSD_TO_CANVAS).map(([psd, canvas]) => [canvas, psd]),
);

function library() {
  if (!globalThis.agPsd) {
    throw new Error('ag-psd no está cargado; incluye vendor/ag-psd.bundle.js antes de usar PSD');
  }
  return globalThis.agPsd;
}

function toImageData(ctx, source) {
  const output = ctx.createImageData(source.width, source.height);
  const src = source.data;
  const dst = output.data;

  if (src instanceof Float32Array) {
    for (let i = 0; i < src.length; i += 4) {
      dst[i] = Math.round(Math.pow(src[i], 1 / 2.2) * 255);
      dst[i + 1] = Math.round(Math.pow(src[i + 1], 1 / 2.2) * 255);
      dst[i + 2] = Math.round(Math.pow(src[i + 2], 1 / 2.2) * 255);
      dst[i + 3] = Math.round(src[i + 3] * 255);
    }
  } else if (src instanceof Uint16Array) {
    for (let i = 0; i < src.length; i++) dst[i] = src[i] >>> 8;
  } else {
    dst.set(src);
  }
  return output;
}

function documentCanvas(makeCanvas, width, height, source, left = 0, top = 0, background = null) {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');

  if (background !== null) {
    const base = ctx.createImageData(width, height);
    for (let i = 0; i < base.data.length; i += 4) {
      base.data[i] = base.data[i + 1] = base.data[i + 2] = background;
      base.data[i + 3] = 255;
    }
    ctx.putImageData(base, 0, 0);
  }
  if (source) ctx.putImageData(toImageData(ctx, source), left, top);
  return canvas;
}

export async function importPSD(arrayBuffer, makeCanvas) {
  const agPsd = library();
  agPsd.initializeCanvas(makeCanvas, (width, height) => ({
    width, height, data: new Uint8ClampedArray(width * height * 4),
  }));
  const psd = agPsd.readPsd(arrayBuffer, {
    useImageData: true,
    skipCompositeImageData: true,
    skipThumbnail: true,
  });
  const layers = [];

  function visit(children, parentVisible) {
    for (const layer of children || []) {
      const visible = parentVisible && !layer.hidden;
      if (layer.children) {
        visit(layer.children, visible);
        continue;
      }

      const sourceMask = layer.mask || layer.realMask;
      let mask = null;
      if (sourceMask?.imageData && !sourceMask.disabled) {
        const relative = sourceMask.positionRelativeToLayer;
        const left = (sourceMask.left || 0) + (relative ? layer.left || 0 : 0);
        const top = (sourceMask.top || 0) + (relative ? layer.top || 0 : 0);
        mask = documentCanvas(
          makeCanvas, psd.width, psd.height, sourceMask.imageData, left, top,
          sourceMask.defaultColor === 255 ? 255 : 0,
        );
      }

      layers.push({
        name: layer.name ?? '',
        canvas: documentCanvas(
          makeCanvas, psd.width, psd.height, layer.imageData, layer.left || 0, layer.top || 0,
        ),
        mask,
        opacity: layer.opacity ?? 1,
        blend: PSD_TO_CANVAS[layer.blendMode] || 'source-over',
        visible,
        kind: 'raster',
      });
    }
  }

  visit(psd.children, true);
  layers.reverse();
  return { width: psd.width, height: psd.height, layers };
}

export async function exportPSD(doc) {
  const children = doc.layers.slice().reverse().map(layer => ({
    name: layer.name ?? '',
    canvas: layer.canvas,
    mask: layer.mask ? { canvas: layer.mask } : undefined,
    opacity: layer.opacity ?? 1,
    hidden: !layer.visible,
    blendMode: CANVAS_TO_PSD[layer.blend] || 'normal',
  }));

  return library().writePsd({ width: doc.width, height: doc.height, children });
}
