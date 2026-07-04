/* ============================================================================
 * Manual Graph Sketcher
 * A browser-based coordinate plane where students manually sketch piecewise
 * functions. Nothing is graphed automatically — every mark is placed by hand.
 * ==========================================================================*/

'use strict';

/* ------------------------------------------------------------------ *
 *  DOM references
 * ------------------------------------------------------------------ */
const canvas   = document.getElementById('board');
let   ctx      = canvas.getContext('2d');   // mutable so export can redirect drawing
const stage    = document.getElementById('stage');
const readCur  = document.getElementById('cursorCoord');
const readSel  = document.getElementById('selCoord');
const hintEl   = document.getElementById('hint');

/* ------------------------------------------------------------------ *
 *  Palette for the different "pieces"
 * ------------------------------------------------------------------ */
const COLORS = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#1e293b'];
let currentColor = COLORS[0];

/* ------------------------------------------------------------------ *
 *  View window (graph-space bounds) — defaults to -10..10
 * ------------------------------------------------------------------ */
const DEFAULT_VIEW = { xMin: -10, xMax: 10, yMin: -10, yMax: 10 };
let view = { ...DEFAULT_VIEW };

/* device-pixel-ratio-aware canvas size in CSS pixels */
let W = 0, H = 0, dpr = 1;

/* ------------------------------------------------------------------ *
 *  Document model — a flat list of "shapes".
 *  Every coordinate is stored in GRAPH space so the drawing survives
 *  zoom / pan / window changes.
 *
 *  Shape kinds:
 *    point    {x, y}
 *    segment  {x1,y1,x2,y2, dashed}
 *    ray      {x1,y1,x2,y2, dashed}   (arrowhead at x2,y2)
 *    freehand {pts:[{x,y}...]}
 *    open     {x, y}   open-circle endpoint marker
 *    closed   {x, y}   closed-circle endpoint marker
 *  All carry: id, type, color
 * ------------------------------------------------------------------ */
let shapes = [];
let uid = 1;

/* Undo / redo history holds JSON snapshots of `shapes`. */
let history = [];
let future = [];

function snapshot() {
  history.push(JSON.stringify(shapes));
  if (history.length > 200) history.shift();
  future.length = 0;
  updateUndoRedo();
}
function undo() {
  if (!history.length) return;
  future.push(JSON.stringify(shapes));
  shapes = JSON.parse(history.pop());
  selected = null;
  updateUndoRedo();
  draw();
}
function redo() {
  if (!future.length) return;
  history.push(JSON.stringify(shapes));
  shapes = JSON.parse(future.pop());
  selected = null;
  updateUndoRedo();
  draw();
}
function updateUndoRedo() {
  document.getElementById('undo').disabled = history.length === 0;
  document.getElementById('redo').disabled = future.length === 0;
}

/* ------------------------------------------------------------------ *
 *  Interaction state
 * ------------------------------------------------------------------ */
let tool = 'select';
let snapEnabled = true;
let dashedEnabled = false;

let draft = null;      // in-progress shape (segment / ray / freehand)
let selected = null;   // {shape, handle} currently selected handle
let dragging = null;   // active drag descriptor
let panning = null;    // active pan descriptor
let spaceDown = false; // space held → temporary pan
let cursorGraph = null;// last cursor position in graph space (snapped preview)

const HANDLE_R = 5;    // radius (screen px) of draggable handles
const HIT_PAD  = 9;    // px tolerance for eraser / selection hit testing

/* ------------------------------------------------------------------ *
 *  Coordinate transforms
 * ------------------------------------------------------------------ */
function gx(x) { return (x - view.xMin) / (view.xMax - view.xMin) * W; }
function gy(y) { return H - (y - view.yMin) / (view.yMax - view.yMin) * H; }
function sx(px) { return view.xMin + px / W * (view.xMax - view.xMin); }
function sy(py) { return view.yMin + (H - py) / H * (view.yMax - view.yMin); }

/* pointer event → CSS-pixel coords relative to canvas */
function eventPos(e) {
  const r = canvas.getBoundingClientRect();
  return { px: e.clientX - r.left, py: e.clientY - r.top };
}

/* ------------------------------------------------------------------ *
 *  "Nice" grid step so ~10–14 lines are visible at any zoom
 * ------------------------------------------------------------------ */
