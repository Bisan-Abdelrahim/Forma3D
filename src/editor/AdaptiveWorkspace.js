import { AxesHelper, Box3, GridHelper, MathUtils, Sphere, Vector3 } from 'three';

const GRID_DIVISIONS = 48;
const BOUNDS_INTERVAL_MS = 120;
const spacingFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

export function engineeringStep(value) {
  const power = 10 ** Math.floor(Math.log10(Math.max(0.001, value)));
  const ratio = value / power;
  return power * (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10);
}

export function viewHeightAt(camera, depth) {
  if (camera.isOrthographicCamera) return (camera.top - camera.bottom) / camera.zoom;
  return 2 * depth * Math.tan(MathUtils.degToRad(camera.getEffectiveFOV() / 2));
}

// Only use editable meshes' own geometry. Edit markers and other helpers
// can be children of a CADSolid without contributing to engineering bounds.
export function editableBounds(objects, selection = objects, target = new Box3()) {
  target.makeEmpty();
  const selected = new Set(selection);
  const world = new Box3();
  for (const object of objects) {
    if (!object.isMesh || !object.geometry?.getAttribute('position')?.count) continue;
    let included = false;
    let visible = true;
    for (let node = object; node; node = node.parent) {
      included ||= selected.has(node);
      if (!node.visible) {
        visible = false;
        break;
      }
    }
    if (!included || !visible) continue;
    object.updateWorldMatrix(true, false);
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    world.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld);
    if (world.min.toArray().every(Number.isFinite) && world.max.toArray().every(Number.isFinite)) {
      target.union(world);
    }
  }
  return target;
}

function updateClipping(camera, distance, sphere, gridExtent, direction, offset) {
  camera.getWorldDirection(direction);
  const depth = offset.copy(sphere.center).sub(camera.position).dot(direction);
  const front = depth - sphere.radius;
  const near = Math.max(0.001, Math.min(distance * 0.02, front > 0 ? front * 0.5 : 0.01));
  const far = Math.max(100, distance * 6, depth + sphere.radius * 1.25, distance + gridExtent * 2);
  if (Math.abs(camera.near - near) < near * 0.05 && Math.abs(camera.far - far) < far * 0.05) return;
  camera.near = near;
  camera.far = far;
  camera.updateProjectionMatrix();
}

export function frameWorkspaceObjects(editor, objects) {
  const box = editableBounds(editor.state.objects, objects);
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new Sphere());
  const viewport = editor.viewport;
  const { camera, controls } = viewport;
  const { clientWidth, clientHeight } = editor.ui.viewport;
  const aspect = Math.max(0.01, clientWidth / Math.max(1, clientHeight));
  const radius = Math.max(sphere.radius, 0.01);
  const damping = controls.enableDamping;
  controls.enableDamping = false;
  controls.update();
  const direction = camera.position.clone().sub(controls.target).normalize();
  if (!direction.lengthSq()) direction.set(1, 0.8, 1).normalize();

  let distance = radius * 3;
  if (camera.isOrthographicCamera) {
    viewport.orthoHeight = radius * 2.4 / Math.min(1, aspect);
    camera.zoom = 1;
  } else {
    const vertical = MathUtils.degToRad(camera.getEffectiveFOV() / 2);
    const horizontal = Math.atan(Math.tan(vertical) * aspect);
    distance = radius * 1.2 / Math.sin(Math.min(vertical, horizontal));
  }
  controls.target.copy(sphere.center);
  camera.position.copy(sphere.center).addScaledVector(direction, distance);
  camera.lookAt(sphere.center);
  updateClipping(camera, distance, sphere, radius, new Vector3(), new Vector3());
  viewport.resizeRenderer();
  viewport.workspace?.update(performance.now(), true);
  controls.update();
  controls.enableDamping = damping;
}

export class AdaptiveWorkspace {
  constructor(viewport) {
    this.viewport = viewport;
    this.bounds = new Box3();
    this.sphere = new Sphere(new Vector3(), 2);
    this.size = new Vector3();
    this.direction = new Vector3();
    this.offset = new Vector3();
    this.lastBoundsTime = -Infinity;
  }

