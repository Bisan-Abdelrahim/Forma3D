import * as THREE from 'three';
import { SKETCH_TOOLS, TOOL_BY_ID } from './SketchToolRegistry.js';
import { SKETCH_FONTS } from './SketchFont.js';

/**
 * Sketch Workspace UI:
 * - Clean Fusion-inspired categorized Sketch Toolbar ribbon (Create, Modify, Constraints, Dimensions, Settings, Finish Sketch)
 * - Frequently used tools directly accessible; secondary tools inside tidy dropdown menus
 * - Contextual numeric HUD & tool options panel (only shown when relevant)
 * - Plane selection modal (XY / XZ / YZ / Click 3D Face)
 * - Interactive 3D Profile Modeling panel (Extrude + draggable depth handle, Revolve, Sweep, Loft)
 *
 * Strictly null-safe for lightweight Node test DOM mocks.
 */
export class SketchUI {
  constructor(editor, manager) {
    this.editor = editor;
    this.manager = manager;
    this.ribbonEl = null;
    this.planeDialogEl = null;
    this.numericHudEl = null;
    this.modelingPanelEl = null;
    this.extrudeHandleEl = null;
    this.mounted = false;
  }

  mount() {
    if (this.mounted || typeof document === 'undefined') return;
    const shelf = document.getElementById('tool-shelf');
    const viewport = this.editor.ui?.viewport;
    if (!shelf || !viewport || typeof shelf.insertAdjacentElement !== 'function') return;

    this.mounted = true;

    // 1. Categorized Sketch Toolbar Ribbon right below #tool-shelf (hidden unless in Sketch Mode)
    const ribbon = document.createElement('div');
    ribbon.id = 'sketch-toolbar';
    ribbon.className = 'sketch-toolbar';
    ribbon.hidden = true;
    ribbon.setAttribute('role', 'toolbar');
    ribbon.setAttribute('aria-label', 'Sketch workspace tools');
    ribbon.innerHTML = this.buildRibbonHTML();
    shelf.insertAdjacentElement('afterend', ribbon);
    this.ribbonEl = ribbon;

    // 2. Compact Plane Selection strip docked cleanly inside #viewport (keeps ViewCube & Formi clear)
    const planeDlg = document.createElement('div');
    planeDlg.id = 'sketch-plane-dialog';
    planeDlg.className = 'sketch-context-strip';
    planeDlg.hidden = true;
    planeDlg.innerHTML = `
      <span class="sketch-strip-label">Sketch Plane</span>
      <div class="sketch-plane-row">
        <button type="button" data-sketch-plane="XZ" title="Top / Ground plane">XZ <small>Top</small></button>
        <button type="button" data-sketch-plane="XY" title="Front plane">XY <small>Front</small></button>
        <button type="button" data-sketch-plane="YZ" title="Right plane">YZ <small>Right</small></button>
      </div>
      <label class="sketch-strip-field">Offset <input type="number" id="sketch-plane-offset" value="0" step="1"> mm</label>
      <span class="sketch-strip-hint">or click any flat 3D face</span>
      <button type="button" id="sketch-plane-cancel" class="sketch-icon-close" aria-label="Cancel plane selection">×</button>
    `;
    viewport.appendChild(planeDlg);
    this.planeDialogEl = planeDlg;

    // 3. Contextual Numeric Entry & Tool Options HUD inside #viewport
    const hud = document.createElement('div');
    hud.id = 'sketch-numeric-hud';
    hud.className = 'sketch-numeric-hud';
    hud.hidden = true;
    viewport.appendChild(hud);
    this.numericHudEl = hud;

    // 4. Interactive Profile 3D Modeling Panel (Extrude / Revolve / Sweep / Loft) inside #viewport
    const modPanel = document.createElement('div');
    modPanel.id = 'sketch-modeling-panel';
    modPanel.className = 'sketch-floating-card sketch-modeling-card';
    modPanel.hidden = true;
    viewport.appendChild(modPanel);
    this.modelingPanelEl = modPanel;

    // 5. Draggable 3D Extrude Depth Handle inside #viewport
    const handle = document.createElement('button');
    handle.id = 'sketch-extrude-handle';
    handle.type = 'button';
    handle.className = 'sketch-extrude-handle';
    handle.hidden = true;
    handle.textContent = '↕ 10 mm';
    handle.title = 'Drag up or down to set extrusion depth';
    viewport.appendChild(handle);
    this.extrudeHandleEl = handle;
  }

