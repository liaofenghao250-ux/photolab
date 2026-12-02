import { S, actions, refresh, setHint, invalidate } from './state.js';
import {
  newDoc as createDoc, addLayer, duplicateLayer, mergeDown, pushHistory, undo, redo,
  resetHistory, renderDoc, resizeDoc, flipDoc, rotateDoc, ctx2d, makeCanvas,
} from './doc.js';
import { initRenderer, fitView, zoomAt, stageSize } from './render.js';
import { initTools, selectAll, deselect, invertSelection, applyCrop, cancelCrop, setTool, applyTransform, discardTransform } from './tools.js';
import { initUI, refreshUI } from './ui.js';
import {
  copyActive, pasteClipboard, fillActive, strokeActive, trimDoc, resizeCanvas,
} from './edit.js';
import { fitRect, uid } from './ops.js';
import { updateTransform } from './transform.js';
import { importPSD, exportPSD } from './psd.js';
import { exportTIFF, importTIFF, exportPDF } from './formats.js';

actions.refresh = refreshUI;
initRenderer();
initTools();
initUI();

// --- Actions ---------------------------------------------------------------

Object.assign(actions, {
  newDocDialog() {
    document.getElementById('dlg-new').showModal();
  },
  newDoc(w, h, bg) {
    w = Math.round(w); h = Math.round(h);
    if (!(w > 0 && h > 0)) return;
    S.doc = createDoc(w, h, bg);
    S.selection = null;
    S.preview = null;
    resetHistory('Nuevo documento');
    fitView();
    S.saved = true;
    setHint('Documento nuevo. Abre o arrastra una imagen para empezar.');
    refresh();
    invalidate();
  },
  openFile() {
    S.openMode = 'doc';
    document.getElementById('file-input').click();
  },
  openLayer() {
    if (!S.doc) return actions.openFile();
    S.openMode = 'layer';
    document.getElementById('file-input').click();
  },
  exportDialog() {
    if (!S.doc) return;
    window.__openExport();
    document.getElementById('dlg-export').showModal();
  },
  async export(format, quality) {
    if (!S.doc) return;
    if (format === 'tiff' || format === 'pdf') {
      const data = format === 'tiff' ? await exportTIFF(S.doc) : await exportPDF(S.doc);
      const blob = new Blob([data], { type: format === 'tiff' ? 'image/tiff' : 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `photolab-${Date.now()}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      S.saved = true;
      setHint(`${format.toUpperCase()} exportado · ${(blob.size / 1024).toFixed(0)} KB`);
      return;
    }
    if (format === 'psd') {
      const buffer = await exportPSD(S.doc);
      const blob = new Blob([buffer], { type: 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `photolab-${Date.now()}.psd`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      S.saved = true;
      setHint(`PSD exportado con ${S.doc.layers.length} capas · ${(blob.size / 1024).toFixed(0)} KB`);
      return;
    }
    const src = renderDoc(S.doc);
    let out = src;
    if (format === 'image/jpeg') {
      out = makeCanvas(S.doc.width, S.doc.height);
      const c = ctx2d(out);
      c.fillStyle = '#fff';
      c.fillRect(0, 0, S.doc.width, S.doc.height);
      c.drawImage(src, 0, 0);
    }
    const blob = await new Promise(r => out.toBlob(r, format, quality));
    if (!blob) return;
    const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[format] || 'png';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `photolab-${Date.now()}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    S.saved = true;
    setHint(`Exportado ${S.doc.width} × ${S.doc.height} · ${(blob.size / 1024).toFixed(0)} KB`);
  },
  undo() {
    if (undo()) { refresh(); invalidate(); setHint('Deshecho'); }
  },
  redo() {
    if (redo()) { refresh(); invalidate(); setHint('Rehecho'); }
  },
  fit() { fitView(); refresh(); },
  actualSize() {
    if (!S.doc) return;
    const { w, h } = stageSize();
    S.view.zoom = 1;
    S.view.x = (w - S.doc.width) / 2;
    S.view.y = (h - S.doc.height) / 2;
    invalidate();
    refresh();
  },
  zoomIn() { const { w, h } = stageSize(); zoomAt(1.25, w / 2, h / 2); refresh(); },
  zoomOut() { const { w, h } = stageSize(); zoomAt(1 / 1.25, w / 2, h / 2); refresh(); },
  resizeDialog() {
    if (!S.doc) return;
    window.__openResize();
    document.getElementById('dlg-size').showModal();
  },
  copy(cut = false) {
    if (!S.doc || !copyActive(S.doc, cut)) return;
    if (cut) pushHistory('Cortar');
    refresh(); invalidate();
    setHint(cut ? 'Cortado al portapapeles interno' : 'Copiado al portapapeles interno');
  },
  paste() {
    if (!S.doc) return;
    const pixels = pasteClipboard(S.doc);
    if (!pixels) return;
    const layer = addLayer(S.doc, 'Pegado');
    ctx2d(layer.canvas).drawImage(pixels, 0, 0);
    pushHistory('Pegar');
    refresh(); invalidate();
  },
  fill() {
    if (!S.doc || !fillActive(S.doc, S.fg)) return;
    pushHistory('Rellenar'); refresh(); invalidate();
  },
  stroke() {
    if (!S.doc || !strokeActive(S.doc, S.fg, 4)) return;
    pushHistory('Trazo'); refresh(); invalidate();
  },
  trim() {
    if (!S.doc || !trimDoc(S.doc)) return;
    pushHistory('Recortar contenido'); fitView(); refresh(); invalidate();
  },
  canvasResize() {
    if (!S.doc) return;
    const value = prompt('Nuevo tamaño de lienzo (ancho,alto)', `${S.doc.width},${S.doc.height}`);
    if (!value) return;
    const [w, h] = value.split(',').map(Number);
    if (!resizeCanvas(S.doc, w, h)) return;
    pushHistory('Tamaño de lienzo'); fitView(); refresh(); invalidate();
  },
  resize(w, h) {
    if (!S.doc) return;
    resizeDoc(S.doc, Math.round(w), Math.round(h));
    pushHistory('Redimensionar');
    fitView();
    refresh();
    invalidate();
  },
  flip(horizontal) {
    if (!S.doc) return;
    flipDoc(S.doc, horizontal);
    pushHistory('Voltear');
    refresh();
    invalidate();
  },
  rotate(clockwise) {
    if (!S.doc) return;
    rotateDoc(S.doc, clockwise);
    pushHistory('Rotar');
    fitView();
    refresh();
    invalidate();
  },
});

window.__afterDocChange = () => { fitView(); refresh(); invalidate(); };

// --- File loading ----------------------------------------------------------

async function loadImageFile(file) {
  if (!file) return;
  if (/\.psd$/i.test(file.name) || file.type === 'image/vnd.adobe.photoshop') {
    const imported = await importPSD(await file.arrayBuffer(), makeCanvas);
    S.doc = createDoc(imported.width, imported.height, 'transparent');
    S.doc.layers = imported.layers.map(layer => ({ id: uid(), ...layer }));
    S.doc.activeId = S.doc.layers.at(-1)?.id || null;
    S.selection = null;
    S.preview = null;
    resetHistory('Importar PSD');
    deferTool('move');
    fitView(); refresh(); invalidate();
    setHint(`PSD importado: ${imported.layers.length} capas rasterizadas`);
    return;
  }
  if (/\.tiff?$/i.test(file.name)) {
    const imported = await importTIFF(await file.arrayBuffer(), makeCanvas);
    S.doc = createDoc(imported.width, imported.height, 'transparent');
    const layer = S.doc.layers[0];
    layer.name = file.name.replace(/\.[^.]+$/, '');
    ctx2d(layer.canvas).drawImage(imported.canvas, 0, 0);
    resetHistory('Importar TIFF');
    fitView(); refresh(); invalidate();
    setHint(`TIFF importado: ${imported.width} × ${imported.height}`);
    return;
  }
  if (!file.type.startsWith('image/')) return;
  const bitmap = await createImageBitmap(file);
  if (S.openMode === 'layer' && S.doc) {
    const layer = addLayer(S.doc, file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Imagen');
    const fit = fitRect(bitmap.width, bitmap.height, S.doc.width, S.doc.height);
    ctx2d(layer.canvas).drawImage(bitmap, fit.x, fit.y, fit.w, fit.h);
    bitmap.close?.();
    S.openMode = null;
    pushHistory('Añadir imagen como capa');
    refresh(); invalidate();
    setHint(`Capa añadida: ${file.name}`);
    return;
  }
  // shortcut: documents above 32 MP are downscaled to protect canvas memory; revisit if large-format support matters
  const maxPixels = 32e6;
  const scale = Math.min(1, Math.sqrt(maxPixels / (bitmap.width * bitmap.height)));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  S.openMode = null;
  S.doc = createDoc(w, h, 'transparent');
  const layer = S.doc.layers[0];
  layer.name = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Imagen';
  ctx2d(layer.canvas).drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  S.selection = null;
  S.preview = null;
  resetHistory('Abrir imagen');
  deferTool('move');
  fitView();
  refresh();
  invalidate();
  setHint(`${file.name} · ${w} × ${h} px`);
}

function deferTool(name) {
  setTool(name);
  document.querySelectorAll('#toolrail [data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === name));
  actions.refresh?.();
}

document.getElementById('file-input').addEventListener('change', e => {
  const file = e.target.files[0];
  if (file) loadImageFile(file);
  e.target.value = '';
});

const stage = document.getElementById('stage');
['dragenter', 'dragover'].forEach(ev => stage.addEventListener(ev, e => {
  e.preventDefault();
  stage.classList.add('dragging');
}));
['dragleave', 'drop'].forEach(ev => stage.addEventListener(ev, e => {
  e.preventDefault();
  if (ev === 'dragleave' && stage.contains(e.relatedTarget)) return;
  stage.classList.remove('dragging');
}));
stage.addEventListener('drop', e => {
  const file = e.dataTransfer.files[0];
  if (file) loadImageFile(file);
});

document.addEventListener('paste', e => {
  const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (item) loadImageFile(item.getAsFile());
  else if (S.clipboard) actions.paste();
});

window.addEventListener('beforeunload', e => {
  if (!S.saved && S.doc) { e.preventDefault(); e.returnValue = ''; }
});

// --- Keyboard --------------------------------------------------------------

const TOOL_KEYS = {
  v: 'move', m: 'marquee', l: 'lasso', w: 'wand', c: 'crop',
  b: 'brush', e: 'eraser', g: 'fill', d: 'gradient', t: 'text',
  u: 'shape', i: 'picker', h: 'hand', z: 'zoom',
};

function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

function nudge(dx, dy) {
  const layer = S.doc?.layers.find(l => l.id === S.doc.activeId);
  if (!layer) return;
  if (S.transform) {
    S.transform.dx += dx;
    S.transform.dy += dy;
    updateTransform(S.doc);
    S.dirty = true;
    return;
  }
  const t = makeCanvas(S.doc.width, S.doc.height);
  ctx2d(t).drawImage(layer.canvas, dx, dy);
  const c = ctx2d(layer.canvas);
  c.clearRect(0, 0, S.doc.width, S.doc.height);
  c.drawImage(t, 0, 0);
  S.dirty = true;
  setHint(`Desplazado ${dx || dy} px`);
}

window.addEventListener('keydown', e => {
  if (isTyping(e) || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (mod) {
    if (key === 'z') { e.preventDefault(); e.shiftKey ? actions.redo() : actions.undo(); return; }
    if (key === 'y') { e.preventDefault(); actions.redo(); return; }
    if (key === 'n') { e.preventDefault(); e.shiftKey ? (addLayer(S.doc), pushHistory('Nueva capa'), refresh(), invalidate()) : actions.newDocDialog(); return; }
    if (key === 'o') { e.preventDefault(); actions.openFile(); return; }
    if (key === 'c') { e.preventDefault(); actions.copy(false); return; }
    if (key === 'x') { e.preventDefault(); actions.copy(true); return; }
    if (key === 's') { e.preventDefault(); actions.exportDialog(); return; }
    if (key === 'a') { e.preventDefault(); selectAll(); return; }
    if (key === 'd') { e.preventDefault(); deselect(); return; }
    if (key === 'i' && e.shiftKey) { e.preventDefault(); invertSelection(); return; }
    if (key === 'e') { e.preventDefault(); const l = S.doc?.layers.find(x => x.id === S.doc.activeId); if (l && mergeDown(S.doc, l)) { pushHistory('Combinar'); refresh(); invalidate(); } return; }
    if (key === 'j') { e.preventDefault(); const l = S.doc?.layers.find(x => x.id === S.doc.activeId); if (l) { duplicateLayer(S.doc, l); pushHistory('Duplicar capa'); refresh(); invalidate(); } return; }
    if (key === '4') { e.preventDefault(); const l = S.doc?.layers.find(x => x.id === S.doc.activeId); if (l) { import('./doc.js').then(m => { if (m.reorderLayer(S.doc, l, 1)) { pushHistory('Ordenar capas'); refresh(); invalidate(); } }); } return; }
    if (key === '5') { e.preventDefault(); const l = S.doc?.layers.find(x => x.id === S.doc.activeId); if (l) { import('./doc.js').then(m => { if (m.reorderLayer(S.doc, l, -1)) { pushHistory('Ordenar capas'); refresh(); invalidate(); } }); } return; }
    if (key === '7') { e.preventDefault(); import('./doc.js').then(m => { if (m.mergeVisible(S.doc)) { pushHistory('Combinar visibles'); refresh(); invalidate(); } }); return; }
    if (key === '8') { e.preventDefault(); import('./doc.js').then(m => { m.flattenDoc(S.doc); pushHistory('Aplanar'); refresh(); invalidate(); }); return; }
    if (key === '0') { e.preventDefault(); actions.fit(); return; }
    if (key === '1') { e.preventDefault(); actions.actualSize(); return; }
    if (key === '=' || key === '+') { e.preventDefault(); actions.zoomIn(); return; }
    if (key === '-') { e.preventDefault(); actions.zoomOut(); return; }
    return;
  }

  if (key === 'escape') {
    if (S.transform) discardTransform();
    else if (S.crop) cancelCrop();
    else if (S.selection) deselect();
    return;
  }
  if (key === 'enter') { if (S.transform) applyTransform(); else if (S.crop) applyCrop(); return; }
  if (key === 'delete' || key === 'backspace') {
    if (S.selection && S.doc) {
      e.preventDefault();
      clearSelectedPixels();
    }
    return;
  }
  if (key === '[') { S.brush.size = Math.max(1, S.brush.size - Math.max(1, Math.round(S.brush.size * 0.15))); refresh(); invalidate(); return; }
  if (key === ']') { S.brush.size = Math.min(200, S.brush.size + Math.max(1, Math.round(S.brush.size * 0.15))); refresh(); invalidate(); return; }
  if (key === 'x') { document.getElementById('swap-colors').click(); return; }
  if (key.startsWith('arrow') && S.doc) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const d = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key];
    if (d) nudge(d[0], d[1]);
    return;
  }
  const extraTools = { s: 'clone', o: 'toning', r: 'temper', a: 'replace' };
  if (TOOL_KEYS[key] || extraTools[key]) {
    deferTool(TOOL_KEYS[key] || extraTools[key]);
    return;
  }
});

function clearSelectedPixels() {
  const layer = S.doc.layers.find(l => l.id === S.doc.activeId);
  if (!layer || !S.selection) return;
  const c = ctx2d(layer.canvas);
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.drawImage(S.selection.canvas, 0, 0);
  c.restore();
  pushHistory('Borrar selección');
  refresh();
  invalidate();
}

deferTool('brush');
refresh();
window.__app = { S, actions };

document.getElementById('zoom-in').onclick = () => actions.zoomIn();
document.getElementById('zoom-out').onclick = () => actions.zoomOut();
document.getElementById('zoom-fit').onclick = () => actions.fit();
setHint('Abre una imagen (Ctrl+O), arrástrala o crea un documento (Ctrl+N).');