function niceStep(range, target) {
  const raw = range / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  let step;
  if (norm < 1.5) step = 1;
  else if (norm < 3) step = 2;
  else if (norm < 7) step = 5;
  else step = 10;
  return step * mag;
}
function stepX() { return niceStep(view.xMax - view.xMin, 12); }
function stepY() { return niceStep(view.yMax - view.yMin, 12); }

/* snap a graph-space point to the nearest MINOR grid intersection.
   The minor grid is half the major step, so on the default -10..10 window
   snapping lands on whole integers (and on finer values as you zoom in). */
function snapStepX() { return stepX() / 2; }
function snapStepY() { return stepY() / 2; }
function snap(p) {
  if (!snapEnabled) return p;
  const sxStep = snapStepX(), syStep = snapStepY();
  return {
    x: tidy(Math.round(p.x / sxStep) * sxStep),
    y: tidy(Math.round(p.y / syStep) * syStep),
  };
}

/* trim floating point noise for display / storage */
function tidy(n) { return Math.abs(n) < 1e-9 ? 0 : Math.round(n * 1e6) / 1e6; }
function fmt(n)  { return (Math.round(n * 100) / 100).toString(); }

/* ==================================================================
 *  RENDERING
 * ================================================================== */
let colorOverride = null;   // set during PNG export to force a light palette
function themeColors() {
  if (colorOverride) return colorOverride;
  const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  return dark
    ? { bg: '#10151f', minor: '#1d2636', major: '#2c3a52', axis: '#5b6b84', text: '#93a1b5' }
    : { bg: '#ffffff', minor: '#eef2f7', major: '#dbe3ee', axis: '#94a3b8', text: '#64748b' };
}

/* Paint background + grid + shapes (no interactive overlays). Shared by the
   on-screen draw() and the PNG export so there is a single source of truth. */
function renderScene() {
  const c = themeColors();
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, W, H);
  drawGrid(c);
  drawShapes();
  ctx.restore();
}

function draw() {
  renderScene();
  ctx.save();
  drawDraft();
  drawSelection();
  ctx.restore();
}

function drawGrid(c) {
  const sX = stepX(), sY = stepY();

  // minor grid at half-steps for finer visual reference
  ctx.lineWidth = 1;
  ctx.strokeStyle = c.minor;
  ctx.beginPath();
  for (let x = Math.ceil(view.xMin / (sX / 2)) * (sX / 2); x <= view.xMax; x += sX / 2) {
    const px = Math.round(gx(x)) + 0.5;
    ctx.moveTo(px, 0); ctx.lineTo(px, H);
  }
  for (let y = Math.ceil(view.yMin / (sY / 2)) * (sY / 2); y <= view.yMax; y += sY / 2) {
    const py = Math.round(gy(y)) + 0.5;
    ctx.moveTo(0, py); ctx.lineTo(W, py);
  }
  ctx.stroke();

  // major grid at full steps
  ctx.strokeStyle = c.major;
  ctx.beginPath();
  for (let x = Math.ceil(view.xMin / sX) * sX; x <= view.xMax; x += sX) {
    const px = Math.round(gx(x)) + 0.5;
    ctx.moveTo(px, 0); ctx.lineTo(px, H);
  }
  for (let y = Math.ceil(view.yMin / sY) * sY; y <= view.yMax; y += sY) {
    const py = Math.round(gy(y)) + 0.5;
    ctx.moveTo(0, py); ctx.lineTo(W, py);
  }
  ctx.stroke();

  // axes
  const ax = gx(0), ay = gy(0);
  ctx.strokeStyle = c.axis;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  if (0 >= view.yMin && 0 <= view.yMax) { ctx.moveTo(0, Math.round(ay) + 0.5); ctx.lineTo(W, Math.round(ay) + 0.5); }
  if (0 >= view.xMin && 0 <= view.xMax) { ctx.moveTo(Math.round(ax) + 0.5, 0); ctx.lineTo(Math.round(ax) + 0.5, H); }
  ctx.stroke();

  drawAxisLabels(c, sX, sY, ax, ay);
}

