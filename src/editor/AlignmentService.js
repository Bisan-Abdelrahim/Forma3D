import * as THREE from 'three';

export const ALIGN_AXES = Object.freeze(['x', 'y', 'z']);
export const ALIGN_MODES = Object.freeze(['min', 'center', 'max']);
export const ALIGN_REFERENCES = Object.freeze(['selection', 'active']);

const POSITION_EPSILON = 1e-6;
const ORDER_EPSILON = 1e-7;
const SINGULAR_MATRIX_EPSILON = 1e-12;

function isHelperObject(object) {
  if (!object) return true;
  const data = object.userData;
  if (!data) return false;
  return !!(
    data.isSelectionHighlight ||
    data.isAlignmentHelper ||
    data.isGhostPreview ||
    data.isSketchHelper ||
    data.isHelper
  );
}

function hasSelectedAncestor(object, selectedSet) {
  for (let parent = object?.parent; parent; parent = parent.parent) {
    if (selectedSet.has(parent)) return true;
  }
  return false;
}

/**
 * Compute precise world-space axis-aligned bounding box for a model mesh or group.
 * Iterates transformed mesh vertices directly (equivalent to THREE.Box3.setFromObject(obj, true))
 * while strictly excluding editor helpers, selection highlights, handles, ghosts, and hidden nodes.
 */
export function computePreciseWorldBounds(
  object,
  { workflow = null, modelObjects = null, target = new THREE.Box3() } = {}
) {
  target.makeEmpty();
  if (!object || isHelperObject(object)) return target;

  const modelSet = Array.isArray(modelObjects) ? new Set(modelObjects) : null;
  object.updateWorldMatrix(true, true);

  const vertex = new THREE.Vector3();

  const visit = node => {
    if (!node || isHelperObject(node)) return;
    if (!node.visible) return;
    if (workflow && !workflow.visible(node)) return;

    if (node.isMesh) {
      if (modelSet && !modelSet.has(node)) return;
      const geometry = node.geometry;
      const positions = geometry?.getAttribute?.('position');
      if (positions && positions.count > 0) {
        node.updateWorldMatrix(true, false);
        const matrixWorld = node.matrixWorld;
        const index = geometry.getIndex?.();
        const drawRange = geometry.drawRange;
        const hasBoundedRange =
          drawRange &&
          Number.isFinite(drawRange.count) &&
          drawRange.count >= 0;

        if (index) {
          const start = Math.max(0, drawRange?.start ?? 0);
          const end = hasBoundedRange
            ? Math.min(index.count, start + drawRange.count)
            : index.count;
          for (let i = start; i < end; i++) {
            const vi = index.getX(i);
            if (vi < 0 || vi >= positions.count) continue;
            vertex.fromBufferAttribute(positions, vi).applyMatrix4(matrixWorld);
            if (Number.isFinite(vertex.x) && Number.isFinite(vertex.y) && Number.isFinite(vertex.z)) {
              target.expandByPoint(vertex);
            }
          }
        } else {
          const start = Math.max(0, drawRange?.start ?? 0);
          const end = hasBoundedRange
            ? Math.min(positions.count, start + drawRange.count)
            : positions.count;
          for (let i = start; i < end; i++) {
            vertex.fromBufferAttribute(positions, i).applyMatrix4(matrixWorld);
            if (Number.isFinite(vertex.x) && Number.isFinite(vertex.y) && Number.isFinite(vertex.z)) {
              target.expandByPoint(vertex);
            }
          }
        }
      }
      return;
    }

    if (node.children?.length) {
      for (const child of node.children) visit(child);
    }
  };

  visit(object);
  return target;
}

/**
 * Collect all visible model meshes belonging to an object or group (excluding helpers).
 */
export function collectModelMeshes(object, { workflow = null, modelObjects = null } = {}) {
  const meshes = [];
  if (!object || isHelperObject(object)) return meshes;
  const modelSet = Array.isArray(modelObjects) ? new Set(modelObjects) : null;

  const visit = node => {
    if (!node || isHelperObject(node)) return;
    if (!node.visible) return;
    if (workflow && !workflow.visible(node)) return;
    if (node.isMesh) {
      if (!modelSet || modelSet.has(node)) meshes.push(node);
      return;
    }
    if (node.children?.length) {
      for (const child of node.children) visit(child);
    }
  };

  visit(object);
  return meshes;
}

/**
 * Convert a world-space translation delta for `object` into its resulting parent-local position.
 * Never alters rotation, scale, geometry, or hierarchy.
 */
