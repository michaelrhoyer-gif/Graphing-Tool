# Manual Graph Sketcher

A clean, browser-based tool that gives college-algebra students a coordinate
plane and lets them **sketch piecewise functions by hand**. Nothing is graphed
automatically — every point, segment, ray, and curve is placed by the student.
It is purpose-built for drawing piecewise-defined functions, so snapping,
endpoint circles, line segments, and rays are the priority.

No backend, no login, no external services, no build step.

---

## Quick start

You need [Node.js](https://nodejs.org/) (v14 or newer). Then, from the project
folder:

```bash
npm start
```

Open the printed URL (default **http://localhost:5173**) in your browser.

That's it — one command, zero dependencies to install. The bundled
`server.js` is a tiny static file server that uses only Node's built-in
modules.

> Prefer a different port? `PORT=8080 npm start`
>
> No Node at all? You can also just open `index.html` directly in a browser
> (double-click it). Everything works from `file://` except that some browsers
> restrict a few features on local files; running the server is recommended.

---

## The tools

The toolbar sits on the left (top on tablets). Hover any button for a tooltip;
each tool also has a one-key shortcut.

| Tool | Key | What it does |
|------|-----|--------------|
| **Select & move** | `V` | Drag any point or endpoint to reposition it. Click a handle to see its exact coordinates. `Delete` removes the selected item. |
| **Point** | `P` | Click to drop a point. |
| **Line segment** | `L` | Click the first endpoint, then the second. A live preview follows the cursor. |
| **Ray** | `R` | Click the start, then click the direction. An arrowhead is drawn on the far end. |
| **Freehand pencil** | `F` | Press and drag to draw a curve. |
| **Open circle** | `O` | Click to place a hollow endpoint (value *not* included). |
| **Closed circle** | `C` | Click to place a filled endpoint (value *included*). |
| **Eraser** | `E` | Click any piece to delete just that piece. |
| **Pan** | `H` | Drag to move the view. (You can also hold **Space** and drag with any tool, or drag with the middle mouse button.) |

### View & window

- **Zoom**: mouse wheel (zooms toward the cursor), or the `＋` / `－` buttons.
- **Pan**: the Pan tool, hold **Space** + drag, or middle-mouse drag.
- **Graph window**: type exact `x`/`y` min & max values and press **Apply
  window** (defaults to −10…10). **Reset** returns to −10…10.

### Drawing options

- **Snap to grid** (on by default): points lock to the nearest grid
  intersection for accurate coordinates. The grid spacing adapts as you zoom,
  so zooming in gives you finer snap targets (e.g. halves, fifths). Toggle it
  off for free placement.
- **Piece color**: pick a color before drawing so each piece of a piecewise
  function is visually distinct.
- **Dashed guide line**: draw segments/rays as dashed guide lines instead of
  solid.

### Coordinates readout

The bar at the bottom-left always shows the **cursor's coordinates** (snapped
when snapping is on) and the coordinates of any **selected** point or endpoint.

### Undo / redo / clear / export

- **Undo** `Ctrl+Z` / **Redo** `Ctrl+Y` (or `Ctrl+Shift+Z`).
- **Clear all** removes everything (undoable).
- **Export PNG** downloads the current graph — grid, axes, and all your marks —
  as `graph-sketch.png` on a clean white background at 2× resolution.

---

## Sketching a piecewise function (example)

To sketch something like

```
f(x) = x + 2     for x < 1
f(x) = 4         for x ≥ 1
```

1. Keep **Snap to grid** on.
2. With the **Ray** tool and a blue color, click near `(1, 3)` then click
   left/down to draw the `x + 2` piece heading toward −∞.
3. Switch to the **Open circle** tool and place a hollow dot at `(1, 3)` — the
   left piece does not include `x = 1`.
4. Change the color, pick the **Ray** tool, click `(1, 4)` then click right to
   draw the constant piece heading toward +∞.
5. With the **Closed circle** tool, place a filled dot at `(1, 4)` — the right
   piece includes `x = 1`.
6. **Export PNG** to hand it in.

---

## Project structure

```
index.html    Markup + toolbar
styles.css    Layout, theming (light/dark), responsive rules
app.js        All drawing, tools, transforms, undo/redo, export
server.js     Zero-dependency static file server
package.json  npm start script
```

Built with plain HTML, CSS, and JavaScript on a single `<canvas>`. Works on
desktop and tablet; the layout collapses the toolbar to the top on narrow
screens, and touch input (pen/finger) is supported.

## License

MIT
