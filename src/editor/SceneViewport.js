import {reduced,studio} from '../components/Studio.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { AdaptiveWorkspace } from './AdaptiveWorkspace.js';
import { ViewCube } from './ViewCube.js';

export class SceneViewport {
  constructor(editor) { this.editor = editor; }

  start() {
    this.editor.listen(window,
      'resize',
      this.resizeRenderer
    );
    this.resizeObserver = new ResizeObserver(this.resizeRenderer);
    this.resizeObserver.observe(this.editor.ui.viewport);
    this.resizeRenderer();
    this.animate();
  }

  setup() {
    this.scene = new THREE.Scene();
    // Render the backdrop in WebGL so saved thumbnails keep the editor lighting.
    const sky = document.createElement('canvas');
    sky.width = sky.height = 512;
    const context = sky.getContext('2d');
    this.backdrop = new THREE.CanvasTexture(sky);
    this.backdrop.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = this.backdrop;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x667788, 2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
    keyLight.position.set(4, 7, 5);
    this.scene.add(keyLight);
    this.camera = new THREE.PerspectiveCamera(
      75, 1, 0.1, 1000
    );
    this.camera.position.set(5, 4, 5);
    this.perspectiveCamera = this.camera;
    this.orthographicCamera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 1000);
    this.orthoHeight = 10;
    this.renderer = new THREE.WebGLRenderer({
      antialias: true
    });
    this.renderer.domElement.tabIndex = 0;
    this.editor.ui.viewport.appendChild(this.renderer.domElement);
    this.transformControls = new TransformControls(
      this.camera,
      this.renderer.domElement
    );
    this.transformControls.setMode('translate');
    this.scene.add(this.transformControls.getHelper());
    this.controls = new OrbitControls(
      this.camera,
      this.renderer.domElement
    );
    this.controls.enableDamping = true;
    this.controls.enableZoom = true;
    this.controls.enablePan = true;
    this.workspace = new AdaptiveWorkspace(this);
    this.workspace.setup();
    this.viewCube = new ViewCube(this.editor).mount(this.editor.ui.viewport);
    const base = new THREE.Color(0x46596a);
    const gridColor = new THREE.Color();
    let currentTheme;
    const applyTheme = () => {
      const style = getComputedStyle(this.editor.ui.viewport);
      const wash = context.createRadialGradient(230, 156, 0, 230, 156, 435);
      wash.addColorStop(0, style.getPropertyValue('--canvas-light').trim() || '#f3f7fb');
      wash.addColorStop(0.65, style.getPropertyValue('--drawing').trim() || '#202b38');
      wash.addColorStop(1, style.getPropertyValue('--canvas-edge').trim() || '#c9dbe7');
      context.fillStyle = wash;
      context.fillRect(0, 0, sky.width, sky.height);
      this.backdrop.needsUpdate = true;
      // Tint only the two helper grids. Leave model materials and axis colors intact.
      gridColor.set(style.getPropertyValue('--grid').trim() || '#46596a');
      for (const grid of [this.workspace.grid, this.workspace.overviewGrid]) {
        grid.material.transparent = true;
        grid.material.opacity = grid === this.workspace.grid ? 0.52 : 0.23;
        grid.material.color.setRGB(gridColor.r/base.r, gridColor.g/base.g, gridColor.b/base.b);
      }
      if (currentTheme !== document.documentElement.dataset.theme) {
        currentTheme = document.documentElement.dataset.theme;
        this.viewCube.refreshPalette();
      }
      this.editor.selection?.syncHighlightColors?.();
      this.editor.alignmentOverlay?.refreshTheme?.();
    };
    this.editor.listen(window, 'forma-theme', applyTheme);
    applyTheme();
  }

  resizeRenderer = () => {
    const width = Math.max(1, this.editor.ui.viewport.clientWidth);
    const height = Math.max(1, this.editor.ui.viewport.clientHeight);

    if (this.camera.isOrthographicCamera) {
      const half = this.orthoHeight / 2;
      this.camera.left = -half * width / height;
      this.camera.right = half * width / height;
      this.camera.top = half;
      this.camera.bottom = -half;
    } else this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setSize(width, height);
    this.viewCube?.resize?.();
  };

  dispose() {
    this.clearReveal();
    if (this.animationFrame !== undefined) cancelAnimationFrame(this.animationFrame);
    this.resizeObserver?.disconnect();
    this.viewCube?.dispose?.();
    this.viewCube = null;
    this.transformControls?.detach();
    this.transformControls?.dispose();
    this.controls?.dispose();
    this.backdrop?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer?.domElement.remove();
    this.scene?.clear();
  }

  // Transient helpers share the verified geometry, never the history or object tree.
  reveal(object) {
    if (!object.isMesh || reduced() || studio.performance) return;
    this.clearReveal();
    const points = new THREE.Points(object.geometry, new THREE.PointsMaterial({
      color: 0xe1a16f, size: 2, sizeAttenuation: false, transparent: true, depthWrite: false
    }));
    const lines = new THREE.Mesh(object.geometry, new THREE.MeshBasicMaterial({
      color: 0xaccbe2, wireframe: true, transparent: true, opacity: 0, depthWrite: false
    }));
    this.scene.add(points, lines);
    this.revealState = {object,points,lines,start:performance.now()};
  }

  clearReveal() {
    if (!this.revealState) return;
    const {points,lines} = this.revealState;
    this.scene.remove(points,lines);
    points.material.dispose();
    lines.material.dispose();
    this.revealState = null;
  }

  animate = () => {
    if (this.editor.disposed) return;
    this.animationFrame = requestAnimationFrame(this.animate);

    if (this.controls.enabled) {
      this.controls.update();
    }
    this.workspace.update(performance.now());

    this.viewCube?.update();
    this.editor.skewTool?.update();
    this.editor.taperTool?.update();
    this.editor.extrudeTool?.update();
    this.editor.insetTool?.update();
    this.editor.bevelTool?.update();
    this.editor.bendTool?.update();
    this.editor.twistTool?.update();
    this.editor.alignmentTool?.update();
    if (this.revealState) {
      const {object,points,lines,start} = this.revealState;
      const t = (performance.now()-start)/1050;
      if (t>=1 || object.parent!==this.scene || !object.visible || reduced()) this.clearReveal();
      else {
        object.updateMatrixWorld();
        for (const helper of [points,lines]) {
          helper.matrixAutoUpdate=false;
          helper.matrix.copy(object.matrixWorld);
          helper.matrixWorldNeedsUpdate=true;
        }
        points.material.opacity=Math.max(0,1-t*2);
        lines.material.opacity=.6*Math.sin(Math.PI*t);
      }
    }
    this.editor.sketch?.update();
    this.editor.selection?.updateHighlightTransforms?.();
    this.renderer.render(this.scene, this.camera);
  };
}