export function computeLocalPositionForWorldDelta(object, deltaWorld) {
  object.updateWorldMatrix(true, false);
  const currentWorld = new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
  const targetWorld = currentWorld.add(deltaWorld);

  const parent = object.parent;
  if (!parent) return targetWorld;

  parent.updateWorldMatrix(true, false);
  if (Math.abs(parent.matrixWorld.determinant()) < SINGULAR_MATRIX_EPSILON) {
    return null;
  }

  return parent.worldToLocal(targetWorld.clone());
}

/**
 * Deterministic ordering along a world axis.
 * Primary: bounding-box center ascending.
 * Tie-breakers: bounding-box min ascending, editorId ascending, original selection order.
 */
export function sortSnapshotItemsAlongAxis(items, axis) {
  return [...items].sort((a, b) => {
    const centerDiff = a.center[axis] - b.center[axis];
    if (Math.abs(centerDiff) > ORDER_EPSILON) return centerDiff;

    const minDiff = a.min[axis] - b.min[axis];
    if (Math.abs(minDiff) > ORDER_EPSILON) return minDiff;

    const idA = a.object.userData?.editorId;
    const idB = b.object.userData?.editorId;
    if (Number.isFinite(idA) && Number.isFinite(idB) && idA !== idB) {
      return idA - idB;
    }

    return a.index - b.index;
  });
}

/**
 * Pure mathematical planners operating on a captured selection snapshot.
 */
export function planAlignment(snapshot, { axis, mode, reference = 'selection' }) {
  if (!ALIGN_AXES.includes(axis)) {
    return { ok: false, code: 'invalid-axis', message: 'Choose a valid axis (X, Y, or Z).' };
  }
  if (!ALIGN_MODES.includes(mode)) {
    return { ok: false, code: 'invalid-mode', message: 'Choose a valid alignment mode (min, center, or max).' };
  }
  if (!ALIGN_REFERENCES.includes(reference)) {
    return { ok: false, code: 'invalid-reference', message: 'Choose a valid alignment reference.' };
  }
  if (!snapshot || snapshot.items.length < 2) {
    return { ok: false, code: 'insufficient-selection', message: 'Select at least 2 objects to align.' };
  }

  const refBox = reference === 'active'
    ? snapshot.activeItem.bounds
    : snapshot.combinedBounds;

  const refCoord = mode === 'min'
    ? refBox.min[axis]
    : mode === 'max'
      ? refBox.max[axis]
      : (refBox.min[axis] + refBox.max[axis]) * 0.5;

  const moves = [];
  let changed = false;

  for (const item of snapshot.items) {
    let delta = 0;
    if (!(reference === 'active' && item === snapshot.activeItem)) {
      const currentCoord = mode === 'min'
        ? item.min[axis]
        : mode === 'max'
          ? item.max[axis]
          : item.center[axis];
      delta = refCoord - currentCoord;
      if (Math.abs(delta) <= POSITION_EPSILON) delta = 0;
    }
    if (delta !== 0) changed = true;

    const deltaWorld = new THREE.Vector3();
    deltaWorld[axis] = delta;
    moves.push({ item, object: item.object, deltaWorld });
  }

  return {
    ok: true,
    type: 'align',
    axis,
    mode,
    reference,
    targetCoord: refCoord,
    changed,
    moves,
    snapshot
  };
}

export function planDistributeCenters(snapshot, { axis }) {
  if (!ALIGN_AXES.includes(axis)) {
    return { ok: false, code: 'invalid-axis', message: 'Choose a valid axis (X, Y, or Z).' };
  }
  if (!snapshot || snapshot.items.length < 3) {
    return { ok: false, code: 'insufficient-selection', message: 'Select at least 3 objects to distribute centers.' };
  }

  const ordered = sortSnapshotItemsAlongAxis(snapshot.items, axis);
  const startCenter = ordered[0].center[axis];
  const endCenter = ordered[ordered.length - 1].center[axis];
  const step = (endCenter - startCenter) / (ordered.length - 1);

  const deltaByItem = new Map();
  deltaByItem.set(ordered[0], 0);
  deltaByItem.set(ordered[ordered.length - 1], 0);

  let changed = false;
  for (let i = 1; i < ordered.length - 1; i++) {
    const item = ordered[i];
    const targetCenter = startCenter + step * i;
    let delta = targetCenter - item.center[axis];
    if (Math.abs(delta) <= POSITION_EPSILON) delta = 0;
    if (delta !== 0) changed = true;
    deltaByItem.set(item, delta);
  }

  const moves = snapshot.items.map(item => {
    const deltaWorld = new THREE.Vector3();
    deltaWorld[axis] = deltaByItem.get(item) ?? 0;
    return { item, object: item.object, deltaWorld };
  });

  return {
    ok: true,
    type: 'distribute-centers',
    axis,
    changed,
    moves,
    snapshot
  };
}

