import { ALIGN_AXES, ALIGN_MODES } from './AlignmentService.js';

export class AlignmentUI {
  constructor(editor) {
    this.editor = editor;
    this.feedbackMessage = '';
    this.feedbackTone = 'info';
    this.spacingAxis = 'x';
    this.alignButtons = [];
    this.distributeCenterButtons = [];
    this.distributeGapButtons = [];
    this.spacingAxisButtons = [];
  }

  bind() {
    this.panel = document.getElementById('align-panel');
    this.controls = document.getElementById('align-controls');
    this.summary = document.getElementById('align-summary');
    this.toolbarBtn = document.getElementById('align-tool');
    this.interactiveBtn = document.getElementById('align-interactive-btn');
    this.interactiveLabel = document.getElementById('align-interactive-label');
    this.referenceSelect = document.getElementById('align-reference');
    this.activeRefBadge = document.getElementById('align-active-ref-label');
    this.distributeGroup = document.getElementById('align-distribute-group');
    this.spacingInput = document.getElementById('align-spacing-input');
    this.spacingAxisSelect = document.getElementById('align-spacing-axis');
    this.spacingPreviewBtn = document.getElementById('align-spacing-preview');
    this.spacingApplyBtn = document.getElementById('align-spacing-apply');
    this.dropGroundBtn = document.getElementById('align-drop-ground');
    this.statusEl = document.getElementById('align-status');

    const e = this.editor;

    const toggleInteractiveAlign = () => {
      if (!e.alignment.canAlign()) return;
      this.clearFeedback();
      e.alignmentTool.toggle();
      if (e.alignmentTool.active && this.panel) {
        this.panel.open = true;
      }
    };

    if (this.toolbarBtn) {
      e.listen(this.toolbarBtn, 'click', toggleInteractiveAlign);
    }
    if (this.interactiveBtn) {
      e.listen(this.interactiveBtn, 'click', toggleInteractiveAlign);
    }

    if (this.referenceSelect) {
      e.listen(this.referenceSelect, 'change', event => {
        this.clearFeedback();
        e.alignment.setReferenceMode(event.target.value);
      });
    }

    // Bind 9 inspector alignment buttons (with live viewport ghost preview on hover).
    this.alignButtons = [];
    for (const axis of ALIGN_AXES) {
      for (const mode of ALIGN_MODES) {
        const btn = document.getElementById(`align-${axis}-${mode}`);
        if (!btn) continue;
        this.alignButtons.push({ btn, axis, mode });

        e.listen(btn, 'pointerenter', () => {
          if (!e.alignment.canAlign()) return;
          const plan = e.alignment.previewAlign(axis, mode);
          if (plan.ok) e.alignmentTool.previewInspectorPlan(plan);
        });
        e.listen(btn, 'pointerleave', () => {
          e.alignmentTool.clearInspectorPreview();
        });
        e.listen(btn, 'focus', () => {
          if (!e.alignment.canAlign()) return;
          const plan = e.alignment.previewAlign(axis, mode);
          if (plan.ok) e.alignmentTool.previewInspectorPlan(plan);
        });
        e.listen(btn, 'blur', () => {
          e.alignmentTool.clearInspectorPreview();
        });
        e.listen(btn, 'click', () => {
          this.clearFeedback();
          e.alignmentTool.clearInspectorPreview();
          const result = e.alignment.align(axis, mode);
          this._handleOperationResult(result);
        });
      }
    }

    const notifyDistributeGuide = () => {
      e.ui.guide?.activateDistribute?.();
    };

    if (this.distributeGroup) {
      e.listen(this.distributeGroup, 'pointerdown', notifyDistributeGuide);
      e.listen(this.distributeGroup, 'focusin', notifyDistributeGuide);
    }

    // Bind Distribute Centers (X, Y, Z) and Distribute Equal Gaps (X, Y, Z).
    this.distributeCenterButtons = [];
    this.distributeGapButtons = [];
    for (const axis of ALIGN_AXES) {
      const centerBtn = document.getElementById(`distribute-centers-${axis}`);
      if (centerBtn) {
        this.distributeCenterButtons.push({ btn: centerBtn, axis });
        e.listen(centerBtn, 'pointerenter', () => {
          if (!e.alignment.canDistribute()) return;
          const plan = e.alignment.previewDistributeCenters(axis);
          if (plan.ok) e.alignmentTool.previewInspectorPlan(plan);
        });
        e.listen(centerBtn, 'pointerleave', () => {
          e.alignmentTool.clearInspectorPreview();
        });
        e.listen(centerBtn, 'click', () => {
          notifyDistributeGuide();
          this.clearFeedback();
          e.alignmentTool.clearInspectorPreview();
          const result = e.alignment.distributeCenters(axis);
          this._handleOperationResult(result);
        });
      }

      const gapBtn = document.getElementById(`distribute-gaps-${axis}`);
      if (gapBtn) {
        this.distributeGapButtons.push({ btn: gapBtn, axis });
        e.listen(gapBtn, 'pointerenter', () => {
          if (!e.alignment.canDistribute()) return;
          const plan = e.alignment.previewDistributeGaps(axis);
          if (plan.ok) e.alignmentTool.previewInspectorPlan(plan);
        });
        e.listen(gapBtn, 'pointerleave', () => {
          e.alignmentTool.clearInspectorPreview();
        });
        e.listen(gapBtn, 'click', () => {
          notifyDistributeGuide();
          this.clearFeedback();
          e.alignmentTool.clearInspectorPreview();
          const result = e.alignment.distributeGaps(axis);
          this._handleOperationResult(result);
        });
      }
    }

    // Bind Custom Spacing controls.
    if (this.spacingAxisSelect) {
      e.listen(this.spacingAxisSelect, 'change', event => {
        notifyDistributeGuide();
        this.spacingAxis = ALIGN_AXES.includes(event.target.value) ? event.target.value : 'x';
        this.clearFeedback();
        if (e.alignmentTool.pinnedPreview?.type === 'custom-spacing') {
          this._updatePinnedSpacingPreview();
        }
      });
    }

    if (this.spacingInput) {
      e.listen(this.spacingInput, 'focus', notifyDistributeGuide);
      e.listen(this.spacingInput, 'input', () => {
        const parsed = this.readSpacingValue();
        this.spacingInput.setAttribute?.('aria-invalid', String(!parsed.valid));
        if (!parsed.valid) {
          this.setFeedback(parsed.message, 'error');
          if (e.alignmentTool.pinnedPreview?.type === 'custom-spacing') {
            e.alignmentTool.clearCustomSpacingPreview();
          }
          return;
        }
        this.clearFeedback();
        if (e.alignmentTool.pinnedPreview?.type === 'custom-spacing') {
          this._updatePinnedSpacingPreview();
        }
      });

      e.listen(this.spacingInput, 'keydown', event => {
        if (event.key === 'Enter' || event.code === 'Enter') {
          event.preventDefault();
          this.applyCustomSpacingFromInput();
        } else if (event.key === 'Escape' || event.code === 'Escape') {
          if (e.alignmentTool.pinnedPreview?.type === 'custom-spacing') {
            event.preventDefault();
            event.stopPropagation?.();
            e.alignmentTool.clearCustomSpacingPreview();
          }
        }
      });
    }

    if (this.spacingPreviewBtn) {
      e.listen(this.spacingPreviewBtn, 'click', () => {
        notifyDistributeGuide();
        if (!e.alignment.canCustomSpace()) return;
        if (e.alignmentTool.pinnedPreview?.type === 'custom-spacing') {
          e.alignmentTool.clearCustomSpacingPreview();
          this.clearFeedback();
          return;
        }
        this._updatePinnedSpacingPreview();
      });
    }

    if (this.spacingApplyBtn) {
      e.listen(this.spacingApplyBtn, 'pointerenter', () => {
        if (!e.alignment.canCustomSpace() || e.alignmentTool.pinnedPreview) return;
        const parsed = this.readSpacingValue();
        if (!parsed.valid) return;
        const plan = e.alignment.previewCustomSpacing(this.getSpacingAxis(), parsed.value);
        if (plan.ok) e.alignmentTool.previewInspectorPlan(plan);
      });
      e.listen(this.spacingApplyBtn, 'pointerleave', () => {
        e.alignmentTool.clearInspectorPreview();
      });
      e.listen(this.spacingApplyBtn, 'click', () => {
        notifyDistributeGuide();
        this.applyCustomSpacingFromInput();
      });
    }

    // Bind Drop to Ground button (available for 1 or more eligible objects).
    if (this.dropGroundBtn) {
      e.listen(this.dropGroundBtn, 'pointerenter', () => {
        if (!e.alignment.canDropToGround()) return;
        const plan = e.alignment.previewDropToGround();
        if (plan.ok) e.alignmentTool.previewInspectorPlan(plan);
      });
      e.listen(this.dropGroundBtn, 'pointerleave', () => {
        e.alignmentTool.clearInspectorPreview();
      });
      e.listen(this.dropGroundBtn, 'click', () => {
        this.clearFeedback();
        e.alignmentTool.clearInspectorPreview();
        const result = e.alignment.dropToGround();
        this._handleOperationResult(result);
      });
    }

    this.update();
  }

