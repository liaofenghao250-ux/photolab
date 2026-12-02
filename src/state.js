// Shared mutable state plus the action registry used to avoid circular imports.

export const S = {
  doc: null,
  view: { zoom: 1, x: 0, y: 0 },
  selection: null, // { canvas, bounds } in document pixels
  tool: 'brush',
  fg: '#ffffff',
  bg: '#000000',
  brush: { size: 24, opacity: 1, hardness: 0.85, strength: 1 },
  shape: { kind: 'rect', fill: true, stroke: false, width: 4, radius: 12 },
  gradient: { kind: 'linear' },
  detailMode: 'blur',
  toningMode: 'lighten',
  toningRange: 'midtone',
  temperMethod: 'vibrance',
  temperMode: 'increase',
  replaceSource: '#000000',
  replaceTolerance: 30,
  cloneSource: null,
  cloneSampleAll: false,
  liquifyMode: 'move',
  penMode: 'ink',
  transform: null,
  crop: null,
  tolerance: 20,
  selectionMode: 'new',
  selectionFeather: 0,
  marqueeType: 'rect',
  lassoType: 'free',
  wandContiguous: true,
  editMask: false,
  marquee: null,
  tmpPath: null,
  pointer: null,
  preview: null, // { layerId, filter }
  stroke: null, // { canvas, mode, layerId }
  adjust: null, // { layerId, values }
  history: { stack: [], index: -1, limit: 15 },
  dirty: true,
  saved: true,
};

export const actions = {};

export function activeLayer() {
  const d = S.doc;
  return d ? d.layers.find(l => l.id === d.activeId) || null : null;
}

export function setHint(msg) {
  const el = document.getElementById('stat-hint');
  if (el) el.textContent = msg;
}

export function refresh() {
  if (actions.refresh) actions.refresh();
}

export function invalidate() {
  S.dirty = true;
}