  setup() {
    const { scene, editor } = this.viewport;
    this.grid = new GridHelper(GRID_DIVISIONS, GRID_DIVISIONS, 0x53677a, 0x46596a);
    this.overviewGrid = new GridHelper(GRID_DIVISIONS, GRID_DIVISIONS, 0x53677a, 0x53677a);
    this.axes = new AxesHelper(1);
    this.grid.material.depthWrite = this.overviewGrid.material.depthWrite = false;
    this.overviewGrid.material.transparent = true;
    this.overviewGrid.material.opacity = 0.35;
    this.grid.renderOrder = 1;
    scene.add(this.overviewGrid, this.grid, this.axes);
    this.label = editor.ui.viewport.ownerDocument?.getElementById('workspace-grid');
  }

  update(now, forceBounds = false) {
    const { camera, controls, editor, orthoHeight } = this.viewport;
    const target = controls.target;
    const distance = Math.max(0.001, camera.position.distanceTo(target));
    if (forceBounds || now - this.lastBoundsTime >= BOUNDS_INTERVAL_MS) {
      editableBounds(editor.state.objects, undefined, this.bounds);
      if (this.bounds.isEmpty()) {
        this.sphere.center.copy(target);
        this.sphere.radius = 2;
        this.size.setScalar(0);
      } else {
        this.bounds.getBoundingSphere(this.sphere);
        this.bounds.getSize(this.size);
      }
      this.lastBoundsTime = now;
    }
    const height = viewHeightAt(camera, distance);
    const pixels = Math.max(1, editor.ui.viewport.clientHeight);
    const aspect = editor.ui.viewport.clientWidth / pixels;
    const wideView = height * Math.max(1, aspect);
    // Limit line count even on wide displays. At typical panel sizes there
    // is roughly one engineering interval per 32–80 vertical pixels.
    const idealSpacing = Math.max(height / pixels * 32, wideView / 36);
    if (!this.spacing || idealSpacing > this.spacing || idealSpacing < this.spacing * 0.35) {
      this.spacing = engineeringStep(idealSpacing);
    }
    const spacing = this.spacing;
    const placeGrid = (grid, step, center) => {
      grid.scale.setScalar(step);
      grid.position.set(Math.round(center.x / step) * step, 0, Math.round(center.z / step) * step);
    };
    placeGrid(this.grid, spacing, target);
    const sceneWidth = Math.max(this.size.x, this.size.z);
    const overviewStep = engineeringStep(sceneWidth * 1.3 / GRID_DIVISIONS);
    this.overviewGrid.visible = overviewStep > spacing;
    if (this.overviewGrid.visible) placeGrid(this.overviewGrid, overviewStep, this.sphere.center);
    this.axes.scale.setScalar(Math.max(spacing * 2, Math.min(this.sphere.radius, wideView) * 0.4));

    const shownOverview = this.overviewGrid.visible ? overviewStep : null;
    if (this.label && (this.displayedSpacing !== spacing || this.displayedOverview !== shownOverview)) {
      this.label.textContent = `Grid: ${spacingFormat.format(spacing)} mm` + (shownOverview
        ? ` · overview ${spacingFormat.format(shownOverview)} mm` : '');
      this.displayedSpacing = spacing;
      this.displayedOverview = shownOverview;
    }

    const extent = Math.max(2, this.sphere.radius * 2);
    const navigationMax = Math.max(100, extent * 32, target.distanceTo(this.sphere.center) * 4);
    const navigationMin = Math.max(0.005, Math.min(1, extent / 2000));
    // Newly computed limits must not snap an existing view after a model
    // shrinks or after the user pans away from it.
    controls.minDistance = Math.min(navigationMin, distance);
    controls.maxDistance = Math.max(navigationMax, distance);
    const zoom = this.viewport.orthographicCamera?.zoom ?? 1;
    controls.minZoom = Math.min(zoom, orthoHeight / navigationMax);
    controls.maxZoom = Math.max(zoom, orthoHeight / (navigationMin * 2));
    const gridExtent = GRID_DIVISIONS * (this.overviewGrid.visible ? overviewStep : spacing);
    updateClipping(camera, distance, this.sphere, gridExtent, this.direction, this.offset);
    editor.mesh?.updateWorkspaceMarkers?.(camera, pixels);
  }
}