  getSpacingAxis() {
    const val = this.spacingAxisSelect?.value ?? this.spacingAxis;
    return ALIGN_AXES.includes(val) ? val : 'x';
  }

  readSpacingValue() {
    const raw = String(this.spacingInput?.value ?? '').trim();
    if (raw === '') {
      return { valid: false, value: NaN, message: 'Enter a spacing value in millimeters (0 or greater).' };
    }
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) {
      return { valid: false, value: num, message: 'Spacing must be a finite value of 0 mm or greater.' };
    }
    return { valid: true, value: num, message: '' };
  }

  _updatePinnedSpacingPreview() {
    const parsed = this.readSpacingValue();
    this.spacingInput?.setAttribute?.('aria-invalid', String(!parsed.valid));
    if (!parsed.valid) {
      this.setFeedback(parsed.message, 'error');
      this.editor.alignmentTool.clearCustomSpacingPreview();
      return false;
    }
    this.clearFeedback();
    const result = this.editor.alignmentTool.setCustomSpacingPreview(this.getSpacingAxis(), parsed.value);
    if (!result.ok) {
      this.setFeedback(result.message, 'error');
      return false;
    }
    return true;
  }

  applyCustomSpacingFromInput() {
    const e = this.editor;
    if (!e.alignment.canCustomSpace()) return false;
    const parsed = this.readSpacingValue();
    this.spacingInput?.setAttribute?.('aria-invalid', String(!parsed.valid));
    if (!parsed.valid) {
      this.setFeedback(parsed.message, 'error');
      return false;
    }
    this.clearFeedback();
    e.alignmentTool.clearInspectorPreview();
    e.alignmentTool.clearCustomSpacingPreview();
    const result = e.alignment.applyCustomSpacing(this.getSpacingAxis(), parsed.value);
    this._handleOperationResult(result);
    return !!result.ok;
  }

  _handleOperationResult(result) {
    if (!result) return;
    if (!result.ok) {
      this.setFeedback(result.message || 'Operation could not be applied.', 'error');
      const status = globalThis.document?.getElementById('tool-status');
      if (status && result.message) status.textContent = result.message;
      return;
    }
    if (result.noOp) {
      this.setFeedback('Already in place — no changes needed.', 'info');
      return;
    }
    this.clearFeedback();
  }

  setFeedback(message, tone = 'info') {
    this.feedbackMessage = message || '';
    this.feedbackTone = tone;
    this._renderStatus();
  }

  clearFeedback() {
    if (!this.feedbackMessage) return;
    this.feedbackMessage = '';
    this.feedbackTone = 'info';
    this._renderStatus();
  }

  _renderStatus(cap = null) {
    if (!this.statusEl) return;
    const state = cap ?? this.editor.alignment?.getCapabilityState();
    let text = this.feedbackMessage;
    let tone = this.feedbackTone;

    if (!text && state) {
      if (state.envDisabled) {
        text = state.envDisabled.hint;
        tone = 'info';
      } else if (state.blockedByIneligible) {
        text = 'Selected objects include locked or hidden items and cannot be moved.';
        tone = 'info';
      }
    }

    this.statusEl.textContent = text;
    this.statusEl.dataset.tone = tone;
    this.statusEl.hidden = !text;
  }

  update = () => {
    if (!this.editor.alignment) return;
    const e = this.editor;
    const cap = e.alignment.getCapabilityState();
    const alignActive = !!e.alignmentTool?.active;
    const spacingPreviewing = e.alignmentTool?.pinnedPreview?.type === 'custom-spacing';

    // Keep toolbar button synced (hide in Edit Mode just like Object Mode shape tools).
    if (this.toolbarBtn) {
      this.toolbarBtn.hidden = !!e.mesh?.editMode;
      this.toolbarBtn.disabled = !cap.canAlign;
      this.toolbarBtn.setAttribute('aria-pressed', String(alignActive));
      this.toolbarBtn.title = cap.canAlign
        ? (alignActive ? 'Exit Interactive Align (Esc)' : 'Interactive Align (show 9 viewport handles)')
        : (cap.alignReason?.hint ?? 'Select 2 or more objects to align');
    }

    if (this.summary) {
      if (cap.envDisabled) {
        this.summary.textContent = cap.envDisabled.label;
        this.summary.dataset.state = 'disabled';
      } else if (cap.blockedByIneligible) {
        this.summary.textContent = 'Locked';
        this.summary.dataset.state = 'disabled';
      } else if (alignActive) {
        this.summary.textContent = 'Align active';
        this.summary.dataset.state = 'active';
      } else if (cap.canAlign) {
        this.summary.textContent = `${cap.eligibleCount} objects`;
        this.summary.dataset.state = 'ready';
      } else if (cap.canDropToGround) {
        this.summary.textContent = '1 object';
        this.summary.dataset.state = 'partial';
      } else {
        this.summary.textContent = '2+ objects';
        this.summary.dataset.state = 'disabled';
      }
    }

    if (this.interactiveBtn) {
      this.interactiveBtn.disabled = !cap.canAlign;
      this.interactiveBtn.setAttribute('aria-pressed', String(alignActive));
      if (this.interactiveLabel) {
        this.interactiveLabel.textContent = alignActive ? 'Exit Interactive Align' : 'Interactive Align';
      } else {
        this.interactiveBtn.textContent = alignActive ? 'Exit Interactive Align' : 'Interactive Align';
      }
      this.interactiveBtn.title = cap.canAlign
        ? (alignActive ? 'Exit viewport alignment handles (Esc)' : 'Show interactive 3D alignment handles in the viewport')
        : (cap.alignReason?.hint ?? 'Select 2+ objects to align');
    }

    if (this.referenceSelect) {
      this.referenceSelect.disabled = !cap.canAlign;
      this.referenceSelect.value = cap.referenceMode;
    }

    if (this.activeRefBadge) {
      const showActive = cap.referenceMode === 'active' && !!cap.activeObject;
      this.activeRefBadge.hidden = !showActive;
      if (showActive) {
        this.activeRefBadge.textContent = `Anchor: ${cap.activeObject.name}`;
      }
    }

    for (const { btn } of this.alignButtons) {
      btn.disabled = !cap.canAlign;
    }

    for (const { btn } of this.distributeCenterButtons) {
      btn.disabled = !cap.canDistribute;
    }
    for (const { btn } of this.distributeGapButtons) {
      btn.disabled = !cap.canDistribute;
    }

    if (this.spacingInput) {
      this.spacingInput.disabled = !cap.canCustomSpace;
    }
    if (this.spacingAxisSelect) {
      this.spacingAxisSelect.disabled = !cap.canCustomSpace;
      this.spacingAxisSelect.value = this.getSpacingAxis();
    }
    if (this.spacingPreviewBtn) {
      this.spacingPreviewBtn.disabled = !cap.canCustomSpace;
      this.spacingPreviewBtn.setAttribute('aria-pressed', String(spacingPreviewing));
      this.spacingPreviewBtn.textContent = spacingPreviewing ? 'Hide' : 'Preview';
    }
    if (this.spacingApplyBtn) {
      this.spacingApplyBtn.disabled = !cap.canCustomSpace;
    }

    if (this.dropGroundBtn) {
      this.dropGroundBtn.disabled = !cap.canDropToGround;
      this.dropGroundBtn.title = cap.canDropToGround
        ? 'Drop each selected object until its lowest point touches Y = 0'
        : (cap.groundReason?.hint ?? 'Select an object to drop to ground');
    }

    this._renderStatus(cap);
  };

  dispose() {
    this.feedbackMessage = '';
  }
}