  buildRibbonHTML() {
    const btn = t => `<button type="button" class="sketch-tool-btn" data-sketch-tool="${t.id}" title="${t.tooltip}" aria-pressed="false">${t.name}${t.shortcut ? ` <kbd>${t.shortcut}</kbd>` : ''}</button>`;

    const primaryCreate = SKETCH_TOOLS.filter(t => t.group === 'create' && t.primary);
    const moreCreate = SKETCH_TOOLS.filter(t => t.group === 'create' && !t.primary);
    const primaryModify = SKETCH_TOOLS.filter(t => t.group === 'modify' && t.primary);
    const moreModify = SKETCH_TOOLS.filter(t => t.group === 'modify' && !t.primary);
    const constraints = SKETCH_TOOLS.filter(t => t.group === 'constraint');
    const dims = SKETCH_TOOLS.filter(t => t.group === 'dimension');

    // Group secondary creation tools by subGroup for clean readability
    const subGroups = new Map();
    for (const t of moreCreate) {
      const k = t.subGroup ?? 'More';
      if (!subGroups.has(k)) subGroups.set(k, []);
      subGroups.get(k).push(t);
    }
    let moreCreateHTML = '';
    for (const [heading, list] of subGroups.entries()) {
      moreCreateHTML += `<p class="menu-heading">${heading}</p>${list.map(btn).join('')}`;
    }

    return `
      <div class="sketch-ribbon-group" data-group="create">
        <span class="sketch-group-tag">Create</span>
        ${primaryCreate.map(btn).join('')}
        <details class="dropdown sketch-dropdown" id="sketch-create-more">
          <summary>More ▾</summary>
          <div class="menu-panel sketch-menu-panel">${moreCreateHTML}</div>
        </details>
        <button type="button" id="sketch-construction-toggle" class="sketch-tool-btn" title="Toggle Construction Geometry (X)" aria-pressed="false">Construction <kbd>X</kbd></button>
      </div>

      <div class="sketch-ribbon-group" data-group="modify">
        <span class="sketch-group-tag">Modify</span>
        ${primaryModify.map(btn).join('')}
        <details class="dropdown sketch-dropdown" id="sketch-modify-more">
          <summary>More ▾</summary>
          <div class="menu-panel sketch-menu-panel">
            <p class="menu-heading">Sketch Modification</p>
            ${moreModify.map(btn).join('')}
            <hr>
            <button type="button" id="sketch-delete-entities" class="danger">Delete Selected <kbd>Del</kbd></button>
          </div>
        </details>
      </div>

      <div class="sketch-ribbon-group" data-group="constraints">
        <details class="dropdown sketch-dropdown" id="sketch-constraints-menu">
          <summary>Constraints ▾</summary>
          <div class="menu-panel sketch-menu-panel">
            <p class="menu-heading">Geometric Constraints</p>
            ${constraints.map(btn).join('')}
          </div>
        </details>
        <details class="dropdown sketch-dropdown" id="sketch-dimensions-menu">
          <summary>Dimension ▾</summary>
          <div class="menu-panel sketch-menu-panel">
            <p class="menu-heading">Driving Dimensions</p>
            ${dims.map(btn).join('')}
          </div>
        </details>
      </div>

      <div class="sketch-ribbon-group" data-group="settings">
        <button type="button" id="sketch-look-at-btn" class="sketch-tool-btn" title="Align camera perpendicular to the sketch plane">Look At</button>
        <details class="dropdown sketch-dropdown" id="sketch-settings-menu">
          <summary>Settings ▾</summary>
          <div class="menu-panel sketch-menu-panel sketch-settings-panel">
            <p class="menu-heading">Sketch Precision</p>
            <label><input type="checkbox" id="sketch-snap-enabled" checked> Enable Snapping</label>
            <label><input type="checkbox" id="sketch-grid-snap" checked> Grid Snap</label>
            <label>Grid Size (mm) <select id="sketch-grid-size"><option value="1">1 mm</option><option value="2">2 mm</option><option value="5" selected>5 mm</option><option value="10">10 mm</option></select></label>
            <label>Angle Snap <select id="sketch-angle-snap"><option value="0">Off</option><option value="5">5°</option><option value="15" selected>15°</option><option value="45">45°</option></select></label>
            <label><input type="checkbox" id="sketch-show-constraints" checked> Show Constraints</label>
            <label><input type="checkbox" id="sketch-show-dimensions" checked> Show Dimensions</label>
            <hr>
            <button type="button" id="sketch-look-at">Look Perpendicular to Plane</button>
          </div>
        </details>
      </div>

      <div class="sketch-ribbon-group sketch-finish-group">
        <span id="sketch-profile-badge" class="sketch-profile-badge">0 profiles</span>
        <button type="button" id="sketch-quick-extrude" class="sketch-3d-btn" title="Extrude closed profile(s) into 3D solid">Extrude</button>
        <button type="button" id="sketch-cancel" class="sketch-cancel-btn" title="Discard changes and exit Sketch Mode">Cancel</button>
        <button type="button" id="sketch-finish" class="sketch-finish-btn" title="Finish editing sketch and return to 3D">Finish Sketch</button>
      </div>
    `;
  }

