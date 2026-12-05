import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

const maxStlBytes = 16 * 1024 * 1024;
const dimensionFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 5 });

async function requestPreview(url, instruction, signal) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'model/stl, application/json' },
    credentials: 'omit',
    body: JSON.stringify({ instruction }),
    signal
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.error === 'string' ? body.error : `CAD service returned HTTP ${response.status}.`);
  }
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'model/stl') {
    throw new Error('CAD service returned an unexpected file type.');
  }
  if (Number(response.headers.get('content-length')) > maxStlBytes) throw new Error('STL exceeds 16 MiB.');
  return response.arrayBuffer();
}

function readGeometry(bytes) {
  if (bytes.byteLength > maxStlBytes) throw new Error('STL exceeds 16 MiB.');
  // Validate the binary triangle count before STLLoader allocates vertex arrays.
  if (bytes.byteLength <= 84 || 84 + new DataView(bytes).getUint32(80, true) * 50 !== bytes.byteLength) {
    throw new Error('CAD service returned an invalid binary STL.');
  }
  const geometry = new STLLoader().parse(bytes);
  if (!geometry.attributes.position.array.every(Number.isFinite) || !geometry.attributes.normal.array.every(Number.isFinite)) {
    geometry.dispose();
    throw new Error('STL contains invalid coordinates.');
  }
  geometry.computeBoundingBox();
  return geometry;
}

function drawPreview(host, geometry) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const material = new THREE.MeshStandardMaterial({ color: 0xa7d5d6, roughness: 0.65 });
  let controls, observer;
  const dispose = () => {
    observer?.disconnect();
    controls?.dispose();
    material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };
  try {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x20303e);
    scene.add(new THREE.Mesh(geometry, material), new THREE.HemisphereLight(0xffffff, 0x778899, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2.5);
    light.position.set(3, -4, 6);
    scene.add(light);

    geometry.computeBoundingSphere();
    const { radius, center } = geometry.boundingSphere;
    const camera = new THREE.PerspectiveCamera(40, 1, radius / 100, radius * 100);
    camera.up.set(0, 0, 1); // Preserve the CAD coordinate system, where Z is vertical.
    camera.position.set(1, -1, 0.8).normalize().multiplyScalar(radius * 3.4).add(center);
    host.appendChild(renderer.domElement);
    renderer.domElement.setAttribute('aria-label', 'CAD preview. Drag to orbit and scroll to zoom.');
    controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(center);
    controls.minDistance = radius * 0.1;
    controls.maxDistance = radius * 30;
    controls.update();
    const render = () => renderer.render(scene, camera);
    controls.addEventListener('change', render);
    const resize = () => {
      const size = Math.max(1, host.clientWidth);
      renderer.setSize(size, size, false);
      render();
    };
    resize();
    observer = new ResizeObserver(resize);
    observer.observe(host);
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}

export class CadPreview {
  constructor(editor, url, draw = drawPreview) {
    this.editor = editor;
    this.url = url;
    this.draw = draw;
  }

  bind() {
    this.send = document.querySelector('#cad-send');
    this.input = document.querySelector('#ai-instruction');
    this.status = document.querySelector('#cad-status');
    this.result = document.querySelector('#cad-result');
    this.host = document.querySelector('#cad-viewport');
    this.dimensions = document.querySelector('#cad-dimensions');
    this.download = document.querySelector('#cad-download');
    this.updateButton();
    this.editor.listen(this.send, 'click', this.generate);
  }

  updateButton() {
    if (this.send) this.send.disabled = Boolean(this.busy || this.editor.readOnly);
  }

  generate = async () => {
    if (this.disposed || this.editor.disposed || this.send.disabled) return;
    if (this.editor.readOnly) {
      this.status.textContent = 'This project is read-only.';
      return;
    }
    const instruction = this.input.value.trim();
    if (!instruction || Array.from(instruction).length > 2000) {
      this.status.textContent = 'Enter an instruction of 1–2000 characters.';
      return;
    }
    this.busy = true;
    this.updateButton();
    this.clearResult();
    this.status.textContent = 'Generating and verifying the CAD preview…';
    try {
      const signal = AbortSignal.any([this.editor.events.signal, AbortSignal.timeout(10 * 60 * 1000)]);
      const bytes = await requestPreview(this.url, instruction, signal);
      if (this.disposed || this.editor.disposed) return;
      if (this.editor.readOnly) throw new Error('This project is read-only.');

      const geometry = readGeometry(bytes);
      const size = geometry.boundingBox.getSize(new THREE.Vector3());
      this.geometry = geometry;
      this.objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'model/stl' }));
      this.download.href = this.objectUrl;
      this.dimensions.textContent = ['x', 'y', 'z'].map(axis => `${axis.toUpperCase()} ${dimensionFormat.format(size[axis])} mm`).join(' · ');
      this.result.hidden = false;
      try {
        this.disposeView = this.draw(this.host, geometry);
        this.status.textContent = 'Verified STL ready. Drag to orbit and scroll to zoom.';
      } catch {
        this.status.textContent = 'Verified STL ready to download. The 3D view is unavailable.';
      }
    } catch (error) {
      if (!this.disposed && !this.editor.disposed) {
        this.status.textContent = `CAD preview failed. ${error.message}`;
      }
    } finally {
      this.busy = false;
      if (!this.disposed && !this.editor.disposed) this.updateButton();
    }
  };

  clearResult() {
    this.disposeView?.();
    this.geometry?.dispose();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.disposeView = this.geometry = this.objectUrl = null;
    if (this.result) this.result.hidden = true;
    this.download?.removeAttribute('href');
  }

  dispose() {
    this.disposed = true;
    this.clearResult();
  }
}