function drawAxisLabels(c, sX, sY, ax, ay) {
  ctx.fillStyle = c.text;
  ctx.font = '11px -apple-system, "Segoe UI", Roboto, sans-serif';

  // clamp label baseline so numbers stay visible when an axis is off-screen
  const labelY = Math.min(Math.max(ay, 12), H - 4);
  const labelX = Math.min(Math.max(ax, 16), W - 4);

  // x labels
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let x = Math.ceil(view.xMin / sX) * sX; x <= view.xMax; x += sX) {
    if (Math.abs(x) < 1e-9) continue;
    const px = gx(x);
    if (px < 14 || px > W - 6) continue;
    ctx.fillText(fmt(tidy(x)), px, Math.min(labelY + 4, H - 14));
  }
  // y labels
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let y = Math.ceil(view.yMin / sY) * sY; y <= view.yMax; y += sY) {
    if (Math.abs(y) < 1e-9) continue;
    const py = gy(y);
    if (py < 8 || py > H - 8) continue;
    ctx.fillText(fmt(tidy(y)), Math.max(labelX - 6, 30), py);
  }
  // origin
  if (0 >= view.xMin && 0 <= view.xMax && 0 >= view.yMin && 0 <= view.yMax) {
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('0', ax - 4, ay + 4);
  }
}

function applyStroke(s) {
  ctx.strokeStyle = s.color;
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(s.dashed ? [8, 6] : []);
}

function drawShapes() {
  for (const s of shapes) drawShape(s);
  ctx.setLineDash([]);
}