export function planDistributeGaps(snapshot, { axis }) {
  if (!ALIGN_AXES.includes(axis)) {
    return { ok: false, code: 'invalid-axis', message: 'Choose a valid axis (X, Y, or Z).' };
  }
  if (!snapshot || snapshot.items.length < 3) {
    return { ok: false, code: 'insufficient-selection', message: 'Select at least 3 objects to distribute equal gaps.' };
  }

  const ordered = sortSnapshotItemsAlongAxis(snapshot.items, axis);
  const outerMin = snapshot.combinedBounds.min[axis];
  const outerMax = snapshot.combinedBounds.max[axis];
  const totalSpan = outerMax - outerMin;

  let totalObjectSize = 0;
  for (const item of ordered) {
    totalObjectSize += item.size[axis];
  }

  const availableSpace = totalSpan - totalObjectSize;
  if (availableSpace < -POSITION_EPSILON) {
    return {
      ok: false,
      code: 'insufficient-space',
      message: `Not enough space along ${axis.toUpperCase()} to distribute without overlap.`
    };
  }

  const gap = Math.max(0, availableSpace) / (ordered.length - 1);
  const deltaByItem = new Map();
  let cursor = outerMin;
  let changed = false;

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    let delta = cursor - item.min[axis];
    if (Math.abs(delta) <= POSITION_EPSILON) delta = 0;
    if (delta !== 0) changed = true;
    deltaByItem.set(item, delta);
    cursor += item.size[axis] + gap;
  }

  const moves = snapshot.items.map(item => {
    const deltaWorld = new THREE.Vector3();
    deltaWorld[axis] = deltaByItem.get(item) ?? 0;
    return { item, object: item.object, deltaWorld };
  });

  return {
    ok: true,
    type: 'distribute-gaps',
    axis,
    gap,
    changed,
    moves,
    snapshot
  };
}

export function planCustomSpacing(snapshot, { axis, spacing }) {
  if (!ALIGN_AXES.includes(axis)) {
    return { ok: false, code: 'invalid-axis', message: 'Choose a valid axis (X, Y, or Z).' };
  }
  if (!snapshot || snapshot.items.length < 2) {
    return { ok: false, code: 'insufficient-selection', message: 'Select at least 2 objects for custom spacing.' };
  }
  if (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing < 0) {
    return { ok: false, code: 'invalid-spacing', message: 'Spacing must be a finite value of 0 mm or greater.' };
  }

  const ordered = sortSnapshotItemsAlongAxis(snapshot.items, axis);
  const deltaByItem = new Map();
  deltaByItem.set(ordered[0], 0);

  let cursor = ordered[0].max[axis];
  let changed = false;

  for (let i = 1; i < ordered.length; i++) {
    const item = ordered[i];
    const targetMin = cursor + spacing;
    let delta = targetMin - item.min[axis];
    if (Math.abs(delta) <= POSITION_EPSILON) delta = 0;
    if (delta !== 0) changed = true;
    deltaByItem.set(item, delta);
    cursor = targetMin + item.size[axis];
  }

  const moves = snapshot.items.map(item => {
    const deltaWorld = new THREE.Vector3();
    deltaWorld[axis] = deltaByItem.get(item) ?? 0;
    return { item, object: item.object, deltaWorld };
  });

  return {
    ok: true,
    type: 'custom-spacing',
    axis,
    spacing,
    changed,
    moves,
    snapshot
  };
}

export function planDropToGround(snapshot, { groundY = 0 } = {}) {
  if (!Number.isFinite(groundY)) {
    return { ok: false, code: 'invalid-ground', message: 'Ground plane elevation must be finite.' };
  }
  if (!snapshot || snapshot.items.length < 1) {
    return { ok: false, code: 'insufficient-selection', message: 'Select at least 1 object to drop to ground.' };
  }

  const moves = [];
  let changed = false;

  for (const item of snapshot.items) {
    let deltaY = groundY - item.min.y;
    if (Math.abs(deltaY) <= POSITION_EPSILON) deltaY = 0;
    if (deltaY !== 0) changed = true;

    moves.push({
      item,
      object: item.object,
      deltaWorld: new THREE.Vector3(0, deltaY, 0)
    });
  }

  return {
    ok: true,
    type: 'drop-to-ground',
    axis: 'y',
    groundY,
    targetCoord: groundY,
    changed,
    moves,
    snapshot
  };
}