  bind() {
    const e = this.editor;
    const m = this.manager;

    // Bind top-shelf Sketch Mode entry & 3D solid modeling buttons
    const createBtn = document.getElementById('create-sketch-btn');
    if (createBtn) {
      e.listen(createBtn, 'click', () => {
        if (m.sketchMode) m.finishSketch();
        else m.startPlaneSelection();
      });
    }
    const extrude3d = document.getElementById('sketch-extrude-btn');
    if (extrude3d) e.listen(extrude3d, 'click', () => m.startInteractiveExtrude());
    const revolve3d = document.getElementById('sketch-revolve-btn');
    if (revolve3d) e.listen(revolve3d, 'click', () => this.openRevolveDialog());
    const sweep3d = document.getElementById('sketch-sweep-btn');
    if (sweep3d) e.listen(sweep3d, 'click', () => this.openSweepDialog());
    const loft3d = document.getElementById('sketch-loft-btn');
    if (loft3d) e.listen(loft3d, 'click', () => this.openLoftDialog());

    if (!this.mounted) return;

    // Plane dialog buttons
    this.planeDialogEl?.addEventListener('click', event => {
      const planeBtn = event.target.closest?.('[data-sketch-plane]');
      if (planeBtn) {
        const offset = Number(document.getElementById('sketch-plane-offset')?.value) || 0;
        m.createSketch(planeBtn.dataset.sketchPlane, { enter: true, offset });
      }
    });
    document.getElementById('sketch-plane-cancel')?.addEventListener('click', () => m.cancelPlaneSelection());

    // Ribbon tool clicks
    this.ribbonEl?.addEventListener('click', event => {
      const btn = event.target.closest?.('[data-sketch-tool]');
      if (btn) {
        m.setTool(btn.dataset.sketchTool);
        // Close any open dropdown
        this.ribbonEl.querySelectorAll?.('details.dropdown').forEach(d => { d.open = false; });
      }
    });

    document.getElementById('sketch-construction-toggle')?.addEventListener('click', () => m.toggleConstructionMode());
    document.getElementById('sketch-delete-entities')?.addEventListener('click', () => m.applyModifyAction('delete'));
    document.getElementById('sketch-finish')?.addEventListener('click', () => m.finishSketch());
    document.getElementById('sketch-cancel')?.addEventListener('click', () => m.cancelSketch());
    document.getElementById('sketch-quick-extrude')?.addEventListener('click', () => m.startInteractiveExtrude());
    document.getElementById('sketch-look-at')?.addEventListener('click', () => m.lookAtSketch());
    document.getElementById('sketch-look-at-btn')?.addEventListener('click', () => m.lookAtSketch());

    // Settings bindings
    document.getElementById('sketch-snap-enabled')?.addEventListener('change', ev => {
      if (m.activeSketch) { m.activeSketch.settings.snapEnabled = ev.target.checked; m.refreshVisuals(); }
    });
    document.getElementById('sketch-grid-snap')?.addEventListener('change', ev => {
      if (m.activeSketch) { m.activeSketch.settings.gridSnap = ev.target.checked; }
    });
    document.getElementById('sketch-grid-size')?.addEventListener('change', ev => {
      if (m.activeSketch) { m.activeSketch.settings.gridSize = Number(ev.target.value) || 5; m.refreshVisuals(); }
    });
    document.getElementById('sketch-angle-snap')?.addEventListener('change', ev => {
      if (m.activeSketch) { m.activeSketch.settings.angleSnapDeg = Number(ev.target.value) || 0; }
    });
    document.getElementById('sketch-show-constraints')?.addEventListener('change', ev => {
      if (m.activeSketch) { m.activeSketch.settings.showConstraints = ev.target.checked; m.refreshVisuals(); }
    });
    document.getElementById('sketch-show-dimensions')?.addEventListener('change', ev => {
      if (m.activeSketch) { m.activeSketch.settings.showDimensions = ev.target.checked; m.refreshVisuals(); }
    });

    // Interactive Extrude drag handle
    this.bindExtrudeHandle();
  }

  bindExtrudeHandle() {
    const handle = this.extrudeHandleEl;
    if (!handle) return;
    let dragging = false;
    let startY = 0;
    let startDist = 10;

    handle.addEventListener('pointerdown', ev => {
      if (!this.manager.modelingSession || this.manager.modelingSession.type !== 'extrude') return;
      ev.preventDefault();
      ev.stopPropagation();
      dragging = true;
      startY = ev.clientY;
      startDist = this.manager.modelingSession.distance;
      handle.setPointerCapture?.(ev.pointerId);
    });
    handle.addEventListener('pointermove', ev => {
      if (!dragging || !this.manager.modelingSession) return;
      const dy = startY - ev.clientY; // drag up = positive distance
      const next = Math.round((startDist + dy * 0.4) * 2) / 2;
      if (Math.abs(next) >= 0.5) {
        this.manager.modelingSession.distance = next;
        handle.textContent = `↕ ${next.toFixed(1)} mm`;
        const distInput = document.getElementById('mod-extrude-dist');
        if (distInput) distInput.value = String(next);
        this.manager.updateModelingPreview();
      }
    });
    const endDrag = () => { dragging = false; };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
  }

  showPlaneDialog(show) {
    if (this.planeDialogEl) this.planeDialogEl.hidden = !show;
  }

