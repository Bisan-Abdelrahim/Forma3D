import { logo } from '../components/Shell.js';

// Small inline SVGs keep the interface independent of icon libraries.
export function icon(name) {
  const paths = {
    plus: '<path d="M5 12h14M12 5v14"/>',
    layers: '<path d="m2 8 10-5 10 5-10 5L2 8Zm0 4 10 5 10-5M2 16l10 5 10-5"/>',
    controls: '<path d="M4 7h4m5 0h7M4 17h8m5 0h3"/><circle cx="10.5" cy="7" r="2.5"/><circle cx="14.5" cy="17" r="2.5"/>',
    sparkles: '<path d="M10 4Q11 12 18 13Q11 14 10 22Q9 14 2 13Q9 12 10 4ZM18 2v6m-3-3h6"/>',
    skew: '<path d="M2 19 9 5h13l-7 14H2Z"/><path stroke-dasharray="2 3" d="M2 17V5h6"/>',
    taper: '<path d="M4 20 8 4h8l4 16H4Zm-1-9h3m12 0h3M9 15h6"/>',
    bend: '<path d="M3 20Q3 4 20 4v7q-10 0-10 9H3ZM8 8l5 5"/>',
    twist: '<path d="M6 4c0 7 12 9 12 16H6C6 13 18 11 18 4H6Zm0 0q6 5 12 0M6 20q6-5 12 0"/>',
    bevel: '<path d="M4 4h10l6 6v10H4V4Zm9 0v7h7"/>',
    inset: '<path d="M3 3h18v18H3zM8 8h8v8H8zM3 3l5 5m8 8 5 5m0-18-5 5M3 21l5-5"/>',
    extrude: '<path d="m2 16 10-5 10 5-10 5zM12 15V3m-4 4 4-4 4 4"/>',
    cube: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="M3 8v9l9 5 9-5V8M12 13v9"/>',
    sphere: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
    cylinder: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 18c0 4 16 4 16 0"/>',
    group: '<rect x="3" y="3" width="12" height="12" rx="2"/><rect x="9" y="9" width="12" height="12" rx="2"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    hidden: '<path d="m3 3 18 18M9 5c7-2 13 7 13 7l-4 4M6 6l-4 6s5 9 14 6"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3"/>',
    unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0M12 14v3"/>',
    move: '<path d="M12 2v20M2 12h20m-13-7 3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3m14-6 3 3-3 3"/>',
    rotate: '<path d="M3 10a9 9 0 1 1 2 8M3 3v7h7"/>',
    scale: '<rect x="3" y="12" width="9" height="9" rx="1"/><path d="m11 13 10-10M14 3h7v7"/>',
    undo: '<path d="m8 4-5 5 5 5M3 9h11a6 6 0 0 1 0 12"/>',
    redo: '<path d="m16 4 5 5-5 5M21 9H10a6 6 0 0 0 0 12"/>',
    search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
    spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5L12 3ZM20 2v4m-2-2h4"/>',
    send: '<path d="m3 3 19 9-19 9 4-9-4-9ZM7 12h15"/>',
    frame: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
    chevron: '<path d="m7 10 5 5 5-5"/>',
    magnet: '<path d="M5 3v10a7 7 0 0 0 14 0V3h-5v10a2 2 0 0 1-4 0V3H5ZM5 7h5m4 0h5"/>',
    sketch: '<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="M13.5 6.5 17.5 10.5"/><path d="M3 20h18"/>',
    align: '<path d="M4 3v18"/><rect x="7" y="5" width="13" height="5" rx="1"/><rect x="7" y="14" width="9" height="5" rx="1"/>',
    alignMin: '<path d="M4 3v18"/><rect x="7" y="5" width="12" height="5" rx="1"/><rect x="7" y="14" width="8" height="5" rx="1"/>',
    alignCenter: '<path d="M12 3v18"/><rect x="5" y="5" width="14" height="5" rx="1"/><rect x="7" y="14" width="10" height="5" rx="1"/>',
    alignMax: '<path d="M20 3v18"/><rect x="5" y="5" width="12" height="5" rx="1"/><rect x="9" y="14" width="8" height="5" rx="1"/>',
    alignBottom: '<path d="M3 20h18"/><rect x="5" y="5" width="5" height="12" rx="1"/><rect x="14" y="9" width="5" height="8" rx="1"/>',
    alignMiddle: '<path d="M3 12h18"/><rect x="5" y="5" width="5" height="14" rx="1"/><rect x="14" y="7" width="5" height="10" rx="1"/>',
    alignTop: '<path d="M3 4h18"/><rect x="5" y="7" width="5" height="12" rx="1"/><rect x="14" y="7" width="5" height="8" rx="1"/>',
    distributeCenters: '<path d="M5 4v16M12 4v16M19 4v16"/><rect x="3" y="8" width="4" height="8" rx="1"/><rect x="10" y="6" width="4" height="12" rx="1"/><rect x="17" y="9" width="4" height="6" rx="1"/>',
    distributeGaps: '<rect x="3" y="6" width="4" height="12" rx="1"/><rect x="10" y="6" width="4" height="12" rx="1"/><rect x="17" y="6" width="4" height="12" rx="1"/><path d="M7 12h3M14 12h3"/>',
    dropGround: '<path d="M3 20h18"/><path d="M12 4v11m-4-4 4 4 4-4"/>'
  };
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.cube}</svg>`;
}

export function editorLayout(showCadPreview = false, showScadPreview = false) {
  return `
  <header id="toolbar">
    <a class="brand" href="#" aria-label="Forma3D editor">${logo}<strong>Forma<span>3D</span></strong></a>
    <span class="project-title">Untitled project</span>
    <nav class="main-menus" aria-label="Editor menus">
      <details class="dropdown" id="add-menu"><summary>${icon('plus')}Add ${icon('chevron')}</summary>
        <div class="menu-panel"><p class="menu-heading">Primitives</p>
          <button id="add-cube">${icon('cube')}<span>Cube</span></button>
          <button id="add-sphere">${icon('sphere')}<span>Sphere</span></button>
          <button id="add-cylinder">${icon('cylinder')}<span>Cylinder</span></button>
        </div>
      </details>
      <button id="create-sketch-btn" class="sketch-mode-btn" title="Create or edit a 2D Sketch" aria-pressed="false">${icon('sketch')}<span>Sketch</span></button>
      <details class="dropdown" id="profile-3d-menu"><summary>3D Create ${icon('chevron')}</summary>
        <div class="menu-panel">
          <p class="menu-heading">Profile-Based 3D</p>
          <button id="sketch-extrude-btn"><span>Extrude Profile</span><small>Solid / Cut</small></button>
          <button id="sketch-revolve-btn"><span>Revolve Profile</span><small>360° / Partial</small></button>
          <button id="sketch-sweep-btn"><span>Sweep Along Path</span><small>2D → 3D</small></button>
          <button id="sketch-loft-btn"><span>Loft Profiles</span><small>Multi-plane</small></button>
        </div>
      </details>
      <details class="dropdown" id="object-menu"><summary>Object ${icon('chevron')}</summary>
        <div class="menu-panel"><p class="menu-heading">Organize selection</p>
          <button id="group">${icon('group')}<span>Group Selection</span><small>2+ objects</small></button>
          <button id="ungroup">${icon('group')}<span>Ungroup</span></button>
          <hr><button id="duplicate"><span class="menu-symbol">⧉</span><span>Duplicate</span></button>
          <button id="export-stl"><span class="menu-symbol">⬇</span><span>Export STL (3D Print)</span></button>
          <button id="delete" class="danger"><span class="menu-symbol">×</span><span>Delete</span></button>
          <p class="menu-note">Ctrl + click objects to select several.</p>
        </div>
      </details>
      <details class="dropdown" id="view-menu"><summary>View ${icon('chevron')}</summary>
        <div class="menu-panel"><label>Projection<select id="view-projection"><option value="perspective">Perspective</option><option value="orthographic">Orthographic</option></select></label>
          <label>Display<select id="view-mode"><option value="solid">Solid</option><option value="wireframe">Wireframe</option><option value="xray">X-Ray</option></select></label>
          <hr><button id="frame-selected">${icon('frame')}<span>Frame Selected</span><kbd>F</kbd></button>
        </div>
      </details>
    </nav>
    <div class="history-actions"><button id="undo" class="icon-button" title="Undo" aria-label="Undo">${icon('undo')}</button><button id="redo" class="icon-button" title="Redo" aria-label="Redo">${icon('redo')}</button></div>
    <span class="workspace-badge">Local</span>
  </header>
  <nav id="tool-shelf" aria-label="Modeling tools">
    <button id="edit-mode" class="mode-button" title="Switch Object / Edit Mode (Tab)">Object Mode</button>
    <div class="transform-tools" role="group" aria-label="Transform mode">
      <button id="move-mode" aria-pressed="true" title="Move (M)">${icon('move')}<span>Move</span><kbd>M</kbd></button>
      <button id="rotate-mode" aria-pressed="false" title="Rotate (R)">${icon('rotate')}<span>Rotate</span><kbd>R</kbd></button>
      <button id="scale-mode" aria-pressed="false" title="Scale (S)">${icon('scale')}<span>Scale</span><kbd>S</kbd></button>
    </div>
    <button id="align-tool" class="align-mode-btn" aria-pressed="false" title="Interactive Align (select 2+ objects)">${icon('align')}<span>Align</span></button>
    <label class="space-control"><span class="sr-only">Transform space</span><select id="transform-space" aria-label="Transform space"><option value="world">World</option><option value="local">Local</option></select></label>
    <details class="dropdown" id="snap-menu"><summary>${icon('magnet')} Snap ${icon('chevron')}</summary><div class="menu-panel">
      <p class="menu-heading">Transform snapping</p>
      <label>Translation<select id="translation-snap"><option value="0">Off</option><option>1</option><option>5</option><option>10</option></select></label>
      <label>Rotation<select id="rotation-snap"><option value="0">Off</option><option value="5">5°</option><option value="15">15°</option><option value="45">45°</option></select></label>
      <label>Scale<select id="scale-snap"><option value="0">Off</option><option>0.1</option><option>0.25</option><option>0.5</option></select></label>
    </div></details>
    <div id="mesh-tools" class="mesh-tools" hidden><span class="group-label">Select</span><button id="vertex-mode">Vertex <kbd>1</kbd></button><button id="edge-mode">Edge <kbd>2</kbd></button><button id="face-mode">Face <kbd>3</kbd></button></div>
    <span class="toolbar-hint">Orbit: drag · Zoom: scroll</span>
    <label hidden><input id="snap" type="checkbox">Snap 1 unit</label>
  </nav>
  <main id="editor">
    <div class="scene-rail">
      <aside class="objects-panel" aria-label="Scene objects">
        <div class="panel-heading"><h2>${icon('layers')} Objects</h2><span id="object-count" class="count-badge">0</span></div>
        <label class="search-box">${icon('search')}<input id="object-search" type="search" placeholder="Search objects…" aria-label="Search objects" autocomplete="off"></label>
        <div id="outliner" aria-label="Editable objects"></div>
        <p id="outliner-empty" class="empty-message" hidden>No matching objects.</p>
        <footer class="outliner-footer"><p><kbd>Ctrl</kbd> + click to select multiple</p><span id="selection-count">No objects selected</span></footer>
      </aside>
      <details class="formi-assistant" open>
        <summary id="ai-title">${icon('sparkles')} Ask Formi ${icon('chevron')}</summary>
        <section id="ai-panel" aria-labelledby="ai-title">
          <div class="ai-welcome"><p>Describe a part in millimeters to create an editable model.</p></div>
          <p id="ai-status" role="status" aria-live="polite"></p>
          <div class="ai-composer"><label class="sr-only" for="ai-instruction">AI CAD instruction</label><textarea id="ai-instruction" rows="3" maxlength="2000" placeholder="Create a centered plate measuring 60 x 40 x 10 mm…"></textarea><div class="composer-footer"><span>Enter to generate</span><button id="ai-send" title="Generate 3D CAD model" aria-label="Generate 3D CAD model">${icon('send')}</button></div></div>
          <p class="ai-footnote">Powered by Forma3D Stage 3 CAD · Verified watertight geometry in mm.</p>
        </section>
      </details>
    </div>
    <section class="viewport-column" aria-label="3D workspace">
      <div id="viewport"></div>
      <footer class="viewport-footer"><p id="tool-status" role="status" aria-live="polite"></p><div id="workspace-grid">Grid: 1 mm</div><span><kbd>F</kbd> Frame selected</span></footer>
    </section>
    <aside class="inspector" aria-label="Selection properties">
      <div class="inspector-properties">
        <div class="panel-heading"><h2>${icon('controls')} Properties</h2></div>
        <svg class="selection-art" viewBox="0 0 164 114" fill="none" stroke="currentColor" aria-hidden="true">
          <ellipse cx="82" cy="58" rx="78" ry="24" transform="rotate(-18 82 58)" stroke="var(--gleam)" opacity=".6"/>
          <g stroke-dasharray="2 4"><path d="m15 39 121 62M25 101l124-62M82 0v114"/><circle cx="82" cy="57" r="48"/></g>
          <path d="m82 23 32 17v34L82 91 50 74V40Z" fill="var(--quiet)" stroke-width="1.5"/>
          <path d="m50 40 32 17 32-17M82 57v34M66 31l32 17v15" stroke-width="1.5"/>
          <path d="m50 74 32-17 32 17M82 23v34" opacity=".6" stroke-dasharray="2 4"/>
          <circle cx="139" cy="28" r="3" fill="var(--gleam)" stroke="none"/>
        </svg>
        <p id="selection-name">No selection</p>
        <p id="property-hint" class="property-hint">Select an object in the scene or Objects list.</p>
        <details class="panel-section" open><summary><span id="transform-title">Object transform</span><small id="transform-context">XYZ</small></summary><div id="properties"></div></details>
        <details class="panel-section" id="appearance-panel">
          <summary><span>Appearance</span><small id="appearance-summary">No selection</small></summary>
          <div id="appearance-controls" class="appearance-controls">
            <div class="appearance-primary-row">
              <button id="appearance-swatch" class="appearance-swatch-btn" type="button" aria-label="Open color picker" aria-expanded="false" aria-controls="appearance-picker" title="Pick object color">
                <span id="appearance-swatch-chip" class="appearance-swatch-chip" aria-hidden="true"></span>
              </button>
              <label class="appearance-hex-field">
                <span class="sr-only">Hex color</span>
                <input id="appearance-hex" type="text" maxlength="7" spellcheck="false" autocomplete="off" placeholder="#00FF88" aria-label="Hexadecimal color">
              </label>
            </div>
            <div id="appearance-picker" class="appearance-picker" hidden>
              <div id="appearance-sv-pad" class="appearance-sv-pad" role="slider" tabindex="0" aria-label="Color saturation and brightness" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
                <span id="appearance-sv-thumb" class="appearance-sv-thumb" aria-hidden="true"></span>
              </div>
              <label class="appearance-hue-row">
                <span class="appearance-sub-label">Hue</span>
                <input id="appearance-hue" class="appearance-hue-slider" type="range" min="0" max="360" step="1" value="152" aria-label="Color hue">
              </label>
              <div class="appearance-picker-actions">
                <button id="appearance-cancel" type="button">Cancel</button>
                <button id="appearance-apply" class="appearance-apply-btn" type="button">Apply</button>
              </div>
            </div>
            <div class="appearance-group">
              <span class="appearance-sub-label">Palette</span>
              <div id="appearance-presets" class="appearance-swatches" role="group" aria-label="Preset colors"></div>
            </div>
            <div class="appearance-group">
              <span class="appearance-sub-label">Recent</span>
              <div id="appearance-recent" class="appearance-swatches appearance-recent" role="group" aria-label="Recently used colors"></div>
            </div>
            <button id="appearance-reset" class="appearance-reset-btn" type="button" title="Reset to default color">Reset to default</button>
            <p id="appearance-status" class="appearance-status" hidden></p>
          </div>
        </details>
        <details class="panel-section" id="shape-tools-panel" open><summary>Shape tools <small id="active-shape-tool">Choose a tool</small></summary>
          <div class="shape-tool-groups">
          <div id="object-tools" class="shape-tools"><button id="skew-tool" aria-pressed="false">${icon('skew')}Skew</button><button id="taper-tool" aria-pressed="false">${icon('taper')}Taper</button><button id="bend-tool" aria-pressed="false">${icon('bend')}Bend</button><button id="twist-tool" aria-pressed="false">${icon('twist')}Twist</button></div>
          <div id="bevel-tools" class="shape-tools"><button id="bevel-tool" aria-pressed="false" title="Chamfer edges of the selected mesh">${icon('bevel')}Bevel</button></div>
          <div id="face-tools" class="shape-tools" hidden><button id="inset-tool" aria-pressed="false">${icon('inset')}Inset</button><button id="extrude-tool" aria-pressed="false">${icon('extrude')}Extrude</button></div>
          </div>
          <div id="tool-options"><div id="skew-axes" hidden><label>Tilt<select id="skew-axis"><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select></label><label>Along<select id="skew-relativeTo"><option value="x">X</option><option value="y" selected>Y</option><option value="z">Z</option></select></label></div>
          <div id="taper-options" hidden><label>Axis<select id="taper-axis"><option value="x">X</option><option value="y" selected>Y</option><option value="z">Z</option></select></label><label>End<select id="taper-end"><option value="positive">Positive (+)</option><option value="negative">Negative (−)</option></select></label></div>
          <div id="bend-options" hidden><label>Along<select id="bend-axis"><option value="x">X</option><option value="y" selected>Y</option><option value="z">Z</option></select></label><label>Toward<select id="bend-direction"><option value="x">X</option><option value="y">Y</option><option value="z">Z</option></select></label></div>
          <div id="twist-options" hidden><label class="twist-axis-field">Axis<select id="twist-axis"><option value="x">X</option><option value="y" selected>Y</option><option value="z">Z</option></select></label><label class="twist-angle-field"><span class="twist-angle-header"><span>Angle °</span><span id="twist-live-angle" class="twist-live-angle" aria-live="polite">0°</span></span><span class="twist-angle-controls"><input id="twist-angle" type="number" min="-360" max="360" step="1" value="0" aria-label="Twist angle in degrees"><button id="twist-apply" type="button" title="Apply twist angle">Apply</button></span></label></div></div>
          <p class="section-help">Drag the yellow handle to shape. Esc cancels.</p>
        </details>
        <details class="panel-section" id="align-panel">
          <summary><span>Align &amp; Distribute</span><small id="align-summary">2+ objects</small></summary>
          <div id="align-controls" class="align-controls">
            <button id="align-interactive-btn" class="align-interactive-btn" type="button" aria-pressed="false" title="Show interactive 3D alignment handles in the viewport">${icon('align')}<span id="align-interactive-label">Interactive Align</span></button>
            <div class="align-reference-row">
              <label for="align-reference" class="align-sub-label">Reference</label>
              <select id="align-reference" aria-label="Alignment reference">
                <option value="selection">Selection Bounds</option>
                <option value="active">Active Object</option>
              </select>
            </div>
            <p id="align-active-ref-label" class="align-active-ref-label" hidden></p>
            <div class="align-group" role="group" aria-label="Align objects">
              <span class="align-sub-label">Align</span>
              <div class="align-axis-rows">
                <div class="align-axis-row axis-x">
                  <span class="align-axis-tag">X</span>
                  <button id="align-x-min" class="align-op-btn" type="button" title="Align Minimum X" aria-label="Align Minimum X">${icon('alignMin')}<span>Min</span></button>
                  <button id="align-x-center" class="align-op-btn" type="button" title="Align Center X" aria-label="Align Center X">${icon('alignCenter')}<span>Mid</span></button>
                  <button id="align-x-max" class="align-op-btn" type="button" title="Align Maximum X" aria-label="Align Maximum X">${icon('alignMax')}<span>Max</span></button>
                </div>
                <div class="align-axis-row axis-y">
                  <span class="align-axis-tag">Y</span>
                  <button id="align-y-min" class="align-op-btn" type="button" title="Align Minimum Y (Bottom)" aria-label="Align Minimum Y">${icon('alignBottom')}<span>Min</span></button>
                  <button id="align-y-center" class="align-op-btn" type="button" title="Align Center Y (Middle)" aria-label="Align Center Y">${icon('alignMiddle')}<span>Mid</span></button>
                  <button id="align-y-max" class="align-op-btn" type="button" title="Align Maximum Y (Top)" aria-label="Align Maximum Y">${icon('alignTop')}<span>Max</span></button>
                </div>
                <div class="align-axis-row axis-z">
                  <span class="align-axis-tag">Z</span>
                  <button id="align-z-min" class="align-op-btn" type="button" title="Align Minimum Z" aria-label="Align Minimum Z">${icon('alignMin')}<span>Min</span></button>
                  <button id="align-z-center" class="align-op-btn" type="button" title="Align Center Z" aria-label="Align Center Z">${icon('alignCenter')}<span>Mid</span></button>
                  <button id="align-z-max" class="align-op-btn" type="button" title="Align Maximum Z" aria-label="Align Maximum Z">${icon('alignMax')}<span>Max</span></button>
                </div>
              </div>
            </div>
            <div id="align-distribute-group" class="align-group" role="group" aria-label="Distribute and space objects">
              <span class="align-sub-label">Distribute</span>
              <div class="align-dist-row">
                <span class="align-dist-label" title="Space bounding-box centers evenly (3+ objects)">${icon('distributeCenters')}<span>Centers</span></span>
                <div class="align-dist-axes">
                  <button id="distribute-centers-x" class="align-axis-btn axis-x" type="button" title="Distribute Centers along X (3+ objects)" aria-label="Distribute Centers along X">X</button>
                  <button id="distribute-centers-y" class="align-axis-btn axis-y" type="button" title="Distribute Centers along Y (3+ objects)" aria-label="Distribute Centers along Y">Y</button>
                  <button id="distribute-centers-z" class="align-axis-btn axis-z" type="button" title="Distribute Centers along Z (3+ objects)" aria-label="Distribute Centers along Z">Z</button>
                </div>
              </div>
              <div class="align-dist-row">
                <span class="align-dist-label" title="Equal empty gaps between boundaries (3+ objects)">${icon('distributeGaps')}<span>Gaps</span></span>
                <div class="align-dist-axes">
                  <button id="distribute-gaps-x" class="align-axis-btn axis-x" type="button" title="Distribute Equal Gaps along X (3+ objects)" aria-label="Distribute Equal Gaps along X">X</button>
                  <button id="distribute-gaps-y" class="align-axis-btn axis-y" type="button" title="Distribute Equal Gaps along Y (3+ objects)" aria-label="Distribute Equal Gaps along Y">Y</button>
                  <button id="distribute-gaps-z" class="align-axis-btn axis-z" type="button" title="Distribute Equal Gaps along Z (3+ objects)" aria-label="Distribute Equal Gaps along Z">Z</button>
                </div>
              </div>
              <div class="align-spacing-group">
                <span class="align-sub-label">Custom Spacing (mm)</span>
                <div class="align-spacing-row">
                  <input id="align-spacing-input" type="number" min="0" step="1" value="5" aria-label="Custom spacing in millimeters" title="Gap distance in millimeters (0 or greater)">
                  <select id="align-spacing-axis" aria-label="Custom spacing axis" title="Axis for custom spacing">
                    <option value="x">X</option>
                    <option value="y">Y</option>
                    <option value="z">Z</option>
                  </select>
                  <button id="align-spacing-preview" class="align-spacing-preview-btn" type="button" aria-pressed="false" title="Preview custom spacing before applying">Preview</button>
                  <button id="align-spacing-apply" class="align-spacing-apply-btn" type="button" title="Apply custom spacing">Apply</button>
                </div>
              </div>
            </div>
            <button id="align-drop-ground" class="align-ground-btn" type="button" title="Drop each selected object onto the ground plane (Y = 0)">${icon('dropGround')}<span>Drop to Ground (Y = 0)</span></button>
            <p id="align-status" class="align-status" role="status" aria-live="polite" hidden></p>
          </div>
        </details>
      </div>
      ${showScadPreview ? `<details id="scad-panel" class="panel-section">
        <summary>OpenSCAD developer preview</summary>
        <div class="ai-composer">
          <label for="scad-file">Load a .scad file</label>
          <input id="scad-file" type="file" accept=".scad">
          <label for="scad-source">OpenSCAD source</label>
          <textarea id="scad-source" rows="8" spellcheck="false" maxlength="65536"></textarea>
          <label for="scad-manifest">Design manifest (JSON, optional)</label>
          <textarea id="scad-manifest" rows="5" spellcheck="false" maxlength="196608"></textarea>
          <button id="scad-generate" type="button">Generate Preview</button>
          <div id="scad-design-controls" hidden>
            <p id="scad-link-status"></p>
            <div id="scad-parameters"></div>
            <label><input id="scad-replace-edits" type="checkbox"> Replace manually edited geometry on apply</label>
            <button id="scad-apply" type="button">Apply Parameters</button>
            <button id="scad-detach" type="button">Detach Design</button>
            <label for="scad-export-file">Design file</label>
            <select id="scad-export-file"></select>
            <button id="scad-download" type="button">Download</button>
            <p class="ai-footnote">Saved public scenes include their linked design source.</p>
          </div>
          <p id="scad-status" role="status" aria-live="polite"></p>
        </div>
      </details>` : ''}
    </aside>
  </main>`;
}
