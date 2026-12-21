import * as THREE from 'three';

const POLE_EPSILON = 1e-4;
const DRAG_THRESHOLD_PX = 4;
const DEFAULT_TRANSITION_MS = 280;
const ORBIT_RADIANS_PER_PIXEL = 0.01;
const CUBE_HALF_SIZE = 1.0;
const FACE_HALF_SIZE = 0.72;
const CUBE_CAMERA_FOV = 26;
const CUBE_CAMERA_DISTANCE = 7.4;

const DEFAULT_PALETTE = {
  face: '#33485e',
  faceHover: '#4d7792',
  edge: '#293c4f',
  edgeHover: '#5886a3',
  corner: '#243546',
  cornerHover: '#6a9bb8',
  border: '#5e8397',
  text: '#edf3f7',
  textHover: '#ffffff',
  outline: '#7da1b4',
  axisX: '#d86e6a',
  axisY: '#5cb08c',
  axisZ: '#6aa0db'
};

const FACE_SPECS = [
  { name: 'FRONT', dir: [0, 0, 1], rot: [0, 0, 0] },
  { name: 'BACK', dir: [0, 0, -1], rot: [0, Math.PI, 0] },
  { name: 'RIGHT', dir: [1, 0, 0], rot: [0, Math.PI / 2, 0] },
  { name: 'LEFT', dir: [-1, 0, 0], rot: [0, -Math.PI / 2, 0] },
  { name: 'TOP', dir: [0, 1, 0], rot: [-Math.PI / 2, 0, 0] },
  { name: 'BOTTOM', dir: [0, -1, 0], rot: [Math.PI / 2, 0, 0] }
];

function axisLabel(sx, sy, sz) {
  const parts = [];
  if (sy > 0) parts.push('TOP');
  else if (sy < 0) parts.push('BOTTOM');
  if (sz > 0) parts.push('FRONT');
  else if (sz < 0) parts.push('BACK');
  if (sx > 0) parts.push('RIGHT');
  else if (sx < 0) parts.push('LEFT');
  return parts.join('-');
}

function buildOrderedPolygonGeometry(vertices, outwardDir) {
  const pts = vertices.map(v => new THREE.Vector3(...v));
  const e1 = pts[1].clone().sub(pts[0]);
  const e2 = pts[2].clone().sub(pts[0]);
  const normal = e1.cross(e2);
  const outward = new THREE.Vector3(...outwardDir);

  if (normal.dot(outward) < 0) {
    pts.reverse();
  }

  const positions = [];
  for (const p of pts) positions.push(p.x, p.y, p.z);

  const indices = pts.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildEdgeGeometries(h, a) {
  const edges = [];
  const axes = [0, 1, 2];

  for (const zeroAxis of axes) {
    const active = axes.filter(idx => idx !== zeroAxis);
    const [i, j] = active;

    for (const si of [-1, 1]) {
      for (const sj of [-1, 1]) {
        const dir = [0, 0, 0];
        dir[i] = si;
        dir[j] = sj;

        const makeVert = (vi, vj, vk) => {
          const coords = [0, 0, 0];
          coords[i] = vi;
          coords[j] = vj;
          coords[zeroAxis] = vk;
          return coords;
        };

        const verts = [
          makeVert(si * h, sj * a, -a),
          makeVert(si * h, sj * a, a),
          makeVert(si * a, sj * h, a),
          makeVert(si * a, sj * h, -a)
        ];

        edges.push({
          name: axisLabel(dir[0], dir[1], dir[2]),
          dir,
          geometry: buildOrderedPolygonGeometry(verts, dir)
        });
      }
    }
  }
  return edges;
}

function buildCornerGeometries(h, a) {
  const corners = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const dir = [sx, sy, sz];
        const verts = [
          [sx * h, sy * a, sz * a],
          [sx * a, sy * h, sz * a],
          [sx * a, sy * a, sz * h]
        ];
        corners.push({
          name: axisLabel(sx, sy, sz),
          dir,
          geometry: buildOrderedPolygonGeometry(verts, dir)
        });
      }
    }
  }
  return corners;
}