  /**
   * Sync toolbar active states, profile badge, settings, and contextual tool option fields.
   */
  syncUI() {
    const m = this.manager;
    if (this.ribbonEl) {
      this.ribbonEl.hidden = !m.sketchMode;
      this.ribbonEl.querySelectorAll?.('[data-sketch-tool]').forEach(btn => {
        btn.setAttribute('aria-pressed', String(btn.dataset.sketchTool === m.activeTool));
      });
    }
    const cBtn = document.getElementById('sketch-construction-toggle');
    if (cBtn) cBtn.setAttribute('aria-pressed', String(m.constructionMode));

    const badge = document.getElementById('sketch-profile-badge');
    if (badge) {
      const count = m.detectedProfiles.length;
      const gaps = m.diagnostics.openEndpoints.length;
      if (count > 0) {
        badge.textContent = `${count} closed profile${count === 1 ? '' : 's'} ✓`;
        badge.dataset.state = 'valid';
      } else if (gaps > 0) {
        badge.textContent = `${gaps} open gap${gaps === 1 ? '' : 's'}`;
        badge.dataset.state = 'warning';
      } else {
        badge.textContent = '0 profiles';
        badge.dataset.state = 'empty';
      }
    }

    const sk = m.activeSketch;
    if (sk && m.sketchMode) {
      const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = !!v; };
      setChk('sketch-snap-enabled', sk.settings.snapEnabled);
      setChk('sketch-grid-snap', sk.settings.gridSnap);
      setChk('sketch-show-constraints', sk.settings.showConstraints);
      setChk('sketch-show-dimensions', sk.settings.showDimensions);
      const gs = document.getElementById('sketch-grid-size');
      if (gs) gs.value = String(sk.settings.gridSize);
      const as = document.getElementById('sketch-angle-snap');
      if (as) as.value = String(sk.settings.angleSnapDeg);
    }

