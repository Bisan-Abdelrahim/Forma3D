import * as THREE from 'three';

const CLICK_TOLERANCE_PX = 18;

export class AlignmentTool {
  constructor(editor) {
    this.editor = editor;
    this.name = 'align';
    this.active = false;
    this.snapshot = null;
    this.hoveredHandle = null;
    this.pressedHandle = null;
    this.pinnedPreview = null;
    this.inspectorHovering = false;
    this._cursorOwned = false;
    this.raycaster = new THREE.Raycaster();
    this.pointerNdc = new THREE.Vector2();
    this.events = null;
  }

  canActivate() {
    return !!this.editor.alignment?.canAlign();
  }

  hasActivePreview() {
    return !!(
      this.hoveredHandle ||
      this.pinnedPreview ||
      this.inspectorHovering ||
      this.editor.alignmentOverlay?.previewActive
    );
  }

  bind() {
    if (this.events) return;
    this.events = new AbortController();
    const opts = { signal: this.events.signal };
    const captureOpts = { ...opts, capture: true };

    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('pointerup', this._onWindowPointerUp, captureOpts);
      window.addEventListener('keydown', this._onKeyDown, captureOpts);
      window.addEventListener('blur', this._onBlur, opts);
    }
  }

  _bindViewportCapture() {
    this._unbindViewportCapture();
    const dom = this.editor.viewport?.renderer?.domElement;
    if (!dom?.addEventListener) return;
    this._viewportEvents = new AbortController();
    const opts = { signal: this._viewportEvents.signal };
    const captureOpts = { ...opts, capture: true };
    dom.addEventListener('pointerdown', this._onPointerDown, captureOpts);
    dom.addEventListener('pointermove', this._onPointerMove, opts);
    dom.addEventListener('pointerup', this._onPointerUp, captureOpts);
    dom.addEventListener('pointercancel', this._onPointerCancel, captureOpts);
    dom.addEventListener('pointerleave', this._onPointerLeave, opts);
  }

  _unbindViewportCapture() {
    this._viewportEvents?.abort();
    this._viewportEvents = null;
  }

  toggle = () => this.setActive(!this.active);

  setActive(active) {
    const e = this.editor;

    if (active) {
      if (!this.canActivate()) {
        if (this.active) this.setActive(false);
        return false;
      }

      if (e.appearance?.transaction) {
        if (e.appearanceUI?.pickerOpen) e.appearanceUI.closePicker({ commit: false });
        else e.appearance.cancelPreview();
      }

      // Deactivate incompatible modal tools before activating Align.
      for (const name of ['skewTool', 'taperTool', 'extrudeTool', 'bendTool', 'twistTool', 'insetTool', 'bevelTool']) {
        if (e[name]?.active) e[name].setActive(false);
      }

      this.clearPreview({ keepPinned: false });
      this.pressedHandle = null;
      e.alignment.invalidateCache();
      this.snapshot = e.alignment.captureSnapshot();
      if (!this.snapshot || this.snapshot.items.length < 2) {
        this.active = false;
        this.snapshot = null;
        return false;
      }

      this.active = true;
      this._bindViewportCapture();
      e.viewport?.transformControls?.detach?.();
      e.alignmentOverlay?.showHandles(this.snapshot, e.alignment.getReferenceMode());

      e.ui?.updateProperties?.();
      e.ui?.updateButtons?.();
      return true;
    }

    const wasActive = this.active;
    this.active = false;
    this._unbindViewportCapture();
    this.pressedHandle = null;
    this.hoveredHandle = null;
    this.pinnedPreview = null;
    this.inspectorHovering = false;
    this.snapshot = null;

    e.alignmentOverlay?.clearPreview();
    e.alignmentOverlay?.hideHandles();
    this._resetCursor();

    if (wasActive && !e.disposed) {
      e.selection?.syncTransformGizmo?.();
      e.ui?.updateProperties?.();
      e.ui?.updateButtons?.();
    }
    return false;
  }

  invalidateCache() {
    this.editor.alignment?.invalidateCache();
    if (this.active) {
      this.refreshFromSelection();
    }
  }

  refreshFromSelection() {
    const e = this.editor;
    e.alignment?.invalidateCache();
    this.pressedHandle = null;
    this.hoveredHandle = null;
    this.pinnedPreview = null;
    this.inspectorHovering = false;
    e.alignmentOverlay?.setHoveredHandle(null);
    e.alignmentOverlay?.clearPreview();
    this._resetCursor();

    if (!this.active) return;

    if (!this.canActivate()) {
      this.setActive(false);
      return;
    }

    this.snapshot = e.alignment.captureSnapshot();
    if (!this.snapshot || this.snapshot.items.length < 2) {
      this.setActive(false);
      return;
    }

    e.viewport?.transformControls?.detach?.();
    e.alignmentOverlay?.showHandles(this.snapshot, e.alignment.getReferenceMode());
  }

  refreshAfterCommit() {
    const e = this.editor;
    this.pinnedPreview = null;
    this.inspectorHovering = false;
    e.alignmentOverlay?.clearPreview();

    if (!this.active) {
      e.alignmentUI?.update?.();
      return;
    }

    if (!this.canActivate()) {
      this.setActive(false);
      return;
    }

    // Keep the alignment tool active after committing so the user can align another axis immediately.
    this.snapshot = e.alignment.captureSnapshot();
    if (!this.snapshot || this.snapshot.items.length < 2) {
      this.setActive(false);
      return;
    }

    e.alignmentOverlay?.showHandles(this.snapshot, e.alignment.getReferenceMode());
    if (this.hoveredHandle) {
      const { axis, mode } = this.hoveredHandle;
      this.hoverHandle(axis, mode, { force: true });
    }
    e.alignmentUI?.update?.();
  }

  onReferenceModeChanged(mode) {
    this.editor.alignmentOverlay?.setReferenceMode(mode);
    if (this.hoveredHandle) {
      this.hoverHandle(this.hoveredHandle.axis, this.hoveredHandle.mode, { force: true });
    }
  }

  hitTestHandle(clientX, clientY) {
    if (!this.active) return null;
    const viewport = this.editor.viewport;
    const dom = viewport?.renderer?.domElement;
    const camera = viewport?.camera;
    const overlay = this.editor.alignmentOverlay;
    if (!dom || !camera || !overlay) return null;

    const hitMeshes = overlay.getHandleMeshes();
    if (!hitMeshes.length) return null;

    const bounds = dom.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;

    this.pointerNdc.x = ((clientX - bounds.left) / bounds.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - bounds.top) / bounds.height) * 2 + 1;

    camera.updateMatrixWorld(true);
    overlay.handlesGroup.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.pointerNdc, camera);

    const hits = this.raycaster.intersectObjects(hitMeshes, false);
    if (!hits.length) return null;

    const data = hits[0].object?.userData;
    if (!data?.isAlignmentHandle) return null;
    return {
      axis: data.alignAxis,
      mode: data.alignMode,
      key: data.alignKey
    };
  }

  hoverHandle(axis, mode, { force = false } = {}) {
    if (!this.active) return false;
    const key = `${axis}:${mode}`;
    if (!force && this.hoveredHandle?.key === key) return true;

    const e = this.editor;
    if (!this.snapshot) {
      this.snapshot = e.alignment.captureSnapshot(e.state.selectedObjects, { useCache: true });
    }
    if (!this.snapshot) return false;

    const plan = e.alignment.previewAlign(axis, mode, {
      reference: e.alignment.getReferenceMode(),
      snapshot: this.snapshot
    });
    if (!plan.ok) {
      this.unhoverHandle();
      return false;
    }

    this.hoveredHandle = { axis, mode, key };
    e.alignmentOverlay?.setHoveredHandle(key);
    e.alignmentOverlay?.showPreview(plan);
    this._setPointerCursor();
    this._updateStatusForHover(axis, mode);
    return true;
  }

  unhoverHandle() {
    if (!this.hoveredHandle) return;
    this.hoveredHandle = null;
    this.editor.alignmentOverlay?.setHoveredHandle(null);
    this._resetCursor();

    if (this.pinnedPreview?.type === 'custom-spacing') {
      const plan = this.editor.alignment.previewCustomSpacing(
        this.pinnedPreview.axis,
        this.pinnedPreview.spacing
      );
      if (plan.ok) {
        this.editor.alignmentOverlay?.showPreview(plan);
      } else {
        this.editor.alignmentOverlay?.clearPreview();
      }
    } else if (!this.inspectorHovering) {
      this.editor.alignmentOverlay?.clearPreview();
    }

    this.editor.ui?.updateButtons?.();
  }

  clickHandle(axis, mode) {
    if (!this.active) return { ok: false, code: 'inactive', message: 'Align tool is not active.' };
    const result = this.editor.alignment.align(axis, mode);
    return result;
  }

  previewInspectorPlan(plan) {
    if (!plan?.ok) {
      this.clearInspectorPreview();
      return false;
    }
    this.inspectorHovering = true;
    this.editor.alignmentOverlay?.showPreview(plan);
    return true;
  }

  clearInspectorPreview() {
    if (!this.inspectorHovering) return;
    this.inspectorHovering = false;
    if (this.hoveredHandle) {
      this.hoverHandle(this.hoveredHandle.axis, this.hoveredHandle.mode, { force: true });
    } else if (this.pinnedPreview?.type === 'custom-spacing') {
      const plan = this.editor.alignment.previewCustomSpacing(
        this.pinnedPreview.axis,
        this.pinnedPreview.spacing
      );
      if (plan.ok) this.editor.alignmentOverlay?.showPreview(plan);
      else this.editor.alignmentOverlay?.clearPreview();
    } else {
      this.editor.alignmentOverlay?.clearPreview();
    }
  }

  setCustomSpacingPreview(axis, spacing) {
    const plan = this.editor.alignment.previewCustomSpacing(axis, spacing);
    if (!plan.ok) {
      this.clearCustomSpacingPreview();
      return plan;
    }
    this.pinnedPreview = { type: 'custom-spacing', axis, spacing };
    this.editor.alignmentOverlay?.showPreview(plan);
    this.editor.alignmentUI?.update?.();
    return plan;
  }

  clearCustomSpacingPreview() {
    if (!this.pinnedPreview) return;
    this.pinnedPreview = null;
    if (this.hoveredHandle) {
      this.hoverHandle(this.hoveredHandle.axis, this.hoveredHandle.mode, { force: true });
    } else if (!this.inspectorHovering) {
      this.editor.alignmentOverlay?.clearPreview();
    }
    this.editor.alignmentUI?.update?.();
  }

  clearPreview({ keepPinned = false } = {}) {
    this.hoveredHandle = null;
    this.inspectorHovering = false;
    if (!keepPinned) this.pinnedPreview = null;
    this.editor.alignmentOverlay?.setHoveredHandle(null);
    this.editor.alignmentOverlay?.clearPreview();
    this._resetCursor();
  }

  _setPointerCursor() {
    const dom = this.editor.viewport?.renderer?.domElement;
    if (!dom?.style) return;
    dom.style.cursor = 'pointer';
    this._cursorOwned = true;
  }

  _resetCursor() {
    if (!this._cursorOwned) return;
    this._cursorOwned = false;
    const dom = this.editor.viewport?.renderer?.domElement;
    if (dom?.style) dom.style.cursor = '';
  }

  _updateStatusForHover(axis, mode) {
    const status = globalThis.document?.getElementById('tool-status');
    if (!status) return;
    const modeLabel = mode === 'min' ? 'Min' : mode === 'max' ? 'Max' : 'Center';
    const refLabel = this.editor.alignment.getReferenceMode() === 'active'
      ? `Active Object (${this.snapshot?.activeItem?.object?.name ?? ''})`
      : 'Selection Bounds';
    status.textContent = `ALIGN · Preview ${modeLabel} ${axis.toUpperCase()} (${refLabel}) · Click to apply · Esc exits`;
  }

  _onPointerMove = event => {
    if (!this.active) return;

    // If user is actively dragging/orbiting with any button down (and not clicking a handle), do not hover handles.
    if (!this.pressedHandle && event.buttons) {
      if (this.hoveredHandle) this.unhoverHandle();
      return;
    }

    if (this.pressedHandle) return;

    const hit = this.hitTestHandle(event.clientX, event.clientY);
    if (hit) {
      this.hoverHandle(hit.axis, hit.mode);
    } else if (this.hoveredHandle) {
      this.unhoverHandle();
    }
  };

  _onPointerDown = event => {
    if (!this.active || event.button !== 0) return;
    if (this.editor.workflow?.busy?.()) return;

    const hit = this.hitTestHandle(event.clientX, event.clientY);
    if (!hit) return;

    // Intercept handle clicks so OrbitControls and object picking do not trigger.
    event.preventDefault?.();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();

    this.hoverHandle(hit.axis, hit.mode);
    this.pressedHandle = {
      ...hit,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY
    };
  };

  _finishPointerPress(event) {
    const press = this.pressedHandle;
    if (!press) return;
    if (event.pointerId !== undefined && press.pointerId !== undefined && event.pointerId !== press.pointerId) {
      return;
    }

    this.pressedHandle = null;
    event.preventDefault?.();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();

    const dist = Math.hypot(
      (event.clientX ?? press.x) - press.x,
      (event.clientY ?? press.y) - press.y
    );
    const hit = this.hitTestHandle(event.clientX ?? press.x, event.clientY ?? press.y);

    if (dist <= CLICK_TOLERANCE_PX || hit?.key === press.key) {
      this.clickHandle(press.axis, press.mode);
    }
  }

  _onPointerUp = event => {
    if (!this.pressedHandle) return;
    this._finishPointerPress(event);
  };

  _onWindowPointerUp = event => {
    if (!this.pressedHandle) return;
    this._finishPointerPress(event);
  };

  _onPointerCancel = () => {
    this.pressedHandle = null;
    if (this.hoveredHandle) this.unhoverHandle();
  };

  _onPointerLeave = () => {
    if (!this.pressedHandle && this.hoveredHandle) {
      this.unhoverHandle();
    }
  };

  _onBlur = () => {
    this.pressedHandle = null;
    if (this.hoveredHandle) this.unhoverHandle();
  };

  _onKeyDown = event => {
    if (event.key !== 'Escape' && event.code !== 'Escape') return;
    if (!this.active && !this.hasActivePreview()) return;

    event.preventDefault?.();
    event.stopImmediatePropagation?.();

    if (this.active) {
      this.setActive(false);
    } else {
      this.clearPreview({ keepPinned: false });
      this.editor.alignmentUI?.update?.();
    }
  };

  update() {
    if (!this.active && !this.editor.alignmentOverlay?.previewActive) return;
    this.editor.alignmentOverlay?.update();
  }

  dispose() {
    this.setActive(false);
    this._unbindViewportCapture();
    this.events?.abort();
    this.events = null;
  }
}