export class AlignmentService {
  constructor(editor) {
    this.editor = editor;
    this.referenceMode = 'selection';
    this._cachedSnapshot = null;
  }

  getReferenceMode() {
    return this.referenceMode;
  }

  setReferenceMode(mode) {
    if (!ALIGN_REFERENCES.includes(mode)) return false;
    if (this.referenceMode === mode) return true;
    this.referenceMode = mode;
    this.editor.alignmentTool?.onReferenceModeChanged?.(mode);
    this.editor.alignmentUI?.update?.();
    return true;
  }

  invalidateCache() {
    this._cachedSnapshot = null;
  }

  getEnvironmentDisabledReason() {
    const e = this.editor;
    if (e.readOnly) {
      return { code: 'readonly', label: 'Read-only', hint: 'This project is read-only.' };
    }
    if (e.mesh?.editMode) {
      return { code: 'edit-mode', label: 'Object Mode only', hint: 'Switch to Object Mode to align or distribute objects.' };
    }
    if (e.sketch?.sketchMode || e.sketch?.planeSelectionMode || e.sketch?.modelingSession) {
      return { code: 'sketch-mode', label: 'Unavailable', hint: 'Finish sketching before aligning objects.' };
    }
    if (e.viewport?.transformControls?.dragging || !!e.modifiers?.transaction) {
      return { code: 'busy', label: 'Busy', hint: 'Finish the active transform or modifier drag first.' };
    }
    if (e.ai?.aiBusy || e.cadPreview?.busy || e.scadPreview?.busy) {
      return { code: 'busy', label: 'Busy', hint: 'Wait for the current modeling operation to finish.' };
    }
    return null;
  }

  /**
   * Filter raw targets to top-level deduplicated selection items and report eligibility.
   * Respects ObjectWorkflow.editable() and ObjectWorkflow.transformable(), preventing
   * duplicate parent/child processing and blocking locked/hidden geometry from moving.
   */
  inspectSelection(targets = this.editor.state?.selectedObjects ?? []) {
    const e = this.editor;
    const raw = [];
    const seen = new Set();
    for (const obj of targets ?? []) {
      if (!obj || seen.has(obj)) continue;
      seen.add(obj);
      raw.push(obj);
    }

    const selectedSet = new Set(raw);
    const topLevel = raw.filter(obj => !hasSelectedAncestor(obj, selectedSet));

    const eligible = [];
    const ineligible = [];
    const emptyObjects = [];

    for (const obj of topLevel) {
      const canEdit = !e.workflow || (e.workflow.editable(obj) && e.workflow.transformable(obj));
      if (!canEdit) {
        ineligible.push(obj);
        continue;
      }
      const bounds = computePreciseWorldBounds(obj, {
        workflow: e.workflow,
        modelObjects: e.state?.objects
      });
      if (bounds.isEmpty()) {
        emptyObjects.push(obj);
        continue;
      }
      eligible.push(obj);
    }

    return {
      topLevel,
      eligible,
      ineligible,
      emptyObjects,
      allTransformable: ineligible.length === 0 && emptyObjects.length === 0
    };
  }

  getDisabledReason(minCount = 2, targets = this.editor.state?.selectedObjects ?? []) {
    const env = this.getEnvironmentDisabledReason();
    if (env) return env;

    const info = this.inspectSelection(targets);
    if (info.topLevel.length === 0) {
      return {
        code: 'no-selection',
        label: minCount === 1 ? 'No selection' : `${minCount}+ objects`,
        hint: minCount === 1
          ? 'Select an object to arrange or drop to ground.'
          : `Select at least ${minCount} objects to use this operation.`
      };
    }
    if (info.ineligible.length > 0) {
      return {
        code: 'ineligible',
        label: 'Locked',
        hint: 'Selected objects cannot be moved while locked or hidden.'
      };
    }
    if (info.eligible.length < minCount) {
      return {
        code: 'insufficient-selection',
        label: `${minCount}+ objects`,
        hint: minCount === 1
          ? 'Select at least 1 object with geometry.'
          : `Select at least ${minCount} eligible objects.`
      };
    }
    return null;
  }