    // Show contextual tool-specific options in numeric HUD when appropriate
    if (m.sketchMode) {
      this.renderToolContextBar();
    } else if (this.numericHudEl) {
      this.numericHudEl.hidden = true;
    }
  }

  /**
   * Contextual options bar for tools needing numeric parameters (Polygon sides, Text, Offset, Fillet, Chamfer, Patterns, Dimensions).
   */
  renderToolContextBar() {
    if (!this.numericHudEl) return;
    const m = this.manager;
    const tool = m.activeTool;
    const opts = m.toolOptions;

    if (tool === 'polygon_inscribed' || tool === 'polygon_circumscribed') {
      this.numericHudEl.hidden = false;
      this.numericHudEl.innerHTML = `<span class="hud-title">${TOOL_BY_ID.get(tool).name}</span><label>Sides <input type="number" id="hud-poly-sides" min="3" max="64" value="${opts.sides}"></label>`;
      document.getElementById('hud-poly-sides')?.addEventListener('change', ev => { opts.sides = Math.max(3, Math.min(64, Number(ev.target.value) || 6)); });
      return;
    }
    if (tool === 'freehand') {
      this.numericHudEl.hidden = false;
      this.numericHudEl.innerHTML = `<span class="hud-title">Freehand</span><label><input type="checkbox" id="hud-fh-smooth" ${opts.smoothFreehand ? 'checked' : ''}> Smooth</label><label>Simplify <input type="number" id="hud-fh-eps" step="0.2" min="0.1" max="5" value="${opts.simplifyEpsilon}"></label>`;
      document.getElementById('hud-fh-smooth')?.addEventListener('change', ev => { opts.smoothFreehand = ev.target.checked; });
      document.getElementById('hud-fh-eps')?.addEventListener('change', ev => { opts.simplifyEpsilon = Math.max(0.1, Number(ev.target.value) || 0.6); });
      return;
    }
    if (tool === 'text') {
      this.numericHudEl.hidden = false;
      const fontOpts = SKETCH_FONTS.map(f => `<option value="${f.id}" ${opts.textFont === f.id ? 'selected' : ''}>${f.label}</option>`).join('');
      this.numericHudEl.innerHTML = `
        <span class="hud-title">Sketch Text</span>
        <label>Text <input type="text" id="hud-text-val" value="${opts.text}" maxlength="32"></label>
        <label>Font <select id="hud-text-font">${fontOpts}</select></label>
        <label>Size (mm) <input type="number" id="hud-text-size" min="2" max="100" value="${opts.textSize}"></label>
        <label>Align <select id="hud-text-align"><option value="left" ${opts.textAlign === 'left' ? 'selected' : ''}>Left</option><option value="center" ${opts.textAlign === 'center' ? 'selected' : ''}>Center</option><option value="right" ${opts.textAlign === 'right' ? 'selected' : ''}>Right</option></select></label>
      `;
      document.getElementById('hud-text-val')?.addEventListener('input', ev => { opts.text = ev.target.value; });
      document.getElementById('hud-text-font')?.addEventListener('change', ev => { opts.textFont = ev.target.value; });
      document.getElementById('hud-text-size')?.addEventListener('change', ev => { opts.textSize = Math.max(2, Number(ev.target.value) || 10); });
      document.getElementById('hud-text-align')?.addEventListener('change', ev => { opts.textAlign = ev.target.value; });
      return;
    }
    if (tool === 'conic') {
      this.numericHudEl.hidden = false;
      this.numericHudEl.innerHTML = `<span class="hud-title">Conic</span><label>Rho (0.1–0.9) <input type="number" id="hud-conic-rho" step="0.05" min="0.1" max="0.9" value="${opts.rho}"></label>`;
      document.getElementById('hud-conic-rho')?.addEventListener('change', ev => { opts.rho = Math.min(0.9, Math.max(0.1, Number(ev.target.value) || 0.5)); });
      return;
    }
    if (tool === 'fillet' || tool === 'chamfer' || tool === 'offset') {
      const label = tool === 'fillet' ? 'Radius (mm)' : tool === 'chamfer' ? 'Distance (mm)' : 'Offset (mm)';
      const val = tool === 'fillet' ? opts.filletRadius : tool === 'chamfer' ? opts.chamferDist : opts.offsetDist;
      this.numericHudEl.hidden = false;
      this.numericHudEl.innerHTML = `<span class="hud-title">${TOOL_BY_ID.get(tool).name}</span><label>${label} <input type="number" id="hud-mod-val" step="0.5" value="${val}"></label>${tool === 'offset' ? '<button type="button" id="hud-mod-apply">Apply Offset</button>' : ''}`;
      document.getElementById('hud-mod-val')?.addEventListener('change', ev => {
        const v = Number(ev.target.value);
        if (tool === 'fillet') opts.filletRadius = Math.max(0.1, v || 3);
        else if (tool === 'chamfer') opts.chamferDist = Math.max(0.1, v || 3);
        else opts.offsetDist = v || 3;
      });
      document.getElementById('hud-mod-apply')?.addEventListener('click', () => {
        const v = Number(document.getElementById('hud-mod-val')?.value);
        opts.offsetDist = v;
        m.applyModifyAction('offset', { distance: v });
      });
      return;
    }
    if (tool === 'rect_pattern') {
      this.numericHudEl.hidden = false;
      this.numericHudEl.innerHTML = `
        <span class="hud-title">Rect Pattern</span>
        <label>Cols <input type="number" id="hud-rp-cols" min="1" max="20" value="${opts.patternCols}"></label>
        <label>Rows <input type="number" id="hud-rp-rows" min="1" max="20" value="${opts.patternRows}"></label>
        <label>ΔX <input type="number" id="hud-rp-dx" value="${opts.patternDx}"></label>
        <label>ΔY <input type="number" id="hud-rp-dy" value="${opts.patternDy}"></label>
        <button type="button" id="hud-rp-apply">Apply</button>
      `;
      document.getElementById('hud-rp-apply')?.addEventListener('click', () => {
        opts.patternCols = Number(document.getElementById('hud-rp-cols')?.value) || 2;
        opts.patternRows = Number(document.getElementById('hud-rp-rows')?.value) || 2;
        opts.patternDx = Number(document.getElementById('hud-rp-dx')?.value) || 20;
        opts.patternDy = Number(document.getElementById('hud-rp-dy')?.value) || 20;
        m.applyModifyAction('rect_pattern');
      });
      return;
    }
    if (tool === 'circ_pattern') {
      this.numericHudEl.hidden = false;
      this.numericHudEl.innerHTML = `
        <span class="hud-title">Circular Pattern</span>
        <label>Count <input type="number" id="hud-cp-count" min="2" max="48" value="${opts.patternCount}"></label>
        <label>Angle° <input type="number" id="hud-cp-angle" min="10" max="360" value="${opts.patternAngleDeg}"></label>
        <button type="button" id="hud-cp-apply">Apply Around Origin</button>
      `;
      document.getElementById('hud-cp-apply')?.addEventListener('click', () => {
        opts.patternCount = Number(document.getElementById('hud-cp-count')?.value) || 6;
        opts.patternAngleDeg = Number(document.getElementById('hud-cp-angle')?.value) || 360;
        m.applyModifyAction('circ_pattern', { cx: 0, cy: 0 });
      });
      return;
    }
    if (tool === 'rotate' || tool === 'scale') {
      const isRot = tool === 'rotate';
      this.numericHudEl.hidden = false;
      this.numericHudEl.innerHTML = `
        <span class="hud-title">${isRot ? 'Rotate' : 'Scale'}</span>
        <label>${isRot ? 'Angle (°)' : 'Factor'} <input type="number" id="hud-tr-val" step="${isRot ? '5' : '0.1'}" value="${isRot ? opts.rotateAngleDeg : opts.scaleFactor}"></label>
        <button type="button" id="hud-tr-apply">Apply</button>
      `;
      document.getElementById('hud-tr-apply')?.addEventListener('click', () => {
        const v = Number(document.getElementById('hud-tr-val')?.value);
        if (isRot) { opts.rotateAngleDeg = v; m.applyModifyAction('rotate', { angleDeg: v }); }
        else { opts.scaleFactor = v; m.applyModifyAction('scale', { factor: v }); }
      });
      return;
    }
    if (tool.startsWith('dim_')) {
      const dimType = tool.slice(4);
      const unit = dimType === 'angle' ? '°' : 'mm';
      this.numericHudEl.hidden = false;
      this.numericHudEl.innerHTML = `
        <span class="hud-title">Dimension: ${dimType}</span>
        <label>Value (${unit}) <input type="number" id="hud-dim-val" step="0.5" value="${dimType === 'angle' ? 90 : 30}"></label>
        <button type="button" id="hud-dim-apply">Set</button>
      `;
      document.getElementById('hud-dim-apply')?.addEventListener('click', () => {
        const v = Number(document.getElementById('hud-dim-val')?.value);
        m.applyDimension(dimType, v);
      });
      return;
    }

    if (!m.input.draftPoints.length) {
      this.numericHudEl.hidden = true;
    }
  }

  focusDimensionInput() {
    document.getElementById('hud-dim-val')?.focus?.();
  }

  /**
   * Show live numeric input boxes during active click-move drawing (e.g. exact 50 × 30 mm rectangle!).
   */
  updateNumericHud(spec) {
    if (!this.numericHudEl) return;
    if (!spec) {
      this.renderToolContextBar();
      return;
    }
    // Avoid clobbering while user is actively typing inside the HUD!
    if (this.numericHudEl.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') {
      return;
    }
    this.numericHudEl.hidden = false;
    const fieldsHTML = spec.fields.map(f =>
      `<label>${f.label} <input type="number" data-hud-field="${f.id}" step="0.5" value="${Number(f.value).toFixed(1)}"></label>`
    ).join('');
    this.numericHudEl.innerHTML = `
      <span class="hud-title">Exact Input</span>
      ${fieldsHTML}
      <button type="button" id="hud-exact-commit">Apply ↵</button>
    `;

    const commit = () => {
      const values = {};
      this.numericHudEl.querySelectorAll('[data-hud-field]').forEach(inp => {
        values[inp.dataset.hudField] = Number(inp.value);
      });
      this.manager.input.commitNumericValues(values);
    };
    document.getElementById('hud-exact-commit')?.addEventListener('click', commit);
    this.numericHudEl.querySelectorAll('[data-hud-field]').forEach(inp => {
      inp.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
      });
    });
  }

  // === 3D PROFILE MODELING PANELS ===

  showModelingPanel(session) {
    if (!this.modelingPanelEl || !session) return;
    const m = this.manager;
    const meshTargets = this.editor.state.objects.filter(o => o.isMesh && o.visible);
    const targetOpts = meshTargets.map(o =>
      `<option value="${o.userData.persistentId}" ${o.userData.persistentId === session.targetObjectId ? 'selected' : ''}>${o.name}</option>`
    ).join('');

    this.modelingPanelEl.hidden = false;
    this.modelingPanelEl.innerHTML = `
      <div class="sketch-card-head">
        <strong>Extrude Profile (${session.profiles.length})</strong>
        <button type="button" id="mod-cancel-x" class="sketch-icon-close" aria-label="Cancel">×</button>
      </div>
      <div class="sketch-form-grid">
        <label>Distance (mm)<input type="number" id="mod-extrude-dist" step="1" value="${session.distance}"></label>
        <label>Direction<select id="mod-extrude-dir">
          <option value="one_sided" ${session.direction === 'one_sided' ? 'selected' : ''}>One-Sided</option>
          <option value="symmetric" ${session.direction === 'symmetric' ? 'selected' : ''}>Symmetric</option>
          <option value="two_sided" ${session.direction === 'two_sided' ? 'selected' : ''}>Two-Sided</option>
        </select></label>
        <label id="mod-dist2-wrap" ${session.direction === 'two_sided' ? '' : 'hidden'}>Side 2 (mm)<input type="number" id="mod-extrude-dist2" step="1" value="${session.distance2}"></label>
        <label>Taper (°)<input type="number" id="mod-extrude-taper" step="1" min="-45" max="45" value="${session.taperAngleDeg}"></label>
        <label>Operation<select id="mod-extrude-op">
          <option value="new_body" ${session.operation === 'new_body' ? 'selected' : ''}>New Body</option>
          <option value="join" ${session.operation === 'join' ? 'selected' : ''}>Join (Union)</option>
          <option value="cut" ${session.operation === 'cut' ? 'selected' : ''}>Cut (Hole / Engrave)</option>
          <option value="intersect" ${session.operation === 'intersect' ? 'selected' : ''}>Intersect</option>
        </select></label>
        <label id="mod-target-wrap" ${session.operation === 'new_body' ? 'hidden' : ''}>Target Body<select id="mod-extrude-target">${targetOpts}</select></label>
        <label class="sketch-check-row"><input type="checkbox" id="mod-extrude-thin" ${session.thinWall ? 'checked' : ''}> Thin-Wall Shell</label>
        <label id="mod-wall-wrap" ${session.thinWall ? '' : 'hidden'}>Wall (mm)<input type="number" id="mod-extrude-wall" step="0.5" min="0.2" value="${session.wallThickness}"></label>
      </div>
      <div class="sketch-card-actions">
        <button type="button" id="mod-cancel">Cancel</button>
        <button type="button" id="mod-commit" class="sketch-finish-btn">Create 3D Solid</button>
      </div>
    `;

    if (this.extrudeHandleEl) {
      this.extrudeHandleEl.hidden = false;
      this.extrudeHandleEl.textContent = `↕ ${session.distance} mm`;
    }

    const syncPreview = () => {
      session.distance = Number(document.getElementById('mod-extrude-dist')?.value) || 10;
      session.direction = document.getElementById('mod-extrude-dir')?.value || 'one_sided';
      session.distance2 = Number(document.getElementById('mod-extrude-dist2')?.value) || 0;
      session.taperAngleDeg = Number(document.getElementById('mod-extrude-taper')?.value) || 0;
      session.operation = document.getElementById('mod-extrude-op')?.value || 'new_body';
      session.targetObjectId = document.getElementById('mod-extrude-target')?.value || session.targetObjectId;
      session.thinWall = !!document.getElementById('mod-extrude-thin')?.checked;
      session.wallThickness = Number(document.getElementById('mod-extrude-wall')?.value) || 2;
      const d2w = document.getElementById('mod-dist2-wrap'); if (d2w) d2w.hidden = session.direction !== 'two_sided';
      const tw = document.getElementById('mod-target-wrap'); if (tw) tw.hidden = session.operation === 'new_body';
      const ww = document.getElementById('mod-wall-wrap'); if (ww) ww.hidden = !session.thinWall;
      if (this.extrudeHandleEl) this.extrudeHandleEl.textContent = `↕ ${session.distance} mm`;
      m.updateModelingPreview();
    };

    for (const id of ['mod-extrude-dist', 'mod-extrude-dir', 'mod-extrude-dist2', 'mod-extrude-taper', 'mod-extrude-op', 'mod-extrude-target', 'mod-extrude-thin', 'mod-extrude-wall']) {
      document.getElementById(id)?.addEventListener('input', syncPreview);
      document.getElementById(id)?.addEventListener('change', syncPreview);
    }
    document.getElementById('mod-cancel')?.addEventListener('click', () => m.cancelModelingSession());
    document.getElementById('mod-cancel-x')?.addEventListener('click', () => m.cancelModelingSession());
    document.getElementById('mod-commit')?.addEventListener('click', () => {
      syncPreview();
      try {
        m.extrudeProfiles({
          sketchId: session.sketchId,
          profileIds: session.profiles.map(p => p.id),
          distance: session.distance,
          direction: session.direction,
          distance2: session.distance2,
          taperAngleDeg: session.taperAngleDeg,
          thinWall: session.thinWall,
          wallThickness: session.wallThickness,
          operation: session.operation
        });
      } catch (err) {
        m.setStatus(`Extrude error: ${err.message}`);
        m.assistant.emit('sketch:operation-error', { message: err.message });
      }
    });
  }

  openRevolveDialog() {
    const m = this.manager;
    const sketch = m.activeSketch ?? m.getSketchById(m.selectedSketchId);
    if (!sketch || !this.modelingPanelEl) {
      m.setStatus('Select a sketch with a closed profile to Revolve.');
      return;
    }
    if (m.sketchMode) m.finishSketch();
    const axisLines = sketch.entities.filter(e => e.type === 'line');
    const axisOpts = [
      '<option value="v">Sketch Y/V Axis (X = 0)</option>',
      '<option value="u">Sketch X/U Axis (Y = 0)</option>',
      ...axisLines.map(l => `<option value="ent:${l.id}">${l.construction ? 'Construction ' : ''}Line #${l.id}</option>`)
    ].join('');

    this.modelingPanelEl.hidden = false;
    this.modelingPanelEl.innerHTML = `
      <div class="sketch-card-head">
        <strong>Revolve Profile</strong>
        <button type="button" id="mod-cancel-x" class="sketch-icon-close">×</button>
      </div>
      <div class="sketch-form-grid">
        <label>Axis<select id="mod-rev-axis">${axisOpts}</select></label>
        <label>Angle (°)<input type="number" id="mod-rev-angle" min="5" max="360" step="15" value="360"></label>
        <label>Segments<input type="number" id="mod-rev-segs" min="16" max="96" step="8" value="48"></label>
      </div>
      <div class="sketch-card-actions">
        <button type="button" id="mod-cancel">Cancel</button>
        <button type="button" id="mod-commit" class="sketch-finish-btn">Revolve</button>
      </div>
    `;
    document.getElementById('mod-cancel')?.addEventListener('click', () => this.hideModelingPanel());
    document.getElementById('mod-cancel-x')?.addEventListener('click', () => this.hideModelingPanel());
    document.getElementById('mod-commit')?.addEventListener('click', () => {
      const axisSel = document.getElementById('mod-rev-axis')?.value ?? 'v';
      let axis = { p1: { x: 0, y: -10 }, p2: { x: 0, y: 10 } };
      if (axisSel === 'u') axis = { p1: { x: -10, y: 0 }, p2: { x: 10, y: 0 } };
      else if (axisSel.startsWith('ent:')) {
        const l = sketch.getEntity(Number(axisSel.slice(4)));
        if (l) axis = { p1: { x: l.x1, y: l.y1 }, p2: { x: l.x2, y: l.y2 } };
      }
      try {
        m.revolveProfile({
          sketchId: sketch.id,
          axis,
          angleDeg: Number(document.getElementById('mod-rev-angle')?.value) || 360,
          segments: Number(document.getElementById('mod-rev-segs')?.value) || 48
        });
      } catch (err) {
        m.setStatus(`Revolve error: ${err.message}`);
        m.assistant.emit('sketch:operation-error', { message: err.message });
      }
    });
  }

  openSweepDialog() {
    const m = this.manager;
    if (!this.modelingPanelEl || !m.sketches.length) {
      m.setStatus('Create a profile sketch and a path sketch to Sweep.');
      return;
    }
    if (m.sketchMode) m.finishSketch();
    const skOpts = m.sketches.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
    this.modelingPanelEl.hidden = false;
    this.modelingPanelEl.innerHTML = `
      <div class="sketch-card-head">
        <strong>Sweep Profile Along Path</strong>
        <button type="button" id="mod-cancel-x" class="sketch-icon-close">×</button>
      </div>
      <div class="sketch-form-grid">
        <label>Profile Sketch<select id="mod-sw-prof">${skOpts}</select></label>
        <label>Path Sketch<select id="mod-sw-path">${skOpts}</select></label>
      </div>
      <div class="sketch-card-actions">
        <button type="button" id="mod-cancel">Cancel</button>
        <button type="button" id="mod-commit" class="sketch-finish-btn">Sweep</button>
      </div>
    `;
    const pathSel = document.getElementById('mod-sw-path');
    if (pathSel && m.sketches.length >= 2) pathSel.value = String(m.sketches[1].id);
    document.getElementById('mod-cancel')?.addEventListener('click', () => this.hideModelingPanel());
    document.getElementById('mod-cancel-x')?.addEventListener('click', () => this.hideModelingPanel());
    document.getElementById('mod-commit')?.addEventListener('click', () => {
      try {
        m.sweepProfile({
          profileSketchId: Number(document.getElementById('mod-sw-prof')?.value),
          pathSketchId: Number(document.getElementById('mod-sw-path')?.value)
        });
      } catch (err) {
        m.setStatus(`Sweep error: ${err.message}`);
        m.assistant.emit('sketch:operation-error', { message: err.message });
      }
    });
  }

  openLoftDialog() {
    const m = this.manager;
    if (!this.modelingPanelEl || m.sketches.length < 2) {
      m.setStatus('Loft requires at least 2 sketches with closed profiles on different planes.');
      return;
    }
    if (m.sketchMode) m.finishSketch();
    const boxes = m.sketches.map(s =>
      `<label class="sketch-check-row"><input type="checkbox" data-loft-sketch="${s.id}" checked> ${s.name} (${s.plane.kind})</label>`
    ).join('');
    this.modelingPanelEl.hidden = false;
    this.modelingPanelEl.innerHTML = `
      <div class="sketch-card-head">
        <strong>Loft Between Sketches</strong>
        <button type="button" id="mod-cancel-x" class="sketch-icon-close">×</button>
      </div>
      <div class="sketch-form-grid">${boxes}</div>
      <div class="sketch-card-actions">
        <button type="button" id="mod-cancel">Cancel</button>
        <button type="button" id="mod-commit" class="sketch-finish-btn">Create Loft</button>
      </div>
    `;
    document.getElementById('mod-cancel')?.addEventListener('click', () => this.hideModelingPanel());
    document.getElementById('mod-cancel-x')?.addEventListener('click', () => this.hideModelingPanel());
    document.getElementById('mod-commit')?.addEventListener('click', () => {
      const ids = [];
      this.modelingPanelEl.querySelectorAll('[data-loft-sketch]').forEach(cb => {
        if (cb.checked) ids.push(Number(cb.dataset.loftSketch));
      });
      try {
        m.loftSketches({ sketchIds: ids });
      } catch (err) {
        m.setStatus(`Loft error: ${err.message}`);
        m.assistant.emit('sketch:operation-error', { message: err.message });
      }
    });
  }

  hideModelingPanel() {
    if (this.modelingPanelEl) this.modelingPanelEl.hidden = true;
    if (this.extrudeHandleEl) this.extrudeHandleEl.hidden = true;
  }

  dispose() {
    this.ribbonEl?.remove?.();
    this.planeDialogEl?.remove?.();
    this.numericHudEl?.remove?.();
    this.modelingPanelEl?.remove?.();
    this.extrudeHandleEl?.remove?.();
    this.mounted = false;
  }
}
