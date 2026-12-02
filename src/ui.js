import { S, actions, activeLayer, invalidate, setHint } from './state.js';
import {
  addLayer, duplicateLayer, deleteLayer, mergeDown, addMask, makeCanvas, ctx2d,
  pushHistory, restoreSnapshot, reorderLayer, mergeVisible, flattenDoc,
} from './doc.js';
import { renderTextLayer } from './content.js';
import { initFilterPanel } from './filter-panel.js';
import {
  applyLayerMask, removeLayerMask, invertLayerMask, selectionToMask, maskToSelection,
  saveSelection, restoreSelection,
} from './edit.js';
import { filterString } from './ops.js';
import { placeText, selectAll, deselect, invertSelection, applyCrop, cancelCrop, setTool } from './tools.js';

const ADJUST = [
  { key: 'brightness', label: 'Brillo', min: -100, max: 100 },
  { key: 'contrast', label: 'Contraste', min: -100, max: 100 },
  { key: 'saturate', label: 'Saturación', min: -100, max: 100 },
  { key: 'hue', label: 'Tono', min: -180, max: 180 },
  { key: 'blur', label: 'Desenfoque', min: 0, max: 20 },
  { key: 'gray', label: 'Escala de grises', check: true },
  { key: 'sepia', label: 'Sepia', check: true },
  { key: 'invert', label: 'Invertir', check: true },
];

let pendingTextPoint = null;
let pendingTextLayer = null;
let currentPanel = 'layers';

export function initUI() {
  wireTools();
  wireColors();
  wirePanels();
  wireLayerPanel();
  wireAdjust();
  wireDialogs();
  wireMenus();
  initFilterPanel();

  window.__setColor = (hex) => { setColor('fg', hex); };
  window.__openTextDialog = (point, layer = null) => {
    pendingTextPoint = point;
    pendingTextLayer = layer;
    const d = document.getElementById('dlg-text');
    const o = document.getElementById('txt-value');
    const t = layer?.text || {};
    o.value = t.text || '';
    document.getElementById('txt-size').value = t.size || 64;
    document.getElementById('txt-font').value = t.font || 'Inter, system-ui, sans-serif';
    document.getElementById('txt-weight').value = String(t.weight || 400);
    document.getElementById('txt-color').value = t.color || S.fg;
    document.getElementById('txt-stroke').checked = !!t.stroke;
    document.getElementById('txt-shadow').checked = !!t.shadow;
    d.showModal();
    setTimeout(() => o.focus(), 30);
  };

  refreshUI();
}

function wireTools() {
  document.getElementById('toolrail').addEventListener('click', e => {
    const btn = e.target.closest('[data-tool]');
    if (!btn) return;
    document.querySelectorAll('#toolrail [data-tool]').forEach(b => b.classList.toggle('active', b === btn));
    setTool(btn.dataset.tool);
    renderOptions();
  });
}

function wireColors() {
  const fg = document.getElementById('color-fg');
  const bg = document.getElementById('color-bg');
  const paint = (input) => {
    const swatch = input.parentElement;
    swatch.style.setProperty('--c', input.value);
  };
  fg.addEventListener('input', () => { S.fg = fg.value; paint(fg); invalidate(); });
  bg.addEventListener('input', () => { S.bg = bg.value; paint(bg); invalidate(); });
  document.getElementById('swap-colors').addEventListener('click', () => {
    const t = S.fg; S.fg = S.bg; S.bg = t;
    fg.value = S.fg; bg.value = S.bg; paint(fg); paint(bg); invalidate();
  });
  paint(fg); paint(bg);
}

export function setColor(which, hex) {
  const input = document.getElementById(which === 'fg' ? 'color-fg' : 'color-bg');
  if (!input) return;
  input.value = hex;
  input.dispatchEvent(new Event('input'));
}

