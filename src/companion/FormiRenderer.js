import registry from './animations.json';

const assets = `${import.meta.env.BASE_URL}formi/`;
const states = new Map(registry.states.map(state => [state.id, state]));
const privacy = new Set(['coverEyes', 'lookAway']);

function mountVisual(container, visual) {
  visual.setAttribute('aria-hidden', 'true');
  visual.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain;pointer-events:none';
  container.replaceChildren(visual);
}

function disposeRig(rig) {
  const materials = new Set();
  rig?.traverse(node => {
    if (!node.isMesh) return;
    node.geometry.dispose();
    materials.add(node.material);
  });
  for (const material of materials) material.dispose();
}

function lightScene(three, scene) {
  scene.add(new three.HemisphereLight(0xfff9f5, 0xe3e2e9, 1.57));
  const light = (color, intensity, x, y, z) => {
    const beam = new three.DirectionalLight(color, intensity);
    beam.position.set(x, y, z);
    scene.add(beam);
  };
  light(0xfff6e9, 2.11, -3.2, 5.6, 4.25);
  light(0xd8efff, 0.64, 3, 1, 3);
  light(0xd0ebff, 2.58, 1.4, 2, -3.6);
}

export class FormiRenderer {
  constructor(container) {
    this.container = container;
    this.id = registry.defaultState;
    this.visible = false;
    this.reduced = false;
    this.events = new AbortController();
    document.addEventListener('visibilitychange', this.refresh, {signal: this.events.signal});
  }

  play(id) {
    const next = states.has(id) ? id : registry.defaultState;
    if (next === this.id) return;
    this.id = next;
    this.refresh();
  }

  setVisible(visible) {
    if (this.visible === visible) return;
    this.visible = visible;
    this.refresh();
  }

  setReduced(reduced) {
    if (this.reduced === reduced) return;
    this.reduced = reduced;
    this.refresh();
  }

  showStill() {
    if (this.stillId === this.id) return;
    // A new image removes the old eyes immediately, even on a slow connection.
    const image = new Image();
    image.alt = '';
    image.draggable = false;
    image.src = assets + states.get(this.id).still;
    mountVisual(this.container, image);
    this.stillId = this.id;
  }

  refresh = () => {
    this.pause();
    if (this.events.signal.aborted) return;
    if (!this.visible || document.hidden) {
      this.container.replaceChildren();
      this.stillId = null;
      return;
    }
    if (this.reduced || this.failed || !this.renderer) {
      this.showStill();
      if (!this.reduced && !this.failed && !this.loading) this.load();
      return;
    }

    const clip = this.clips.get(this.id);
    if (!clip) {
      this.showStill();
      return;
    }
    if (this.action?.getClip() !== clip) this.transition(clip);
    this.stillId = null;
    if (this.container.firstChild !== this.renderer.domElement) {
      mountVisual(this.container, this.renderer.domElement);
    }
    this.resize();
    if (!this.action.paused) this.frame = requestAnimationFrame(this.tick);
  };

  async load() {
    this.loading = true;
    const {signal} = this.events;
    try {
      const [three, {GLTFLoader}] = await Promise.all([
        import('three'), import('three/addons/loaders/GLTFLoader.js')
      ]);
      if (signal.aborted || !this.visible || this.reduced) return;
      const response = await fetch(assets + registry.model, {signal});
      if (!response.ok) throw new Error('Formi model unavailable');
      const model = await new GLTFLoader().parseAsync(await response.arrayBuffer(), '');
      if (signal.aborted || !this.visible || this.reduced) {
        disposeRig(model.scene);
        return;
      }
      this.rig = model.scene;
      this.three = three;
      this.clips = new Map(model.animations.map(clip => [clip.name, clip]));
      this.scene = new three.Scene();
      this.scene.add(this.rig);
      lightScene(three, this.scene);
      this.camera = new three.OrthographicCamera(-2.31, 2.31, 2.31, -2.31, 0.01, 50);
      this.camera.position.set(0, 2.61, 10);
      this.camera.lookAt(0, 1.947, 0);
      this.mixer = new three.AnimationMixer(this.rig);
      this.renderer = new three.WebGLRenderer({alpha: true, antialias: true, powerPreference: 'low-power'});
      this.renderer.domElement.addEventListener('webglcontextlost', this.fallback, {signal});
      this.observer = new ResizeObserver(this.resize);
      this.observer.observe(this.container);
      this.refresh();
    } catch {
      if (!signal.aborted) this.fallback();
    } finally {
      this.loading = false;
    }
  }

  transition(clip) {
    const previous = this.action;
    const previousTime = previous?.time;
    const blend = previous && !previous.paused && !privacy.has(previous.getClip().name)
      && !privacy.has(this.id) && !this.stillId;
    // Clear interrupted fades before mixing the two current actions.
    this.mixer.stopAllAction();
    const {loop} = states.get(this.id);
    this.action = this.mixer.clipAction(clip).reset();
    this.action.setLoop(loop ? this.three.LoopRepeat : this.three.LoopOnce, loop ? Infinity : 1);
    this.action.clampWhenFinished = true;
    this.action.play();
    if (blend) {
      previous.reset().play();
      previous.time = previousTime;
      this.action.crossFadeFrom(previous, 0.16, false);
    }
    this.mixer.update(0);
  }

  resize = () => {
    if (!this.renderer || this.container.firstChild !== this.renderer.domElement) return;
    const pixels = Math.min(384, Math.max(1, Math.ceil(this.container.clientWidth * Math.min(devicePixelRatio, 2))));
    if (this.renderer.domElement.width !== pixels) this.renderer.setSize(pixels, pixels, false);
    this.renderer.render(this.scene, this.camera);
  };

  tick = time => {
    const elapsed = this.lastTime == null ? 0 : time - this.lastTime;
    if (this.lastTime == null) this.lastTime = time;
    if (elapsed >= 31) {
      this.lastTime = time;
      this.mixer.update(Math.min(elapsed / 1000, 0.10));
      this.renderer.render(this.scene, this.camera);
    }
    if (!this.action.paused) this.frame = requestAnimationFrame(this.tick);
  };

  pause() {
    cancelAnimationFrame(this.frame);
    this.lastTime = null;
  }

  fallback = () => {
    this.failed = true;
    this.release();
    this.refresh();
  };

  release() {
    this.pause();
    this.observer?.disconnect();
    this.mixer?.stopAllAction();
    if (this.rig) this.mixer?.uncacheRoot(this.rig);
    disposeRig(this.rig);
    this.renderer?.dispose();
    this.renderer = this.rig = this.scene = this.mixer = this.action = this.clips = null;
  }

  dispose() {
    this.events.abort();
    this.release();
    this.container.replaceChildren();
  }
}