  canAlign(targets = this.editor.state?.selectedObjects ?? []) {
    return this.getDisabledReason(2, targets) === null;
  }

  canDistribute(targets = this.editor.state?.selectedObjects ?? []) {
    return this.getDisabledReason(3, targets) === null;
  }

  canCustomSpace(targets = this.editor.state?.selectedObjects ?? []) {
    return this.getDisabledReason(2, targets) === null;
  }

  canDropToGround(targets = this.editor.state?.selectedObjects ?? []) {
    return this.getDisabledReason(1, targets) === null;
  }

  getCapabilityState() {
    const env = this.getEnvironmentDisabledReason();
    const info = this.inspectSelection();
    const eligibleCount = info.eligible.length;
    const blockedByIneligible = info.ineligible.length > 0;
    const activeObject = info.eligible.at(-1) ?? null;

    return {
      envDisabled: env,
      selectedCount: info.topLevel.length,
      eligibleCount,
      ineligibleCount: info.ineligible.length,
      blockedByIneligible,
      activeObject,
      referenceMode: this.referenceMode,
      canAlign: !env && !blockedByIneligible && eligibleCount >= 2,
      canDistribute: !env && !blockedByIneligible && eligibleCount >= 3,
      canCustomSpace: !env && !blockedByIneligible && eligibleCount >= 2,
      canDropToGround: !env && !blockedByIneligible && eligibleCount >= 1,
      alignReason: this.getDisabledReason(2),
      distributeReason: this.getDisabledReason(3),
      groundReason: this.getDisabledReason(1)
    };
  }

  /**
   * Capture a consistent world-space bounding-box snapshot of the current selection.
   * Reused across hover interactions while cached, invalidated on scene/selection change.
   */
  captureSnapshot(targets = this.editor.state?.selectedObjects ?? [], { useCache = false } = {}) {
    const isCurrentSelection = targets === this.editor.state?.selectedObjects;
    if (useCache && isCurrentSelection && this._cachedSnapshot) {
      const cached = this._cachedSnapshot;
      if (cached.selectionRef.length === targets.length && cached.selectionRef.every((o, i) => o === targets[i])) {
        return cached;
      }
    }

    const e = this.editor;
    e.viewport?.scene?.updateMatrixWorld?.(true);

    const info = this.inspectSelection(targets);
    if (info.ineligible.length > 0 || info.eligible.length === 0) {
      return null;
    }

    const combinedBounds = new THREE.Box3();
    const items = [];

    for (let index = 0; index < info.eligible.length; index++) {
      const object = info.eligible[index];
      const bounds = computePreciseWorldBounds(object, {
        workflow: e.workflow,
        modelObjects: e.state?.objects
      });
      if (bounds.isEmpty()) continue;

      const min = bounds.min.clone();
      const max = bounds.max.clone();
      const center = bounds.getCenter(new THREE.Vector3());
      const size = bounds.getSize(new THREE.Vector3());
      combinedBounds.union(bounds);
      items.push({ object, bounds, min, max, center, size, index });
    }

    if (items.length === 0 || combinedBounds.isEmpty()) return null;

    const snapshot = {
      items,
      combinedBounds,
      activeItem: items[items.length - 1],
      selectionRef: [...(targets ?? [])]
    };

    if (isCurrentSelection) {
      this._cachedSnapshot = snapshot;
    }
    return snapshot;
  }

  previewAlign(axis, mode, { reference = this.referenceMode, snapshot = null } = {}) {
    const disabled = this.getDisabledReason(2);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snap = snapshot ?? this.captureSnapshot(this.editor.state?.selectedObjects, { useCache: true });
    return planAlignment(snap, { axis, mode, reference });
  }

  previewDistributeCenters(axis, { snapshot = null } = {}) {
    const disabled = this.getDisabledReason(3);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snap = snapshot ?? this.captureSnapshot(this.editor.state?.selectedObjects, { useCache: true });
    return planDistributeCenters(snap, { axis });
  }

  previewDistributeGaps(axis, { snapshot = null } = {}) {
    const disabled = this.getDisabledReason(3);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snap = snapshot ?? this.captureSnapshot(this.editor.state?.selectedObjects, { useCache: true });
    return planDistributeGaps(snap, { axis });
  }

  previewCustomSpacing(axis, spacing, { snapshot = null } = {}) {
    const disabled = this.getDisabledReason(2);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snap = snapshot ?? this.captureSnapshot(this.editor.state?.selectedObjects, { useCache: true });
    return planCustomSpacing(snap, { axis, spacing });
  }

