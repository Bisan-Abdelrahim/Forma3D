import * as THREE from 'three';
import { ModifierDragTool } from './ModifierDragTool.js';
import { MAX_TWIST_ANGLE, MIN_TWIST_ANGLE } from '../modifiers/TwistModifier.js';

export class TwistTool extends ModifierDragTool {
  constructor(editor) {
    super(editor, 'twist');
    this.axis = 'y';
    this.currentAngle = 0;
  }

  canActivate() {
    const e = this.editor;
    const object = e.state.selectedObject;
    return (
      !e.readOnly &&
      !e.mesh.editMode &&
      !e.sketch?.sketchMode &&
      !e.sketch?.planeSelectionMode &&
      !e.sketch?.modelingSession &&
      !e.ai?.aiBusy &&
      !e.cadPreview?.busy &&
      !e.scadPreview?.busy &&
      e.state.selectedObjects.length === 1 &&
      e.workflow.transformable(object) &&
      e.mesh.isEditableMesh(object)
    );
  }

  setActive(active) {
    super.setActive(active);
    this.currentAngle = 0;
    this.syncAngleDisplay(0, { syncInput: true });
  }

  setAxis(axis) {
    if (this.dragging) return;
    if (!['x', 'y', 'z'].includes(axis)) {
      throw new Error('Choose a valid Twist axis (X, Y, or Z)');
    }
    this.axis = axis;
    this.updateLabel();
    this.editor.ui.updateButtons();
    this.update();
  }

  formatAngle(angle = this.currentAngle) {
    const normalized = Math.abs(angle) < 0.05 ? 0 : Number(angle.toFixed(1));
    if (normalized === 0) return '0°';
    return `${normalized > 0 ? '+' : ''}${normalized}°`;
  }

  syncAngleDisplay(angle = this.currentAngle, { syncInput = false } = {}) {
    const indicator = globalThis.document?.getElementById('twist-live-angle');
    if (indicator) {
      indicator.textContent = this.formatAngle(angle);
      indicator.dataset.dragging = String(this.dragging);
    }
    if (syncInput) {
      const input = globalThis.document?.getElementById('twist-angle');
      if (input) {
        const clean = Math.abs(angle) < 0.05 ? 0 : Number(angle.toFixed(1));
        input.value = String(clean);
        input.setAttribute?.('aria-invalid', 'false');
      }
    }
  }

  updateLabel() {
    if (!this.handle) return;
    const axisLabel = this.axis.toUpperCase();
    this.handle.textContent = this.dragging
      ? `↔ Twist ${axisLabel} · ${this.formatAngle(this.currentAngle)}`
      : `↔ Twist ${axisLabel}`;
    this.handle.title = 'Drag left/right to twist · 120px = 90° · -360° to +360° · Esc cancels';
  }

  beforeBegin() {
    const e = this.editor;
    if (e.appearance?.transaction) {
      if (e.appearanceUI?.pickerOpen) e.appearanceUI.closePicker({ commit: false });
      else e.appearance.cancelPreview();
    }
    this.currentAngle = 0;
    this.updateLabel();
    this.syncAngleDisplay(0, { syncInput: true });
  }

  getOptions(amount) {
    const raw = THREE.MathUtils.clamp(amount * 90, MIN_TWIST_ANGLE, MAX_TWIST_ANGLE);
    const angle = Math.abs(raw) < 1e-5 ? 0 : raw;
    this.currentAngle = angle;
    return { axis: this.axis, angle };
  }

  afterPreview() {
    this.updateLabel();
    this.syncAngleDisplay(this.currentAngle, { syncInput: true });
    const status = globalThis.document?.getElementById('tool-status');
    if (status) {
      status.textContent = `TWIST · ${this.axis.toUpperCase()} axis · ${this.formatAngle(this.currentAngle)} · Release to apply · Esc cancels`;
    }
  }

  afterFinish() {
    this.currentAngle = 0;
    this.updateLabel();
    this.syncAngleDisplay(0, { syncInput: true });
  }

  onKeyDown(event) {
    if (!this.active) return;

    if (event.code === 'Escape' && !this.dragging) {
      const input = globalThis.document?.getElementById('twist-angle');
      if (input && globalThis.document?.activeElement === input) {
        const draft = Number(input.value);
        if (input.value !== '' && input.value !== '0' && (!Number.isFinite(draft) || Math.abs(draft) >= 1e-5)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          input.value = '0';
          input.setAttribute?.('aria-invalid', 'false');
          this.syncAngleDisplay(0);
          input.blur?.();
          return;
        }
      }
    }

    super.onKeyDown(event);
  }

  applyAngle(angle) {
    if (!this.canActivate() || this.dragging || this.editor.modifiers.transaction) {
      return false;
    }
    if (!Number.isFinite(angle) || angle < MIN_TWIST_ANGLE || angle > MAX_TWIST_ANGLE) {
      throw new Error('Twist angle must be between -360° and 360°');
    }
    if (Math.abs(angle) < 1e-5) {
      this.currentAngle = 0;
      this.updateLabel();
      this.syncAngleDisplay(0, { syncInput: true });
      return false;
    }

    const e = this.editor;
    if (e.appearance?.transaction) {
      if (e.appearanceUI?.pickerOpen) e.appearanceUI.closePicker({ commit: false });
      else e.appearance.cancelPreview();
    }

    e.modifiers.beginPreview('twist');
    try {
      e.modifiers.preview({ axis: this.axis, angle });
    } catch (error) {
      e.modifiers.endPreview(false);
      throw error;
    }
    e.modifiers.endPreview(true);

    this.currentAngle = 0;
    this.updateLabel();
    this.syncAngleDisplay(0, { syncInput: true });
    this.update();
    this.refreshUI();
    return true;
  }

  placeHandle(point, box) {
    point[this.axis] = box.max[this.axis];
  }
}
