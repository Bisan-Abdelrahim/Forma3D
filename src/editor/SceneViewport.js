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
    this.scene.background = new THREE.Color(0x202b38);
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
      this.scene.background.set(style.getPropertyValue('--drawing').trim() || '#202b38');
      // Tint only the two helper grids. Leave model materials and axis colors intact.
      gridColor.set(style.getPropertyValue('--grid').trim() || '#46596a');
      for (const grid of [this.workspace.grid, this.workspace.overviewGrid]) {
        grid.material.color.setRGB(gridColor.r/base.r, gridColor.g/base.g, gridColor.b/base.b);
      }
      if (currentTheme !== document.documentElement.dataset.theme) {
        currentTheme = document.documentElement.dataset.theme;
        this.viewCube.refreshPalette();
      }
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
    if (this.animationFrame !== undefined) cancelAnimationFrame(this.animationFrame);
    this.resizeObserver?.disconnect();
    this.viewCube?.dispose?.();
    this.viewCube = null;
    this.transformControls?.detach();
    this.transformControls?.dispose();
    this.controls?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer?.domElement.remove();
    this.scene?.clear();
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
    this.editor.sketch?.update();
    this.renderer.render(this.scene, this.camera);
  };
}