  previewDropToGround({ groundY = 0, snapshot = null } = {}) {
    const disabled = this.getDisabledReason(1);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snap = snapshot ?? this.captureSnapshot(this.editor.state?.selectedObjects, { useCache: true });
    return planDropToGround(snap, { groundY });
  }

  /**
   * Apply a precomputed move plan atomically from the same snapshot with a single Undo entry.
   */
  applyPlan(plan) {
    if (!plan?.ok) return plan ?? { ok: false, code: 'invalid-plan', message: 'Invalid alignment operation.' };
    if (!plan.changed) {
      return { ...plan, applied: false, noOp: true };
    }

    const e = this.editor;
    // Double-check restrictions before mutating scene.
    const minCount = plan.type === 'drop-to-ground'
      ? 1
      : (plan.type === 'distribute-centers' || plan.type === 'distribute-gaps')
        ? 3
        : 2;
    const disabled = this.getDisabledReason(minCount);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };

    // Calculate all target parent-local positions from the original world state before mutating anything.
    const computedLocalTargets = [];
    for (const move of plan.moves) {
      const { object, deltaWorld } = move;
      if (deltaWorld.lengthSq() <= POSITION_EPSILON * POSITION_EPSILON) continue;
      if (e.workflow && (!e.workflow.editable(object) || !e.workflow.transformable(object))) {
        return { ok: false, code: 'ineligible', message: 'Selected objects cannot be moved while locked or hidden.' };
      }
      const nextLocal = computeLocalPositionForWorldDelta(object, deltaWorld);
      if (!nextLocal || !Number.isFinite(nextLocal.x) || !Number.isFinite(nextLocal.y) || !Number.isFinite(nextLocal.z)) {
        return { ok: false, code: 'singular-transform', message: 'Cannot compute target position for a collapsed parent transform.' };
      }
      computedLocalTargets.push({ object, nextLocal });
    }

    if (computedLocalTargets.length === 0) {
      return { ...plan, applied: false, noOp: true };
    }

    // Cancel any uncommitted appearance preview so preview colors never leak into history.
    if (e.appearance?.transaction) {
      if (e.appearanceUI?.pickerOpen) e.appearanceUI.closePicker({ commit: false });
      else e.appearance.cancelPreview();
    }

    const before = e.history.takeSnapshot();

    for (const { object, nextLocal } of computedLocalTargets) {
      object.position.copy(nextLocal);
      object.updateMatrix();
      object.updateMatrixWorld(true);
    }

    e.viewport?.scene?.updateMatrixWorld?.(true);
    this.invalidateCache();

    // Synchronize multi-selection pivot, transform gizmo, and highlights.
    e.selection?.syncTransformGizmo?.();
    e.selection?.updateHighlightTransforms?.();

    // Exactly one Undo entry regardless of how many objects moved.
    e.history.recordAction(before);

    // Refresh inspector, buttons, and interactive overlay if active.
    e.ui?.updateProperties?.();
    e.ui?.updateButtons?.();
    e.alignmentTool?.refreshAfterCommit?.();

    return { ...plan, applied: true, noOp: false };
  }

  align(axis, mode, { reference = this.referenceMode } = {}) {
    const disabled = this.getDisabledReason(2);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snapshot = this.captureSnapshot();
    const plan = planAlignment(snapshot, { axis, mode, reference });
    return this.applyPlan(plan);
  }

  distributeCenters(axis) {
    const disabled = this.getDisabledReason(3);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snapshot = this.captureSnapshot();
    const plan = planDistributeCenters(snapshot, { axis });
    return this.applyPlan(plan);
  }

  distributeGaps(axis) {
    const disabled = this.getDisabledReason(3);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snapshot = this.captureSnapshot();
    const plan = planDistributeGaps(snapshot, { axis });
    return this.applyPlan(plan);
  }

  applyCustomSpacing(axis, spacing) {
    const disabled = this.getDisabledReason(2);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snapshot = this.captureSnapshot();
    const plan = planCustomSpacing(snapshot, { axis, spacing });
    return this.applyPlan(plan);
  }

  dropToGround({ groundY = 0 } = {}) {
    const disabled = this.getDisabledReason(1);
    if (disabled) return { ok: false, code: disabled.code, message: disabled.hint };
    const snapshot = this.captureSnapshot();
    const plan = planDropToGround(snapshot, { groundY });
    return this.applyPlan(plan);
  }

  dispose() {
    this.invalidateCache();
  }
}