function buildSeamOutlineGeometry(h, a) {
  const positions = [];
  const addSegment = (p1, p2) => {
    positions.push(p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
  };

  // Perimeter of each of the 6 faces (also forms the long sides of the 12 edges).
  for (const sign of [-1, 1]) {
    const xFace = [
      [sign * h, -a, -a], [sign * h, a, -a],
      [sign * h, a, a], [sign * h, -a, a]
    ];
    const yFace = [
      [-a, sign * h, -a], [a, sign * h, -a],
      [a, sign * h, a], [-a, sign * h, a]
    ];
    const zFace = [
      [-a, -a, sign * h], [a, -a, sign * h],
      [a, a, sign * h], [-a, a, sign * h]
    ];
    for (const quad of [xFace, yFace, zFace]) {
      for (let idx = 0; idx < 4; idx++) {
        addSegment(quad[idx], quad[(idx + 1) % 4]);
      }
    }
  }

  // Triangles of the 8 chamfered corners (also forms the short ends of the 12 edges).
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const c0 = [sx * h, sy * a, sz * a];
        const c1 = [sx * a, sy * h, sz * a];
        const c2 = [sx * a, sy * a, sz * h];
        addSegment(c0, c1);
        addSegment(c1, c2);
        addSegment(c2, c0);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function directionToSpherical(direction) {
  const unit = direction.clone().normalize();
  if (Math.hypot(unit.x, unit.z) < 1e-6) {
    return {
      phi: unit.y >= 0 ? POLE_EPSILON : Math.PI - POLE_EPSILON,
      theta: 0
    };
  }
  const spherical = new THREE.Spherical().setFromVector3(unit);
  return {
    phi: THREE.MathUtils.clamp(spherical.phi, POLE_EPSILON, Math.PI - POLE_EPSILON),
    theta: spherical.theta
  };
}

function shortestAngleDelta(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function prefersReducedMotion() {
  try {
    return !!globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  } catch {
    return false;
  }
}

export class ViewCube {
  constructor(editor, options = {}) {
    this.editor = editor;
    this.transitionDuration = options.transitionDuration ?? DEFAULT_TRANSITION_MS;
    this.createRenderer = options.createRenderer ?? null;
    this.disposed = false;

    this.container = null;
    this.canvas = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.resizeObserver = null;
    this.events = null;

    this.interactiveMeshes = [];
    this.faceEntries = [];
    this.edgeMeshes = [];
    this.cornerMeshes = [];
    this.hoveredMesh = null;

    this.raycaster = new THREE.Raycaster();
    this.pointerNdc = new THREE.Vector2();
    this.pointerState = null;
    this.transition = null;
    this._lastCameraQuat = new THREE.Quaternion(NaN, NaN, NaN, NaN);
    this._dirty = true;

    this.geometries = [];
    this.materials = [];
    this.textures = [];
    this.palette = { ...DEFAULT_PALETTE };

    this._controlsStartBound = () => {
      this.cancelTransition();
    };
    this._boundControls = null;
  }

  mount(parentElement) {
    if (!parentElement || this.container) return this;

    this.container = document.createElement('div');
    this.container.className = 'viewcube';
    this.container.setAttribute('role', 'region');
    this.container.setAttribute('aria-label', '3D ViewCube camera navigation');
    this.container.title = 'Click a face, edge, or corner to align view · Drag to orbit';
    parentElement.appendChild(this.container);

    this.palette = this._readThemePalette();
    this._setupScene();
    this._setupRenderer();
    this._bindEvents();
    this.resize();
    this.syncFromCamera();
    return this;
  }

  refreshPalette() {
    const next = this._readThemePalette();
    if (Object.keys(next).every(key => next[key] === this.palette[key])) return;
    this.palette = next;
    for (const texture of this.textures) texture.dispose();
    this.textures.length = 0;
    for (const mesh of this.interactiveMeshes) {
      const { viewType, name, baseMaterial, hoverMaterial } = mesh.userData;
      for (const [material, hover] of [[baseMaterial, false], [hoverMaterial, true]]) {
        const color = next[viewType + (hover ? 'Hover' : '')];
        if (viewType === 'face') {
          material.map = this._createFaceTexture(name, color, hover ? next.textHover : next.text,
            hover ? next.textHover : next.border);
          material.needsUpdate = true;
        }
        material.color.set(material.map ? 0xffffff : color);
      }
    }
    this.seamMaterial.color.set(next.outline);
    this.syncFromCamera(true);
  }

  _readThemePalette() {
    const palette = { ...DEFAULT_PALETTE };
    try {
      const style = globalThis.window?.getComputedStyle?.(this.container);
      if (!style?.getPropertyValue) return palette;
      const map = [
        ['face', '--viewcube-face'],
        ['faceHover', '--viewcube-face-hover'],
        ['edge', '--viewcube-edge'],
        ['edgeHover', '--viewcube-edge-hover'],
        ['corner', '--viewcube-corner'],
        ['cornerHover', '--viewcube-corner-hover'],
        ['border', '--viewcube-border'],
        ['text', '--viewcube-text'],
        ['textHover', '--viewcube-text-hover'],
        ['outline', '--viewcube-outline']
      ];
      for (const [key, prop] of map) {
        const value = style.getPropertyValue(prop)?.trim();
        if (value) palette[key] = value;
      }
    } catch {
      // Fallback to default navy palette in headless/test environments.
    }
    return palette;
  }

  _createFaceTexture(label, backgroundColor, textColor, borderColor) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    const canvas = document.createElement('canvas');
    const ctx = canvas?.getContext?.('2d');
    if (!ctx) return null;

    const size = 256;
    canvas.width = size;
    canvas.height = size;

    ctx.fillStyle = backgroundColor;
    ctx.fillRect(0, 0, size, size);

    // Subtle inset border framing the face label.
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, size - 20, size - 20);

    // High-contrast centered face label.
    ctx.fillStyle = textColor;
    ctx.font = '700 44px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, size / 2, size / 2 + 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    this.textures.push(texture);
    return texture;
  }

  _track(geometry, material) {
    if (geometry) this.geometries.push(geometry);
    if (material) this.materials.push(material);
  }

  _setupScene() {
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(CUBE_CAMERA_FOV, 1, 0.1, 30);
    this.camera.position.set(0, 0, CUBE_CAMERA_DISTANCE);

    // Balanced ambient + camera-relative directional light so all 6 faces stay crisp.
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.45));
    const keyLight = new THREE.DirectionalLight(0xffffff, 0.65);
    keyLight.position.set(1.8, 2.4, 3.2);
    this.camera.add(keyLight);
    this.scene.add(this.camera);

    const cubeGroup = new THREE.Group();
    this.cubeGroup = cubeGroup;
    this.scene.add(cubeGroup);

    const faceSize = FACE_HALF_SIZE * 2;
    const faceGeometry = new THREE.PlaneGeometry(faceSize, faceSize);
    this._track(faceGeometry, null);

    // 6 Labeled Faces
    for (const spec of FACE_SPECS) {
      const baseTexture = this._createFaceTexture(
        spec.name,
        this.palette.face,
        this.palette.text,
        this.palette.border
      );
      const hoverTexture = this._createFaceTexture(
        spec.name,
        this.palette.faceHover,
        this.palette.textHover,
        this.palette.textHover
      );

      const baseMaterial = new THREE.MeshLambertMaterial({
        color: baseTexture ? 0xffffff : new THREE.Color(this.palette.face),
        map: baseTexture
      });
      const hoverMaterial = new THREE.MeshLambertMaterial({
        color: hoverTexture ? 0xffffff : new THREE.Color(this.palette.faceHover),
        map: hoverTexture
      });
      this._track(null, baseMaterial);
      this._track(null, hoverMaterial);

      const mesh = new THREE.Mesh(faceGeometry, baseMaterial);
      mesh.position.set(
        spec.dir[0] * CUBE_HALF_SIZE,
        spec.dir[1] * CUBE_HALF_SIZE,
        spec.dir[2] * CUBE_HALF_SIZE
      );
      mesh.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);
      mesh.userData = {
        viewType: 'face',
        name: spec.name,
        direction: new THREE.Vector3(...spec.dir).normalize(),
        baseMaterial,
        hoverMaterial
      };
      cubeGroup.add(mesh);
      this.interactiveMeshes.push(mesh);
      this.faceEntries.push(mesh);
    }

    // 12 Chamfered Edges
    const edgeBaseMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(this.palette.edge)
    });
    const edgeHoverMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(this.palette.edgeHover)
    });
    this._track(null, edgeBaseMat);
    this._track(null, edgeHoverMat);

    for (const edge of buildEdgeGeometries(CUBE_HALF_SIZE, FACE_HALF_SIZE)) {
      this._track(edge.geometry, null);
      const mesh = new THREE.Mesh(edge.geometry, edgeBaseMat);
      mesh.userData = {
        viewType: 'edge',
        name: edge.name,
        direction: new THREE.Vector3(...edge.dir).normalize(),
        baseMaterial: edgeBaseMat,
        hoverMaterial: edgeHoverMat
      };
      cubeGroup.add(mesh);
      this.interactiveMeshes.push(mesh);
      this.edgeMeshes.push(mesh);
    }

    // 8 Chamfered Corners
    const cornerBaseMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(this.palette.corner)
    });
    const cornerHoverMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(this.palette.cornerHover)
    });
    this._track(null, cornerBaseMat);
    this._track(null, cornerHoverMat);

    for (const corner of buildCornerGeometries(CUBE_HALF_SIZE, FACE_HALF_SIZE)) {
      this._track(corner.geometry, null);
      const mesh = new THREE.Mesh(corner.geometry, cornerBaseMat);
      mesh.userData = {
        viewType: 'corner',
        name: corner.name,
        direction: new THREE.Vector3(...corner.dir).normalize(),
        baseMaterial: cornerBaseMat,
        hoverMaterial: cornerHoverMat
      };
      cubeGroup.add(mesh);
      this.interactiveMeshes.push(mesh);
      this.cornerMeshes.push(mesh);
    }

    // Crisp Seam Wireframe
    const seamGeometry = buildSeamOutlineGeometry(CUBE_HALF_SIZE, FACE_HALF_SIZE);
    const seamMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(this.palette.outline),
      transparent: true,
      opacity: 0.72
    });
    this.seamMaterial = seamMaterial;
    this._track(seamGeometry, seamMaterial);
    const seams = new THREE.LineSegments(seamGeometry, seamMaterial);
    seams.scale.setScalar(1.003);
    cubeGroup.add(seams);

    // Subtle XYZ orientation triad anchored near the back-bottom-left corner.
    this._addOrientationTriad(cubeGroup);
    cubeGroup.updateMatrixWorld(true);
  }

  _addOrientationTriad(parent) {
    const origin = new THREE.Vector3(-1.14, -1.14, -1.14);
    const length = 0.56;
    const axes = [
      [new THREE.Vector3(length, 0, 0), this.palette.axisX],
      [new THREE.Vector3(0, length, 0), this.palette.axisY],
      [new THREE.Vector3(0, 0, length), this.palette.axisZ]
    ];

    for (const [delta, color] of axes) {
      const end = origin.clone().add(delta);
      const geom = new THREE.BufferGeometry().setFromPoints([origin, end]);
      const mat = new THREE.LineBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity: 0.9
      });
      this._track(geom, mat);
      parent.add(new THREE.Line(geom, mat));
    }
  }

  _setupRenderer() {
    if (this.createRenderer) {
      this.renderer = this.createRenderer(this.container);
      this.canvas = this.renderer?.domElement ?? null;
      if (this.canvas && !this.container.contains?.(this.canvas)) {
        this.container.appendChild(this.canvas);
      }
      return;
    }

    try {
      this.renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'default'
      });
      this.renderer.setClearColor(0x000000, 0);
      this.canvas = this.renderer.domElement;
      this.canvas.className = 'viewcube-canvas';
      this.container.appendChild(this.canvas);
    } catch {
      // Headless / WebGL-unavailable environment: keep interactive logic functional.
      this.renderer = null;
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'viewcube-canvas';
      this.container.appendChild(this.canvas);
    }
  }

  _bindEvents() {
    this.events = new AbortController();
    const opts = { signal: this.events.signal };
    const target = this.container;

    const isolate = event => {
      event.stopPropagation?.();
    };

    target.addEventListener('pointerdown', this._onPointerDown, opts);
    target.addEventListener('pointermove', this._onPointerMove, opts);
    target.addEventListener('pointerup', this._onPointerUp, opts);
    target.addEventListener('pointercancel', this._onPointerCancel, opts);
    target.addEventListener('pointerleave', this._onPointerLeave, opts);
    target.addEventListener('click', isolate, opts);
    target.addEventListener('dblclick', isolate, opts);
    target.addEventListener('contextmenu', event => {
      event.preventDefault?.();
      event.stopPropagation?.();
    }, opts);
    target.addEventListener('wheel', event => {
      event.preventDefault?.();
      event.stopPropagation?.();
    }, { ...opts, passive: false });

    const controls = this.editor.viewport?.controls;
    if (controls?.addEventListener) {
      this._boundControls = controls;
      controls.addEventListener('start', this._controlsStartBound);
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
  }

  _isEditorBusy() {
    return !!(
      this.editor.viewport?.transformControls?.dragging ||
      this.editor.modifiers?.transaction
    );
  }

  _setHovered(mesh) {
    if (this.hoveredMesh === mesh) return;
    if (this.hoveredMesh) {
      this.hoveredMesh.material = this.hoveredMesh.userData.baseMaterial;
    }
    this.hoveredMesh = mesh;
    if (mesh) {
      mesh.material = mesh.userData.hoverMaterial;
    }
    this._updateCursor();
    this._dirty = true;
    this.render();
  }

  _updateCursor() {
    if (!this.container?.style) return;
    if (this.pointerState?.dragging) {
      this.container.style.cursor = 'grabbing';
    } else if (this.hoveredMesh) {
      this.container.style.cursor = 'pointer';
    } else {
      this.container.style.cursor = 'default';
    }
  }

  hitTest(clientX, clientY) {
    if (!this.container || !this.camera || !this.interactiveMeshes.length) return null;
    const rect = this.container.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;

    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.camera.updateMatrixWorld(true);
    this.cubeGroup.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const hits = this.raycaster.intersectObjects(this.interactiveMeshes, false);
    return hits.length > 0 ? hits[0].object : null;
  }

  _onPointerDown = event => {
    event.stopPropagation?.();
    if (event.button !== 0 || this.disposed) return;

    // Dismiss open toolbar dropdowns naturally without touching viewport selection.
    this.editor.ui?.closeMenus?.();

    if (this._isEditorBusy()) return;

    const hit = this.hitTest(event.clientX, event.clientY);
    if (!hit) return;

    event.preventDefault?.();
    this._setHovered(hit);
    this.cancelTransition();

    this.pointerState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      dragging: false,
      downMesh: hit
    };

    try {
      this.container.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not support capture.
    }
  };

  _onPointerMove = event => {
    event.stopPropagation?.();
    if (this.disposed) return;

    if (this.pointerState && event.pointerId === this.pointerState.pointerId) {
      const dx = event.clientX - this.pointerState.lastX;
      const dy = event.clientY - this.pointerState.lastY;
      const totalDist = Math.hypot(
        event.clientX - this.pointerState.startX,
        event.clientY - this.pointerState.startY
      );

      if (!this.pointerState.dragging && totalDist > DRAG_THRESHOLD_PX) {
        this.pointerState.dragging = true;
        this._setHovered(null);
        this._updateCursor();
      }

      if (this.pointerState.dragging) {
        event.preventDefault?.();
        this.orbitBy(dx, dy);
      }

      this.pointerState.lastX = event.clientX;
      this.pointerState.lastY = event.clientY;
      return;
    }

    if (this._isEditorBusy()) {
      this._setHovered(null);
      return;
    }

    const hit = this.hitTest(event.clientX, event.clientY);
    this._setHovered(hit);
  };

  _onPointerUp = event => {
    event.stopPropagation?.();
    if (!this.pointerState || event.pointerId !== this.pointerState.pointerId) return;

    const state = this.pointerState;
    this.pointerState = null;

    try {
      if (this.container.hasPointerCapture?.(event.pointerId)) {
        this.container.releasePointerCapture?.(event.pointerId);
      }
    } catch {
      // Ignore synthetic capture errors.
    }

    if (!state.dragging && !this._isEditorBusy()) {
      const releaseHit = this.hitTest(event.clientX, event.clientY) ?? state.downMesh;
      if (releaseHit?.userData?.direction) {
        this.alignToView(releaseHit.userData.direction, { animate: true });
      }
    }

    const afterHit = this.hitTest(event.clientX, event.clientY);
    this._setHovered(afterHit);
    this._updateCursor();
  };

  _onPointerCancel = event => {
    event.stopPropagation?.();
    if (!this.pointerState) return;
    const pointerId = this.pointerState.pointerId;
    this.pointerState = null;
    try {
      if (this.container.hasPointerCapture?.(pointerId)) {
        this.container.releasePointerCapture?.(pointerId);
      }
    } catch {
      // Ignore synthetic capture errors.
    }
    this._setHovered(null);
    this._updateCursor();
  };

  _onPointerLeave = () => {
    if (this.pointerState?.dragging) return;
    this._setHovered(null);
  };

  _applySphericalToMainCamera(target, distance, phi, theta) {
    const viewport = this.editor.viewport;
    const camera = viewport?.camera;
    const controls = viewport?.controls;
    if (!camera || !controls) return;

    const safePhi = THREE.MathUtils.clamp(phi, POLE_EPSILON, Math.PI - POLE_EPSILON);
    const offset = new THREE.Vector3().setFromSphericalCoords(distance, safePhi, theta);

    // Keep standard Y-up orbit axis so OrbitControls never snaps or flips after poles.
    camera.up.set(0, 1, 0);
    camera.position.copy(target).add(offset);
    camera.lookAt(target);
    camera.updateMatrixWorld(true);

    // Sync OrbitControls without carrying over residual damping momentum.
    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.target.copy(target);
    controls.update?.();
    controls.enableDamping = prevDamping;

    this.syncFromCamera();
  }

  orbitBy(deltaX, deltaY) {
    if (this.disposed || this._isEditorBusy()) return;
    const viewport = this.editor.viewport;
    const camera = viewport?.camera;
    const controls = viewport?.controls;
    if (!camera || !controls?.target) return;

    this.cancelTransition();

    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update?.();
    controls.enableDamping = prevDamping;

    const target = controls.target.clone();
    const offset = camera.position.clone().sub(target);
    const distance = Math.max(offset.length(), 0.005);
    const current = directionToSpherical(offset);

    const nextTheta = current.theta - deltaX * ORBIT_RADIANS_PER_PIXEL;
    const nextPhi = THREE.MathUtils.clamp(
      current.phi - deltaY * ORBIT_RADIANS_PER_PIXEL,
      POLE_EPSILON,
      Math.PI - POLE_EPSILON
    );

    this._applySphericalToMainCamera(target, distance, nextPhi, nextTheta);
  }

  alignToView(direction, { animate = true, now = performance.now() } = {}) {
    if (this.disposed || this._isEditorBusy()) return;
    const viewport = this.editor.viewport;
    const camera = viewport?.camera;
    const controls = viewport?.controls;
    if (!camera || !controls?.target) return;

    const prevDamping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update?.();
    controls.enableDamping = prevDamping;

    const target = controls.target.clone();
    const offset = camera.position.clone().sub(target);
    const distance = Math.max(offset.length(), 0.005);

    const start = directionToSpherical(offset);
    const end = directionToSpherical(direction);
    const duration = animate && !prefersReducedMotion() ? this.transitionDuration : 0;

    if (duration <= 0) {
      this.transition = null;
      this._applySphericalToMainCamera(target, distance, end.phi, end.theta);
      return;
    }

    this.transition = {
      startTime: now,
      duration,
      target,
      distance,
      startPhi: start.phi,
      startTheta: start.theta,
      endPhi: end.phi,
      deltaTheta: shortestAngleDelta(start.theta, end.theta)
    };
  }

  alignToNamedView(name, options = {}) {
    const key = String(name || '').toUpperCase();
    const mesh = this.interactiveMeshes.find(m => m.userData.name === key);
    if (!mesh) return false;
    this.alignToView(mesh.userData.direction, options);
    return true;
  }

  cancelTransition() {
    this.transition = null;
  }

  update(now = performance.now()) {
    if (this.disposed) return;

    if (this.transition) {
      if (this._isEditorBusy()) {
        this.cancelTransition();
      } else {
        const t = this.transition;
        const progress = t.duration > 0
          ? Math.min(1, Math.max(0, (now - t.startTime) / t.duration))
          : 1;
        const eased = 1 - Math.pow(1 - progress, 3);
        const phi = t.startPhi + (t.endPhi - t.startPhi) * eased;
        const theta = t.startTheta + t.deltaTheta * eased;

        if (progress >= 1) {
          this.transition = null;
        }
        this._applySphericalToMainCamera(t.target, t.distance, phi, theta);
        return;
      }
    }

    this.syncFromCamera();
  }

  syncFromCamera(force = false) {
    if (this.disposed || !this.camera) return;
    const mainCamera = this.editor.viewport?.camera;
    if (!mainCamera) return;

    mainCamera.updateMatrixWorld?.();
    if (!force && !this._dirty && this._lastCameraQuat.equals(mainCamera.quaternion)) {
      return;
    }

    this._lastCameraQuat.copy(mainCamera.quaternion);
    this._dirty = false;
    this.camera.position
      .set(0, 0, CUBE_CAMERA_DISTANCE)
      .applyQuaternion(mainCamera.quaternion);
    this.camera.quaternion.copy(mainCamera.quaternion);
    this.camera.updateMatrixWorld(true);
    this.render();
  }

  render() {
    if (this.disposed || !this.renderer || !this.scene || !this.camera) return;
    this._dirty = false;
    this.renderer.render(this.scene, this.camera);
  }

  resize() {
    if (this.disposed || !this.container || !this.camera) return;
    const width = Math.max(1, this.container.clientWidth || 112);
    const height = Math.max(1, this.container.clientHeight || 112);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    if (this.renderer) {
      const dpr = Math.min(globalThis.window?.devicePixelRatio || 1, 2);
      this.renderer.setPixelRatio?.(dpr);
      this.renderer.setSize?.(width, height, false);
    }
    this._dirty = true;
    this.render();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelTransition();
    this.pointerState = null;
    this.hoveredMesh = null;

    this.events?.abort();
    this.events = null;

    if (this._boundControls?.removeEventListener) {
      this._boundControls.removeEventListener('start', this._controlsStartBound);
    }
    this._boundControls = null;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    for (const texture of this.textures) texture.dispose?.();
    for (const material of this.materials) material.dispose?.();
    for (const geometry of this.geometries) geometry.dispose?.();
    this.textures.length = 0;
    this.materials.length = 0;
    this.geometries.length = 0;
    this.interactiveMeshes.length = 0;
    this.faceEntries.length = 0;
    this.edgeMeshes.length = 0;
    this.cornerMeshes.length = 0;

    this.scene?.clear();
    this.renderer?.dispose?.();
    this.renderer?.forceContextLoss?.();
    this.renderer = null;
    this.canvas = null;

    this.container?.remove?.();
    this.container = null;
  }
}