function drawShape(s) {
  switch (s.type) {
    case 'segment': {
      applyStroke(s);
      ctx.beginPath();
      ctx.moveTo(gx(s.x1), gy(s.y1));
      ctx.lineTo(gx(s.x2), gy(s.y2));
      ctx.stroke();
      break;
    }
    case 'ray': {
      applyStroke(s);
      ctx.beginPath();
      ctx.moveTo(gx(s.x1), gy(s.y1));
      ctx.lineTo(gx(s.x2), gy(s.y2));
      ctx.stroke();
      ctx.setLineDash([]);
      drawArrow(gx(s.x1), gy(s.y1), gx(s.x2), gy(s.y2), s.color);
      break;
    }
    case 'freehand': {
      applyStroke(s);
      ctx.beginPath();
      s.pts.forEach((p, i) => {
        const X = gx(p.x), Y = gy(p.y);
        i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
      });
      ctx.stroke();
      break;
    }
    case 'point': {
      ctx.setLineDash([]);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(gx(s.x), gy(s.y), 4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'open': {
      ctx.setLineDash([]);
      ctx.fillStyle = themeColors().bg;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(gx(s.x), gy(s.y), 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'closed': {
      ctx.setLineDash([]);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(gx(s.x), gy(s.y), 6, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }
  ctx.setLineDash([]);
}

function drawArrow(x1, y1, x2, y2, color) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const len = 13, spread = 0.42;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - len * Math.cos(ang - spread), y2 - len * Math.sin(ang - spread));
  ctx.lineTo(x2 - len * Math.cos(ang + spread), y2 - len * Math.sin(ang + spread));
  ctx.closePath();
  ctx.fill();
}

/* live preview of the shape currently being drawn */
function drawDraft() {
  if (!draft) return;
  drawShape(draft);
  // highlight the first anchor of a two-click shape
  if ((draft.type === 'segment' || draft.type === 'ray')) {
    drawHandle(gx(draft.x1), gy(draft.y1), draft.color, true);
  }
}

function drawHandle(px, py, color, filled) {
  ctx.setLineDash([]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = color;
  ctx.fillStyle = filled ? color : '#fff';
  ctx.beginPath();
  ctx.arc(px, py, HANDLE_R, 0, Math.PI * 2);
  filled ? ctx.fill() : (ctx.fill(), ctx.stroke());
}

/* draggable handles + selection ring for the select tool */
function drawSelection() {
  if (tool !== 'select') return;
  ctx.setLineDash([]);
  for (const s of shapes) {
    for (const h of handlesOf(s)) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(37,99,235,0.9)';
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.arc(gx(h.x), gy(h.y), HANDLE_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  if (selected) {
    const h = currentHandlePos(selected);
    if (h) {
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#2563eb';
      ctx.beginPath();
      ctx.arc(gx(h.x), gy(h.y), HANDLE_R + 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

/* ==================================================================
 *  HANDLES  (draggable anchor points of each shape)
 * ================================================================== */
function handlesOf(s) {
  switch (s.type) {
    case 'point':
    case 'open':
    case 'closed':
      return [{ x: s.x, y: s.y, key: 'p' }];
    case 'segment':
    case 'ray':
      return [{ x: s.x1, y: s.y1, key: 'a' }, { x: s.x2, y: s.y2, key: 'b' }];
    default:
      return []; // freehand has no individual handles
  }
}
function currentHandlePos(sel) {
  const s = sel.shape;
  if (sel.key === 'p') return { x: s.x, y: s.y };
  if (sel.key === 'a') return { x: s.x1, y: s.y1 };
  if (sel.key === 'b') return { x: s.x2, y: s.y2 };
  return null;
}
function setHandlePos(sel, gxp, gyp) {
  const s = sel.shape;
  if (sel.key === 'p') { s.x = gxp; s.y = gyp; }
  else if (sel.key === 'a') { s.x1 = gxp; s.y1 = gyp; }
  else if (sel.key === 'b') { s.x2 = gxp; s.y2 = gyp; }
}

/* find the top-most handle within grab distance of a screen point */
function hitHandle(px, py) {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    for (const h of handlesOf(s)) {
      if (Math.hypot(px - gx(h.x), py - gy(h.y)) <= HANDLE_R + 5) {
        return { shape: s, key: h.key };
      }
    }
  }
  return null;
}

/* distance from screen point to a shape, for eraser / whole-shape hits */
function distToShape(s, px, py) {
  const P = { x: px, y: py };
  switch (s.type) {
    case 'point': case 'open': case 'closed':
      return Math.hypot(px - gx(s.x), py - gy(s.y));
    case 'segment': case 'ray':
      return distToSeg(P, { x: gx(s.x1), y: gy(s.y1) }, { x: gx(s.x2), y: gy(s.y2) });
    case 'freehand': {
      let d = Infinity;
      for (let i = 1; i < s.pts.length; i++) {
        d = Math.min(d, distToSeg(P,
          { x: gx(s.pts[i - 1].x), y: gy(s.pts[i - 1].y) },
          { x: gx(s.pts[i].x), y: gy(s.pts[i].y) }));
      }
      if (s.pts.length === 1) d = Math.hypot(px - gx(s.pts[0].x), py - gy(s.pts[0].y));
      return d;
    }
  }
  return Infinity;
}
function distToSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
function hitShape(px, py) {
  let best = null, bestD = HIT_PAD;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const d = distToShape(shapes[i], px, py);
    if (d <= bestD) { bestD = d; best = shapes[i]; return best; }
  }
  return best;
}

/* ==================================================================
 *  POINTER INTERACTION
 * ================================================================== */
canvas.addEventListener('pointerdown', onDown);
canvas.addEventListener('pointermove', onMove);
window.addEventListener('pointerup', onUp);

function onDown(e) {
  canvas.setPointerCapture(e.pointerId);
  const { px, py } = eventPos(e);
  const g = snap({ x: sx(px), y: sy(py) });

  // pan: dedicated tool, held space, or middle-mouse
  if (tool === 'pan' || spaceDown || e.button === 1) {
    panning = { startPx: px, startPy: py, view: { ...view } };
    setHint('Panning…');
    return;
  }

  switch (tool) {
    case 'select': {
      const hit = hitHandle(px, py);
      if (hit) {
        selected = hit;
        dragging = { sel: hit };
        snapshot();               // record state before the move
        updateSelReadout();
        draw();
      } else {
        selected = null;
        updateSelReadout();
        draw();
      }
      break;
    }
    case 'point':
      addShape({ type: 'point', x: g.x, y: g.y });
      break;
    case 'open':
      addShape({ type: 'open', x: g.x, y: g.y });
      break;
    case 'closed':
      addShape({ type: 'closed', x: g.x, y: g.y });
      break;
    case 'eraser': {
      const s = hitShape(px, py);
      if (s) {
        snapshot();
        shapes = shapes.filter(o => o !== s);
        draw();
      }
      break;
    }
    case 'pencil':
      draft = { id: uid++, type: 'freehand', color: currentColor, pts: [g] };
      draw();
      break;
    case 'segment':
    case 'ray': {
      if (!draft) {
        // first click sets the anchor
        draft = {
          id: uid++, type: tool, color: currentColor, dashed: dashedEnabled,
          x1: g.x, y1: g.y, x2: g.x, y2: g.y,
        };
        setHint(tool === 'ray' ? 'Click the direction end of the ray' : 'Click the second endpoint');
      } else {
        // second click commits the shape
        draft.x2 = g.x; draft.y2 = g.y;
        commitDraft();
      }
      draw();
      break;
    }
  }
}

function onMove(e) {
  const { px, py } = eventPos(e);
  const raw = { x: sx(px), y: sy(py) };
  const g = snap(raw);
  cursorGraph = g;
  updateCursorReadout(g);

  if (panning) {
    const dx = (px - panning.startPx) / W * (panning.view.xMax - panning.view.xMin);
    const dy = (py - panning.startPy) / H * (panning.view.yMax - panning.view.yMin);
    view = {
      xMin: panning.view.xMin - dx, xMax: panning.view.xMax - dx,
      yMin: panning.view.yMin + dy, yMax: panning.view.yMax + dy,
    };
    syncWindowInputs();
    draw();
    return;
  }

  if (dragging) {
    setHandlePos(dragging.sel, g.x, g.y);
    updateSelReadout();
    draw();
    return;
  }

  if (draft) {
    if (draft.type === 'freehand') {
      const last = draft.pts[draft.pts.length - 1];
      if (!last || Math.hypot(g.x - last.x, g.y - last.y) > 0) draft.pts.push(g);
    } else {
      draft.x2 = g.x; draft.y2 = g.y; // live preview of segment / ray
    }
    draw();
    return;
  }

  // hover cue for select tool
  if (tool === 'select') {
    canvas.style.cursor = hitHandle(px, py) ? 'grab' : 'default';
  } else if (tool === 'pan') {
    canvas.style.cursor = 'grab';
  } else {
    canvas.style.cursor = 'crosshair';
  }
}

function onUp(e) {
  if (panning) { panning = null; setHint(''); return; }

  if (dragging) {
    dragging = null;
    setHint('');
    draw();
    return;
  }

  if (draft && draft.type === 'freehand') {
    if (draft.pts.length > 1) {
      snapshot();
      shapes.push(draft);
    }
    draft = null;
    draw();
    return;
  }
  // segment / ray drafts are committed on the second click, not on pointerup
}

function commitDraft() {
  // ignore zero-length shapes
  if (Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) < 1e-9) {
    draft = null;
    setHint('');
    return;
  }
  snapshot();
  shapes.push(draft);
  draft = null;
  setHint('');
}

function addShape(s) {
  s.id = uid++;
  s.color = currentColor;
  snapshot();
  shapes.push(s);
  draw();
}

/* ==================================================================
 *  READOUTS
 * ================================================================== */
function updateCursorReadout(g) {
  readCur.textContent = `cursor: (${fmt(tidy(g.x))}, ${fmt(tidy(g.y))})`;
}
function updateSelReadout() {
  if (!selected) { readSel.textContent = ''; return; }
  const h = currentHandlePos(selected);
  if (h) readSel.textContent = `selected: (${fmt(tidy(h.x))}, ${fmt(tidy(h.y))})`;
}
function setHint(t) { hintEl.textContent = t; }

/* ==================================================================
 *  ZOOM / PAN / WINDOW
 * ================================================================== */
function zoomAt(cx, cy, factor) {
  const gxp = sx(cx), gyp = sy(cy);
  view = {
    xMin: gxp + (view.xMin - gxp) * factor,
    xMax: gxp + (view.xMax - gxp) * factor,
    yMin: gyp + (view.yMin - gyp) * factor,
    yMax: gyp + (view.yMax - gyp) * factor,
  };
  syncWindowInputs();
  draw();
}
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const { px, py } = eventPos(e);
  zoomAt(px, py, e.deltaY > 0 ? 1.12 : 1 / 1.12);
}, { passive: false });

function syncWindowInputs() {
  document.getElementById('xMin').value = fmt(tidy(view.xMin));
  document.getElementById('xMax').value = fmt(tidy(view.xMax));
  document.getElementById('yMin').value = fmt(tidy(view.yMin));
  document.getElementById('yMax').value = fmt(tidy(view.yMax));
}
function applyWindow() {
  const xa = parseFloat(document.getElementById('xMin').value);
  const xb = parseFloat(document.getElementById('xMax').value);
  const ya = parseFloat(document.getElementById('yMin').value);
  const yb = parseFloat(document.getElementById('yMax').value);
  if ([xa, xb, ya, yb].some(Number.isNaN) || xb <= xa || yb <= ya) {
    setHint('Check window: max must exceed min');
    setTimeout(() => setHint(''), 1800);
    syncWindowInputs();
    return;
  }
  view = { xMin: xa, xMax: xb, yMin: ya, yMax: yb };
  draw();
}

/* ==================================================================
 *  EXPORT PNG
 * ================================================================== */
function exportPNG() {
  // render at 2x on an opaque light background regardless of screen theme
  const scale = 2;
  const out = document.createElement('canvas');
  out.width = Math.round(W * scale);
  out.height = Math.round(H * scale);
  const octx = out.getContext('2d');
  octx.scale(scale, scale);

  // redirect the shared renderer at the export context + light palette
  const mainCtx = ctx;
  ctx = octx;
  colorOverride = { bg: '#ffffff', minor: '#eef2f7', major: '#dbe3ee', axis: '#94a3b8', text: '#475569' };
  renderScene();
  colorOverride = null;
  ctx = mainCtx;
  draw();   // restore the live view

  out.toBlob((blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'graph-sketch.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, 'image/png');
}

/* ==================================================================
 *  UI WIRING
 * ================================================================== */
function buildSwatches() {
  const wrap = document.getElementById('swatches');
  COLORS.forEach((col, i) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (i === 0 ? ' active' : '');
    b.style.background = col;
    b.title = col;
    b.addEventListener('click', () => {
      currentColor = col;
      wrap.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
      b.classList.add('active');
      if (draft) draft.color = col;
      draw();
    });
    wrap.appendChild(b);
  });
}

function selectTool(name) {
  tool = name;
  draft = null;
  selected = null;
  setHint('');
  updateSelReadout();
  document.querySelectorAll('.tool').forEach(t =>
    t.classList.toggle('active', t.dataset.tool === name));
  draw();
}

function wireUI() {
  document.querySelectorAll('.tool').forEach(btn => {
    btn.addEventListener('click', () => selectTool(btn.dataset.tool));
  });

  document.getElementById('snapToggle').addEventListener('change', e => { snapEnabled = e.target.checked; });
  document.getElementById('dashToggle').addEventListener('change', e => {
    dashedEnabled = e.target.checked;
    if (draft && (draft.type === 'segment' || draft.type === 'ray')) { draft.dashed = dashedEnabled; draw(); }
  });

  document.getElementById('applyWindow').addEventListener('click', applyWindow);
  ['xMin', 'xMax', 'yMin', 'yMax'].forEach(id =>
    document.getElementById(id).addEventListener('keydown', e => { if (e.key === 'Enter') applyWindow(); }));

  document.getElementById('zoomIn').addEventListener('click', () => zoomAt(W / 2, H / 2, 1 / 1.25));
  document.getElementById('zoomOut').addEventListener('click', () => zoomAt(W / 2, H / 2, 1.25));
  document.getElementById('resetView').addEventListener('click', () => { view = { ...DEFAULT_VIEW }; syncWindowInputs(); draw(); });

  document.getElementById('undo').addEventListener('click', undo);
  document.getElementById('redo').addEventListener('click', redo);
  document.getElementById('clear').addEventListener('click', () => {
    if (!shapes.length) return;
    snapshot();
    shapes = [];
    selected = null;
    updateSelReadout();
    draw();
  });
  document.getElementById('exportPng').addEventListener('click', exportPNG);
}

/* keyboard shortcuts */
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.code === 'Space') { spaceDown = true; canvas.style.cursor = 'grab'; e.preventDefault(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
  if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
  if (e.key === 'Escape') { draft = null; setHint(''); draw(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (selected) { snapshot(); shapes = shapes.filter(s => s !== selected.shape); selected = null; updateSelReadout(); draw(); }
    return;
  }
  const map = { v: 'select', p: 'point', l: 'segment', r: 'ray', f: 'pencil', o: 'open', c: 'closed', e: 'eraser', h: 'pan' };
  const t = map[e.key.toLowerCase()];
  if (t) selectTool(t);
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') { spaceDown = false; canvas.style.cursor = tool === 'select' ? 'default' : 'crosshair'; }
});

/* ==================================================================
 *  RESIZE / DPR
 * ================================================================== */
function resize() {
  dpr = window.devicePixelRatio || 1;
  const r = stage.getBoundingClientRect();
  W = r.width;
  H = r.height;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}
window.addEventListener('resize', resize);
if (window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener.bind(mq))(draw);
}

/* ==================================================================
 *  BOOT
 * ================================================================== */
buildSwatches();
wireUI();
selectTool('select');
syncWindowInputs();
updateUndoRedo();
resize();
setHint('Pick a tool to start sketching');
setTimeout(() => setHint(''), 2600);

/* ------------------------------------------------------------------ *
 *  Debug / test hooks — used by the automated interaction tests.
 *  Harmless in normal use; they expose read-only views of state.
 * ------------------------------------------------------------------ */
window.__shapes = () => JSON.parse(JSON.stringify(shapes));
window.__view = () => ({ ...view });
window.__toScreen = (x, y) => ({ px: gx(x), py: gy(y) });
window.__snapTest = (x, y) => snap({ x, y });