function wirePanels() {
  document.getElementById('panel-tabs').addEventListener('click', e => {
    const btn = e.target.closest('[data-panel]');
    if (!btn) return;
    currentPanel = btn.dataset.panel;
    document.querySelectorAll('#panel-tabs button').forEach(b => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.panel').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== currentPanel));
  });
}

function wireLayerPanel() {
  const list = document.getElementById('layerlist');

  list.addEventListener('click', e => {
    const li = e.target.closest('li');
    if (!li) return;
    const layer = S.doc?.layers.find(l => l.id === li.dataset.id);
    if (!layer) return;
    if (e.target.closest('.eye')) {
      layer.visible = !layer.visible;
      invalidate();
      refreshUI();
      return;
    }
    S.doc.activeId = layer.id;
    S.preview = null;
    invalidate();
    refreshUI();
  });

  list.addEventListener('dblclick', e => {
    const li = e.target.closest('li');
    if (!li) return;
    const layer = S.doc?.layers.find(l => l.id === li.dataset.id);
    if (!layer) return;
    const name = prompt('Nombre de la capa', layer.name);
    if (name) { layer.name = name.trim() || layer.name; refreshUI(); }
  });

  document.getElementById('blend').addEventListener('change', e => {
    const layer = activeLayer();
    if (!layer) return;
    layer.blend = e.target.value;
    invalidate();
    pushHistory('Modo de fusión');
  });

  const opacity = document.getElementById('opacity');
  opacity.addEventListener('input', e => {
    const layer = activeLayer();
    if (!layer) return;
    layer.opacity = Number(e.target.value) / 100;
    document.getElementById('opacity-out').textContent = e.target.value + '%';
    invalidate();
  });
  opacity.addEventListener('change', () => { if (activeLayer()) pushHistory('Opacidad'); });

  document.getElementById('layer-add').onclick = () => { addLayer(S.doc); pushHistory('Nueva capa'); refreshUI(); invalidate(); };
  document.getElementById('layer-dup').onclick = () => {
    const l = activeLayer(); if (!l) return;
    duplicateLayer(S.doc, l); pushHistory('Duplicar capa'); refreshUI(); invalidate();
  };
  document.getElementById('layer-del').onclick = () => {
    const l = activeLayer(); if (!l) return;
    if (deleteLayer(S.doc, l)) { pushHistory('Eliminar capa'); refreshUI(); invalidate(); }
  };
  document.getElementById('layer-mask').onclick = () => {
    const l = activeLayer(); if (!l) return;
    if (l.mask) { S.editMask = !S.editMask; refreshUI(); return; }
    addMask(S.doc, l);
    S.editMask = true;
    pushHistory('Máscara');
    refreshUI();
    invalidate();
  };
  document.getElementById('layer-merge').onclick = () => {
    const l = activeLayer(); if (!l) return;
    if (mergeDown(S.doc, l)) { pushHistory('Combinar'); refreshUI(); invalidate(); }
  };
}

function wireAdjust() {
  const list = document.getElementById('adjust-list');
  for (const item of ADJUST) {
    const label = document.createElement('label');
    const head = document.createElement('div');
    head.className = 'head';
    head.innerHTML = `<span>${item.label}</span>`;
    label.appendChild(head);

    if (item.check) {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.key = item.key;
      input.addEventListener('change', updatePreview);
      label.appendChild(input);
    } else {
      const out = document.createElement('output');
      out.textContent = '0';
      head.appendChild(out);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = item.min;
      input.max = item.max;
      input.value = 0;
      input.dataset.key = item.key;
      input.addEventListener('input', () => {
        out.textContent = input.value;
        updatePreview();
      });
      label.appendChild(input);
    }
    list.appendChild(label);
  }

  document.getElementById('adjust-apply').onclick = bakeAdjust;
  document.getElementById('adjust-reset').onclick = () => {
    document.querySelectorAll('#adjust-list input').forEach(i => {
      if (i.type === 'checkbox') i.checked = false;
      else { i.value = 0; i.previousSibling.querySelector('output').textContent = '0'; }
    });
    updatePreview();
  };
}

function adjustValues() {
  const v = {};
  document.querySelectorAll('#adjust-list [data-key]').forEach(i => {
    v[i.dataset.key] = i.type === 'checkbox' ? (i.checked ? 1 : 0) : Number(i.value);
  });
  return v;
}

function updatePreview() {
  const layer = activeLayer();
  if (!layer) return;
  S.preview = { layerId: layer.id, filter: filterString(adjustValues()) };
  invalidate();
}

function bakeAdjust() {
  const layer = activeLayer();
  if (!layer || !S.preview) return;
  const filter = S.preview.filter;
  if (filter !== 'none') {
    const t = makeCanvas(S.doc.width, S.doc.height);
    const tc = ctx2d(t);
    tc.filter = filter;
    tc.drawImage(layer.canvas, 0, 0);
    const lc = ctx2d(layer.canvas);
    lc.clearRect(0, 0, S.doc.width, S.doc.height);
    lc.drawImage(t, 0, 0);
    pushHistory('Ajustes');
  }
  S.preview = null;
  invalidate();
  refreshUI();
  setHint('Ajustes aplicados');
}

function wireDialogs() {
  const neu = document.getElementById('dlg-new');
  document.getElementById('new-ok').onclick = () => {
    const w = Number(document.getElementById('new-w').value);
    const h = Number(document.getElementById('new-h').value);
    const bg = document.getElementById('new-bg').value;
    actions.newDoc?.(w, h, bg === 'fg' ? S.fg : bg);
  };

  const size = document.getElementById('dlg-size');
  const sw = document.getElementById('size-w');
  const sh = document.getElementById('size-h');
  const keep = document.getElementById('size-keep');
  let ratio = 1;
  sw.addEventListener('input', () => { if (keep.checked) sh.value = Math.max(1, Math.round(Number(sw.value) / ratio)); });
  sh.addEventListener('input', () => { if (keep.checked) sw.value = Math.max(1, Math.round(Number(sh.value) * ratio)); });
  document.getElementById('size-ok').onclick = () => {
    actions.resize?.(Number(sw.value), Number(sh.value));
  };

  const exp = document.getElementById('dlg-export');
  const fmt = document.getElementById('exp-format');
  const q = document.getElementById('exp-quality');
  const qOut = document.getElementById('exp-quality-out');
  const qRow = document.getElementById('exp-quality-row');
  const toggleQ = () => { qRow.style.display = ['image/png', 'psd', 'tiff', 'pdf'].includes(fmt.value) ? 'none' : 'flex'; };
  fmt.addEventListener('change', toggleQ);
  q.addEventListener('input', () => { qOut.textContent = q.value + '%'; });
  document.getElementById('exp-ok').onclick = () => {
    actions.export?.(fmt.value, Number(q.value) / 100);
  };

  const text = document.getElementById('dlg-text');
  document.getElementById('txt-ok').onclick = () => {
    const opts = {
      text: document.getElementById('txt-value').value,
      size: Number(document.getElementById('txt-size').value),
      font: document.getElementById('txt-font').value,
      weight: document.getElementById('txt-weight').value,
      color: document.getElementById('txt-color').value,
      stroke: document.getElementById('txt-stroke').checked,
      shadow: document.getElementById('txt-shadow').checked,
    };
    if (pendingTextLayer) {
      Object.assign(pendingTextLayer.text, opts);
      pendingTextLayer.name = opts.text.slice(0, 30) || 'Texto';
      renderTextLayer(pendingTextLayer);
      pushHistory('Editar texto');
      invalidate();
      refreshUI();
    } else if (pendingTextPoint) placeText(pendingTextPoint, opts);
    pendingTextPoint = null;
    pendingTextLayer = null;
  };

  window.__openResize = () => {
    sw.value = S.doc.width;
    sh.value = S.doc.height;
    ratio = S.doc.width / S.doc.height;
  };
  window.__openExport = () => {
    toggleQ();
    document.getElementById('exp-info').textContent =
      `${S.doc.width} × ${S.doc.height} px · ${(S.doc.width * S.doc.height / 1e6).toFixed(1)} MP`;
  };
}

const MENUS = {
  file: [
    ['Nuevo documento', 'Ctrl+N', () => actions.newDocDialog?.()],
    ['Abrir imagen', 'Ctrl+O', () => actions.openFile?.()],
    ['Añadir imagen como capa', '', () => actions.openLayer?.()],
    ['Exportar', 'Ctrl+S', () => actions.exportDialog?.()],
  ],
  edit: [
    ['Deshacer', 'Ctrl+Z', () => actions.undo?.()],
    ['Rehacer', 'Ctrl+Shift+Z', () => actions.redo?.()],
    null,
    ['Cortar', 'Ctrl+X', () => actions.copy?.(true)],
    ['Copiar', 'Ctrl+C', () => actions.copy?.(false)],
    ['Pegar', 'Ctrl+V', () => actions.paste?.()],
    ['Rellenar', '', () => actions.fill?.()],
    ['Trazar', '', () => actions.stroke?.()],
    null,
    ['Seleccionar todo', 'Ctrl+A', () => selectAll()],
    ['Deseleccionar', 'Ctrl+D', () => deselect()],
    ['Invertir selección', 'Ctrl+Shift+I', () => invertSelection()],
  ],
  image: [
    ['Aplicar recorte', 'Enter', () => applyCrop()],
    ['Recortar al contenido', '', () => actions.trim?.()],
    ['Tamaño de lienzo…', '', () => actions.canvasResize?.()],
    ['Redimensionar…', '', () => actions.resizeDialog?.()],
    ['Voltear horizontal', '', () => actions.flip?.(true)],
    ['Voltear vertical', '', () => actions.flip?.(false)],
    ['Rotar 90° izquierda', '', () => actions.rotate?.(false)],
    ['Rotar 90° derecha', '', () => actions.rotate?.(true)],
  ],
  layer: [
    ['Nueva capa', 'Ctrl+Shift+N', () => { addLayer(S.doc); pushHistory('Nueva capa'); refreshUI(); invalidate(); }],
    ['Duplicar capa', 'Ctrl+J', () => { const l = activeLayer(); if (l) { duplicateLayer(S.doc, l); pushHistory('Duplicar capa'); refreshUI(); invalidate(); } }],
    ['Añadir máscara', '', () => { const l = activeLayer(); if (l) { addMask(S.doc, l); S.editMask = !S.editMask; pushHistory('Máscara'); refreshUI(); invalidate(); } }],
    ['Aplicar máscara', '', () => { const l = activeLayer(); if (l && applyLayerMask(S.doc, l)) { pushHistory('Aplicar máscara'); refreshUI(); invalidate(); } }],
    ['Eliminar máscara', '', () => { const l = activeLayer(); if (l && removeLayerMask(l)) { pushHistory('Eliminar máscara'); refreshUI(); invalidate(); } }],
    ['Invertir máscara', '', () => { const l = activeLayer(); if (l && invertLayerMask(S.doc, l)) { pushHistory('Invertir máscara'); refreshUI(); invalidate(); } }],
    ['Máscara a selección', '', () => { const l = activeLayer(); if (l && maskToSelection(S.doc, l)) { refreshUI(); invalidate(); } }],
    ['Combinar hacia abajo', 'Ctrl+E', () => { const l = activeLayer(); if (l && mergeDown(S.doc, l)) { pushHistory('Combinar'); refreshUI(); invalidate(); } }],
    ['Combinar visibles', 'Ctrl+7', () => { if (mergeVisible(S.doc)) { pushHistory('Combinar visibles'); refreshUI(); invalidate(); } }],
    ['Aplanar imagen', 'Ctrl+8', () => { flattenDoc(S.doc); pushHistory('Aplanar'); refreshUI(); invalidate(); }],
    ['Subir capa', 'Ctrl+4', () => { const l = activeLayer(); if (l && reorderLayer(S.doc, l, 1)) { pushHistory('Ordenar capas'); refreshUI(); invalidate(); } }],
    ['Bajar capa', 'Ctrl+5', () => { const l = activeLayer(); if (l && reorderLayer(S.doc, l, -1)) { pushHistory('Ordenar capas'); refreshUI(); invalidate(); } }],
    ['Bloquear / desbloquear', '', () => { const l = activeLayer(); if (l) { l.locked = !l.locked; refreshUI(); } }],
    null,
    ['Eliminar capa', 'Supr', () => { const l = activeLayer(); if (l && deleteLayer(S.doc, l)) { pushHistory('Eliminar capa'); refreshUI(); invalidate(); } }],
  ],
  select: [
    ['Seleccionar todo', 'Ctrl+A', () => selectAll()],
    ['Deseleccionar', 'Ctrl+D', () => deselect()],
    ['Invertir selección', 'Ctrl+Shift+I', () => invertSelection()],
    ['Selección a máscara', '', () => { if (selectionToMask(S.doc)) { pushHistory('Selección a máscara'); refreshUI(); invalidate(); } }],
    ['Guardar selección', '', () => { if (saveSelection()) setHint('Selección guardada'); }],
    ['Restaurar selección', '', () => { if (restoreSelection(S.doc)) { refreshUI(); invalidate(); } }],
  ],
  view: [
    ['Ajustar a pantalla', 'Ctrl+0', () => actions.fit?.()],
    ['Tamaño real (100%)', 'Ctrl+1', () => actions.actualSize?.()],
    ['Acercar', 'Ctrl++', () => actions.zoomIn?.()],
    ['Alejar', 'Ctrl+-', () => actions.zoomOut?.()],
  ],
};

function wireMenus() {
  let pop = null;
  document.getElementById('menu').addEventListener('click', e => {
    const btn = e.target.closest('[data-menu]');
    if (!btn) return;
    if (pop) { pop.remove(); pop = null; }
    const items = MENUS[btn.dataset.menu];
    if (!items) return;
    pop = document.createElement('div');
    pop.className = 'menu-pop';
    for (const item of items) {
      if (!item) { pop.appendChild(document.createElement('hr')); continue; }
      const [label, keys, fn] = item;
      const b = document.createElement('button');
      b.innerHTML = `<span>${label}</span><span>${keys}</span>`;
      b.onclick = () => { pop.remove(); pop = null; fn(); };
      b.disabled = !S.doc && btn.dataset.menu !== 'file';
      pop.appendChild(b);
    }
    const r = btn.getBoundingClientRect();
    pop.style.left = r.left + 'px';
    pop.style.top = r.bottom + 4 + 'px';
    document.body.appendChild(pop);
    const close = (ev) => {
      if (pop && !pop.contains(ev.target) && ev.target !== btn) { pop.remove(); pop = null; document.removeEventListener('pointerdown', close); }
    };
    document.addEventListener('pointerdown', close);
  });
}

// --- Options bar -----------------------------------------------------------

export function renderOptions() {
  const bar = document.getElementById('options');
  bar.innerHTML = '';
  const tool = S.tool;

  const add = (html) => {
    const el = document.createElement('div');
    el.innerHTML = html;
    const node = el.firstElementChild;
    bar.appendChild(node);
    return node;
  };

  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = ({
    move: 'Mover', marquee: 'Marco', lasso: 'Lazo', wand: 'Varita', crop: 'Recorte',
    brush: 'Pincel', eraser: 'Borrador', fill: 'Relleno', gradient: 'Degradado',
    shape: 'Forma', text: 'Texto', picker: 'Cuentagotas', hand: 'Mano', zoom: 'Zoom',
    clone: 'Clonar', heal: 'Corregir', detail: 'Detalle', toning: 'Dodge/Burn', temper: 'Esponja', replace: 'Reemplazar', liquify: 'Licuar', pen: 'Pluma',
  })[tool] || '';
  bar.appendChild(title);

  if (tool === 'brush' || tool === 'eraser') {
    const size = add(`<label>Tamaño <input type="range" min="1" max="200" value="${S.brush.size}"><output>${S.brush.size}px</output></label>`);
    size.querySelector('input').oninput = e => {
      S.brush.size = Number(e.target.value);
      size.querySelector('output').textContent = S.brush.size + 'px';
      invalidate();
    };
    const op = add(`<label>Opacidad <input type="range" min="5" max="100" value="${Math.round(S.brush.opacity * 100)}"><output>${Math.round(S.brush.opacity * 100)}%</output></label>`);
    op.querySelector('input').oninput = e => {
      S.brush.opacity = Number(e.target.value) / 100;
      op.querySelector('output').textContent = e.target.value + '%';
    };
    const hard = add(`<label>Dureza <input type="range" min="0" max="100" value="${Math.round(S.brush.hardness * 100)}"><output>${Math.round(S.brush.hardness * 100)}%</output></label>`);
    hard.querySelector('input').oninput = e => {
      S.brush.hardness = Number(e.target.value) / 100;
      hard.querySelector('output').textContent = e.target.value + '%';
    };
    if (activeLayer()?.mask) {
      const lbl = add(`<label class="check"><input type="checkbox" ${S.editMask ? 'checked' : ''}> Pintar máscara</label>`);
      lbl.querySelector('input').onchange = e => { S.editMask = e.target.checked; };
    }
  }

  if (tool === 'wand' || tool === 'fill') {
    const tol = add(`<label>Tolerancia <input type="range" min="0" max="100" value="${S.tolerance}"><output>${S.tolerance}</output></label>`);
    tol.querySelector('input').oninput = e => {
      S.tolerance = Number(e.target.value);
      tol.querySelector('output').textContent = e.target.value;
    };
  }

  if (tool === 'crop') {
    const info = document.createElement('span');
    info.textContent = S.crop ? `${S.crop.w} × ${S.crop.h} px` : 'Arrastra para definir el recorte';
    bar.appendChild(info);
    const apply = add('<button class="primary">Aplicar</button>');
    apply.onclick = () => applyCrop();
    const cancel = add('<button class="ghost">Cancelar</button>');
    cancel.onclick = () => cancelCrop();
  }

  if (tool === 'gradient') {
    const sel = add(`<label>Tipo <select><option value="linear">Lineal</option><option value="radial">Radial</option></select></label>`);
    sel.querySelector('select').value = S.gradient.kind;
    sel.querySelector('select').onchange = e => { S.gradient.kind = e.target.value; };
  }

  if (tool === 'shape') {
    const kind = add(`<label>Forma <select><option value="rect">Rectángulo</option><option value="ellipse">Elipse</option><option value="line">Línea</option><option value="rounded">Redondeado</option><option value="triangle">Triángulo</option><option value="star">Estrella</option><option value="heart">Corazón</option></select></label>`);
    kind.querySelector('select').value = S.shape.kind;
    kind.querySelector('select').onchange = e => { S.shape.kind = e.target.value; };
    const fill = add(`<label class="check"><input type="checkbox" ${S.shape.fill ? 'checked' : ''}> Relleno</label>`);
    fill.querySelector('input').onchange = e => { S.shape.fill = e.target.checked; };
    const stroke = add(`<label class="check"><input type="checkbox" ${S.shape.stroke ? 'checked' : ''}> Borde</label>`);
    stroke.querySelector('input').onchange = e => { S.shape.stroke = e.target.checked; };
  }

  if (tool === 'marquee' || tool === 'lasso' || tool === 'wand') {
    const mode = add(`<label>Modo <select><option value="new">Nueva</option><option value="add">Añadir</option><option value="remove">Quitar</option></select></label>`);
    mode.querySelector('select').value = S.selectionMode;
    mode.querySelector('select').onchange = e => { S.selectionMode = e.target.value; };
    const feather = add(`<label>Feather <input type="range" min="0" max="40" value="${S.selectionFeather}"><output>${S.selectionFeather}px</output></label>`);
    feather.querySelector('input').oninput = e => { S.selectionFeather = Number(e.target.value); feather.querySelector('output').textContent = e.target.value + 'px'; };
    if (tool === 'marquee') {
      const type = add(`<label>Forma <select><option value="rect">Rectángulo</option><option value="ellipse">Elipse</option></select></label>`);
      type.querySelector('select').value = S.marqueeType;
      type.querySelector('select').onchange = e => { S.marqueeType = e.target.value; };
    }
    if (tool === 'lasso') {
      const type = add(`<label>Tipo <select><option value="free">Libre</option><option value="polygon">Poligonal</option></select></label>`);
      type.querySelector('select').value = S.lassoType;
      type.querySelector('select').onchange = e => { S.lassoType = e.target.value; S.tmpPath = null; };
    }
    if (tool === 'wand') {
      const contiguous = add(`<label class="check"><input type="checkbox" ${S.wandContiguous ? 'checked' : ''}> Contigua</label>`);
      contiguous.querySelector('input').onchange = e => { S.wandContiguous = e.target.checked; };
    }
    const b1 = add('<button class="ghost">Todo</button>');
    b1.onclick = () => selectAll();
    const b2 = add('<button class="ghost">Deseleccionar</button>');
    b2.onclick = () => deselect();
  }

  if (tool === 'move') {
    const hint = document.createElement('span');
    hint.className = 'grow';
    hint.textContent = S.transform ? 'Arrastra, escala por esquinas, rota con el punto superior. Enter aplica.' : 'Arrastra la capa activa. Flechas para ajustar 1 px.';
    bar.appendChild(hint);
    if (S.transform) {
      const apply = add('<button class="primary">Aplicar</button>');
      apply.onclick = () => { import('./tools.js').then(m => m.applyTransform()); };
      const cancel = add('<button class="ghost">Cancelar</button>');
      cancel.onclick = () => { import('./tools.js').then(m => m.discardTransform()); };
    }
  }

  if (tool === 'liquify') {
    const size = add(`<label>Tamaño <input type="range" min="4" max="300" value="${S.brush.size}"><output>${S.brush.size}px</output></label>`);
    size.querySelector('input').oninput = e => { S.brush.size = Number(e.target.value); size.querySelector('output').textContent = e.target.value + 'px'; };
    const mode = add(`<label>Modo <select><option value="move">Mover</option><option value="grow">Expandir</option><option value="shrink">Contraer</option><option value="swirl-cw">Giro CW</option><option value="swirl-ccw">Giro CCW</option></select></label>`);
    mode.querySelector('select').value = S.liquifyMode;
    mode.querySelector('select').onchange = e => { S.liquifyMode = e.target.value; };
  }

  if (tool === 'pen') {
    const mode = add(`<label>Tipo <select><option value="ink">Tinta</option><option value="web">Web</option><option value="crayon">Crayón</option><option value="tail">Cola</option></select></label>`);
    mode.querySelector('select').value = S.penMode;
    mode.querySelector('select').onchange = e => { S.penMode = e.target.value; };
  }

  if (['clone', 'heal', 'detail', 'toning', 'temper', 'replace'].includes(tool)) {
    const size = add(`<label>Tamaño <input type="range" min="2" max="200" value="${S.brush.size}"><output>${S.brush.size}px</output></label>`);
    size.querySelector('input').oninput = e => { S.brush.size = Number(e.target.value); size.querySelector('output').textContent = e.target.value + 'px'; };
    const strength = add(`<label>Intensidad <input type="range" min="5" max="100" value="${Math.round(S.brush.strength * 100)}"><output>${Math.round(S.brush.strength * 100)}%</output></label>`);
    strength.querySelector('input').oninput = e => { S.brush.strength = Number(e.target.value) / 100; strength.querySelector('output').textContent = e.target.value + '%'; };
    if (tool === 'clone') {
      const all = add(`<label class="check"><input type="checkbox" ${S.cloneSampleAll ? 'checked' : ''}> Muestrear todas</label>`);
      all.querySelector('input').onchange = e => { S.cloneSampleAll = e.target.checked; };
    }
    if (tool === 'detail') {
      const mode = add(`<label>Modo <select><option value="blur">Desenfocar</option><option value="sharpen">Enfocar</option><option value="smudge">Dedo</option></select></label>`);
      mode.querySelector('select').value = S.detailMode;
      mode.querySelector('select').onchange = e => { S.detailMode = e.target.value; };
    }
    if (tool === 'toning') {
      const mode = add(`<label>Modo <select><option value="lighten">Aclarar</option><option value="darken">Oscurecer</option></select></label>`);
      mode.querySelector('select').value = S.toningMode;
      mode.querySelector('select').onchange = e => { S.toningMode = e.target.value; };
      const range = add(`<label>Rango <select><option value="midtone">Medios</option><option value="highlight">Altas luces</option><option value="shadow">Sombras</option></select></label>`);
      range.querySelector('select').value = S.toningRange;
      range.querySelector('select').onchange = e => { S.toningRange = e.target.value; };
    }
    if (tool === 'temper') {
      const method = add(`<label>Método <select><option value="vibrance">Vibrancia</option><option value="saturation">Saturación</option><option value="temperature">Temperatura</option></select></label>`);
      method.querySelector('select').value = S.temperMethod;
      method.querySelector('select').onchange = e => { S.temperMethod = e.target.value; };
      const mode = add(`<label>Dirección <select><option value="increase">Aumentar</option><option value="decrease">Reducir</option></select></label>`);
      mode.querySelector('select').value = S.temperMode;
      mode.querySelector('select').onchange = e => { S.temperMode = e.target.value; };
    }
    if (tool === 'replace') {
      const color = add(`<label>Origen <input type="color" value="${S.replaceSource}"></label>`);
      color.querySelector('input').oninput = e => { S.replaceSource = e.target.value; };
      const tol = add(`<label>Tolerancia <input type="range" min="0" max="100" value="${S.replaceTolerance}"><output>${S.replaceTolerance}</output></label>`);
      tol.querySelector('input').oninput = e => { S.replaceTolerance = Number(e.target.value); tol.querySelector('output').textContent = e.target.value; };
    }
  }
}

export function refreshUI() {
  const doc = S.doc;
  const undoBtn = document.getElementById('btn-undo');
  const redoBtn = document.getElementById('btn-redo');
  undoBtn.disabled = !doc || S.history.index <= 0;
  redoBtn.disabled = !doc || S.history.index >= S.history.stack.length - 1;

  const size = document.getElementById('stat-size');
  size.textContent = doc ? `${doc.width} × ${doc.height} px` : '—';
  document.getElementById('stat-zoom').textContent = Math.round(S.view.zoom * 100) + '%';

  renderLayers();
  renderHistory();
  renderOptions();

  const layer = activeLayer();
  const blend = document.getElementById('blend');
  const op = document.getElementById('opacity');
  if (layer) {
    blend.value = layer.blend;
    op.value = Math.round(layer.opacity * 100);
    document.getElementById('opacity-out').textContent = Math.round(layer.opacity * 100) + '%';
  }
  blend.disabled = !layer;
  op.disabled = !layer;
  document.getElementById('layer-del').disabled = !doc || doc.layers.length <= 1;
  document.getElementById('layer-merge').disabled = !layer || doc.layers.indexOf(layer) === 0;
}

function renderLayers() {
  const list = document.getElementById('layerlist');
  const doc = S.doc;
  list.innerHTML = '';
  if (!doc) return;

  for (const layer of doc.layers) {
    const li = document.createElement('li');
    li.dataset.id = layer.id;
    if (layer.id === doc.activeId) li.classList.add('active');

    const eye = document.createElement('button');
    eye.className = 'eye';
    eye.innerHTML = `<svg><use href="#i-${layer.visible ? 'eye' : 'eyeoff'}"/></svg>`;
    eye.title = layer.visible ? 'Ocultar' : 'Mostrar';

    const thumb = document.createElement('canvas');
    thumb.className = 'thumb';
    thumb.width = 40;
    thumb.height = 32;
    const tc = thumb.getContext('2d');
    const scale = Math.min(40 / doc.width, 32 / doc.height);
    const w = doc.width * scale, h = doc.height * scale;
    tc.drawImage(layer.canvas, (40 - w) / 2, (32 - h) / 2, w, h);

    const name = document.createElement('div');
    name.className = 'name';
    name.innerHTML = `${escapeHtml(layer.name)}<small>${Math.round(layer.opacity * 100)}% · ${blendLabel(layer.blend)}</small>`;

    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = layer.mask ? (S.editMask ? 'máscara ✎' : 'máscara') : '';

    li.append(eye, thumb, name, badge);
    list.appendChild(li);
  }
}

function renderHistory() {
  const list = document.getElementById('historylist');
  list.innerHTML = '';
  const h = S.history;
  h.stack.forEach((entry, i) => {
    const li = document.createElement('li');
    li.textContent = entry.label;
    if (i === h.index) li.classList.add('current');
    if (i > h.index) li.classList.add('future');
    li.onclick = () => {
      if (i === h.index) return;
      h.index = i;
      restoreSnapshot(S.doc, h.stack[i].snap);
      invalidate();
      refreshUI();
    };
    list.appendChild(li);
  });
  list.scrollTop = list.scrollHeight;
}

function blendLabel(op) {
  const names = {
    'source-over': 'Normal', multiply: 'Multiplicar', screen: 'Trama', overlay: 'Superponer',
    darken: 'Oscurecer', lighten: 'Aclarar', 'color-dodge': 'Sobreexponer color',
    'color-burn': 'Subexponer color', 'hard-light': 'Luz fuerte', 'soft-light': 'Luz suave',
    difference: 'Diferencia', exclusion: 'Exclusión', hue: 'Tono', saturation: 'Saturación',
    color: 'Color', luminosity: 'Luminosidad',
  };
  return names[op] || op;
}

function escapeHtml(s) {
  return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
