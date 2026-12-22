import {
  MAX_RECENT_COLORS,
  PRESET_COLORS,
  hexToHsv,
  hsvToHex,
  normalizeHex
} from './AppearanceService.js';

function isStrictSixDigitHex(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  return /^[0-9a-fA-F]{6}$/.test(raw);
}

export class AppearanceUI {
  constructor(editor) {
    this.editor = editor;
    this.pickerOpen = false;
    this.svDragging = false;
    this.svPointerId = null;
    this.hsv = { h: 152, s: 1, v: 1 };
    this.presetButtons = [];
    this.recentButtons = [];
    this.lastRecentSignature = '';
    this.hexEditing = false;
  }

  bind() {
    this.panel = document.getElementById('appearance-panel');
    this.controls = document.getElementById('appearance-controls');
    this.summary = document.getElementById('appearance-summary');
    this.swatchButton = document.getElementById('appearance-swatch');
    this.swatchChip = document.getElementById('appearance-swatch-chip');
    this.hexInput = document.getElementById('appearance-hex');
    this.resetButton = document.getElementById('appearance-reset');
    this.picker = document.getElementById('appearance-picker');
    this.svPad = document.getElementById('appearance-sv-pad');
    this.svThumb = document.getElementById('appearance-sv-thumb');
    this.hueSlider = document.getElementById('appearance-hue');
    this.cancelButton = document.getElementById('appearance-cancel');
    this.applyButton = document.getElementById('appearance-apply');
    this.presetsContainer = document.getElementById('appearance-presets');
    this.recentContainer = document.getElementById('appearance-recent');
    this.statusEl = document.getElementById('appearance-status');

    if (!this.panel || !this.controls) return;

    this.renderPresets();
    this.renderRecent();

    const notifyGuide = () => {
      this.editor.ui.guide?.activateAppearance?.();
    };
    this.editor.listen(this.panel, 'pointerdown', notifyGuide);
    this.editor.listen(this.panel, 'focusin', notifyGuide);

    if (this.swatchButton) {
      this.editor.listen(this.swatchButton, 'click', () => {
        notifyGuide();
        if (!this.editor.appearance.canEdit()) return;
        if (this.pickerOpen) {
          this.closePicker({ commit: true });
        } else {
          this.openPicker();
        }
      });
    }

    if (this.hexInput) {
      this.editor.listen(this.hexInput, 'focus', () => {
        notifyGuide();
        this.hexEditing = true;
      });

      this.editor.listen(this.hexInput, 'input', () => {
        if (!this.editor.appearance.canEdit()) return;
        const raw = this.hexInput.value;
        if (!raw.trim()) {
          this.hexInput.setAttribute('aria-invalid', 'false');
          return;
        }
        if (isStrictSixDigitHex(raw)) {
          const hex = normalizeHex(raw);
          this.hexInput.setAttribute('aria-invalid', 'false');
          this.hsv = hexToHsv(hex);
          this.syncPickerControls();
          this.editor.appearance.previewColor(hex);
        } else {
          const validPartial = /^#?[0-9a-fA-F]{0,6}$/.test(raw.trim());
          this.hexInput.setAttribute('aria-invalid', String(!validPartial));
        }
      });

      this.editor.listen(this.hexInput, 'keydown', event => {
        if (event.key === 'Enter' || event.code === 'Enter') {
          event.preventDefault();
          this.commitHexInput();
          this.hexInput.blur?.();
        } else if (event.key === 'Escape' || event.code === 'Escape') {
          event.preventDefault();
          event.stopPropagation?.();
          this.hexEditing = false;
          this.hexInput.setAttribute('aria-invalid', 'false');
          this.editor.appearance.cancelPreview();
          this.update();
          this.hexInput.blur?.();
        }
      });

      this.editor.listen(this.hexInput, 'blur', () => {
        if (!this.hexEditing) return;
        this.hexEditing = false;
        this.commitHexInput();
      });
    }

    if (this.resetButton) {
      this.editor.listen(this.resetButton, 'click', () => {
        notifyGuide();
        if (!this.editor.appearance.canEdit()) return;
        this.pickerOpen = false;
        this.syncPickerVisibility();
        this.editor.appearance.resetToDefault();
      });
    }

    if (this.svPad) {
      const updateFromPointer = event => {
        const rect = this.svPad.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const s = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
        const v = Math.max(0, Math.min(1, 1 - (event.clientY - rect.top) / rect.height));
        this.hsv = { h: this.hsv.h, s, v };
        const hex = hsvToHex(this.hsv.h, this.hsv.s, this.hsv.v);
        this.syncPickerControls();
        this.editor.appearance.previewColor(hex);
      };

      this.editor.listen(this.svPad, 'pointerdown', event => {
        if (!this.editor.appearance.canEdit()) return;
        if (event.button !== undefined && event.button !== 0) return;
        event.preventDefault?.();
        this.svDragging = true;
        this.svPointerId = event.pointerId ?? 0;
        this.svPad.setPointerCapture?.(this.svPointerId);
        this.svPad.focus?.();
        this.editor.appearance.beginPreview();
        updateFromPointer(event);
      });

      this.editor.listen(this.svPad, 'pointermove', event => {
        if (!this.svDragging) return;
        if (this.svPointerId !== null && event.pointerId !== undefined && event.pointerId !== this.svPointerId) return;
        updateFromPointer(event);
      });

      const endSvDrag = event => {
        if (!this.svDragging) return;
        if (this.svPointerId !== null && event?.pointerId !== undefined && event.pointerId !== this.svPointerId) return;
        this.svDragging = false;
        if (this.svPointerId !== null && this.svPad.hasPointerCapture?.(this.svPointerId)) {
          this.svPad.releasePointerCapture?.(this.svPointerId);
        }
        this.svPointerId = null;
      };

      this.editor.listen(this.svPad, 'pointerup', endSvDrag);
      this.editor.listen(this.svPad, 'pointercancel', endSvDrag);
      this.editor.listen(this.svPad, 'lostpointercapture', endSvDrag);

      this.editor.listen(this.svPad, 'keydown', event => {
        if (!this.editor.appearance.canEdit()) return;
        const step = event.shiftKey ? 0.01 : 0.05;
        let dx = 0;
        let dy = 0;
        if (event.key === 'ArrowLeft') dx = -step;
        else if (event.key === 'ArrowRight') dx = step;
        else if (event.key === 'ArrowUp') dy = step;
        else if (event.key === 'ArrowDown') dy = -step;
        else return;

        event.preventDefault?.();
        this.hsv = {
          h: this.hsv.h,
          s: Math.max(0, Math.min(1, this.hsv.s + dx)),
          v: Math.max(0, Math.min(1, this.hsv.v + dy))
        };
        const hex = hsvToHex(this.hsv.h, this.hsv.s, this.hsv.v);
        this.syncPickerControls();
        this.editor.appearance.previewColor(hex);
      });
    }

    if (this.hueSlider) {
      this.editor.listen(this.hueSlider, 'input', () => {
        if (!this.editor.appearance.canEdit()) return;
        const h = Number(this.hueSlider.value);
        if (!Number.isFinite(h)) return;
        this.hsv = { h: Math.max(0, Math.min(360, h)), s: this.hsv.s, v: this.hsv.v };
        const hex = hsvToHex(this.hsv.h, this.hsv.s, this.hsv.v);
        this.syncPickerControls();
        this.editor.appearance.previewColor(hex);
      });
    }

    if (this.applyButton) {
      this.editor.listen(this.applyButton, 'click', () => {
        this.closePicker({ commit: true });
      });
    }

    if (this.cancelButton) {
      this.editor.listen(this.cancelButton, 'click', () => {
        this.closePicker({ commit: false });
      });
    }

    this.editor.listen(window, 'keydown', event => {
      if ((event.key === 'Escape' || event.code === 'Escape') && (this.pickerOpen || this.editor.appearance.transaction)) {
        event.preventDefault?.();
        this.closePicker({ commit: false });
      }
    });

    this.editor.listen(window, 'pointerdown', event => {
      if (!this.pickerOpen) return;
      const inside = event?.target?.closest?.('#appearance-panel') ||
        (event?.target && this.panel.contains?.(event.target));
      if (!inside) {
        this.closePicker({ commit: true });
      }
    });

    this.update();
  }

  commitHexInput() {
    if (!this.hexInput) return;
    const raw = this.hexInput.value;
    const hex = normalizeHex(raw);
    this.hexInput.setAttribute('aria-invalid', 'false');
    if (!hex) {
      this.editor.appearance.cancelPreview();
      this.update();
      return;
    }
    this.hsv = hexToHsv(hex);
    this.syncPickerControls();
    this.editor.appearance.commitPreview(hex);
  }

  openPicker() {
    if (!this.editor.appearance.canEdit()) return;
    const state = this.editor.appearance.getSelectionState();
    const seedHex = state.color ?? state.defaultColor;
    this.hsv = hexToHsv(seedHex);
    this.pickerOpen = true;
    this.editor.appearance.beginPreview();
    this.syncPickerVisibility();
    this.syncPickerControls();
    this.editor.ui.guide?.position?.();
  }

  closePicker({ commit = true } = {}) {
    this.svDragging = false;
    this.svPointerId = null;
    const wasOpen = this.pickerOpen;
    this.pickerOpen = false;
    this.syncPickerVisibility();

    if (this.editor.appearance.transaction) {
      if (commit) this.editor.appearance.commitPreview();
      else this.editor.appearance.cancelPreview();
    } else if (wasOpen) {
      this.update();
    }
    this.editor.ui.guide?.position?.();
  }

  syncPickerVisibility() {
    if (this.picker) this.picker.hidden = !this.pickerOpen;
    if (this.swatchButton) {
      this.swatchButton.setAttribute('aria-expanded', String(this.pickerOpen));
    }
  }

  syncPickerControls() {
    const hueHex = hsvToHex(this.hsv.h, 1, 1);
    const activeHex = hsvToHex(this.hsv.h, this.hsv.s, this.hsv.v);

    if (this.svPad) {
      this.svPad.style.setProperty('--picker-hue', hueHex);
      this.svPad.setAttribute('aria-valuenow', String(Math.round(this.hsv.v * 100)));
      this.svPad.setAttribute('aria-valuetext', activeHex);
    }
    if (this.svThumb) {
      this.svThumb.style.left = `${(this.hsv.s * 100).toFixed(2)}%`;
      this.svThumb.style.top = `${((1 - this.hsv.v) * 100).toFixed(2)}%`;
      this.svThumb.style.setProperty('--swatch-color', activeHex);
    }
    if (this.hueSlider) {
      this.hueSlider.value = String(Math.round(this.hsv.h));
    }
  }

  renderPresets() {
    if (!this.presetsContainer) return;
    this.presetsContainer.replaceChildren();
    this.presetButtons = [];

    for (const preset of PRESET_COLORS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'color-swatch';
      button.dataset.color = preset.hex;
      button.title = `${preset.name} (${preset.hex})`;
      button.setAttribute('aria-label', `${preset.name} ${preset.hex}`);
      button.setAttribute('aria-pressed', 'false');
      button.style.setProperty('--swatch-color', preset.hex);
      button.style.backgroundColor = preset.hex;

      this.editor.listen(button, 'click', () => {
        this.editor.ui.guide?.activateAppearance?.();
        if (!this.editor.appearance.canEdit()) return;
        this.pickerOpen = false;
        this.syncPickerVisibility();
        this.hsv = hexToHsv(preset.hex);
        this.editor.appearance.applyColor(preset.hex);
      });

      this.presetsContainer.appendChild(button);
      this.presetButtons.push(button);
    }
  }

  renderRecent() {
    if (!this.recentContainer) return;
    const recent = this.editor.appearance.getRecentColors();
    const signature = recent.join(',');
    if (signature === this.lastRecentSignature && this.recentContainer.children.length > 0) {
      return;
    }
    this.lastRecentSignature = signature;
    this.recentContainer.replaceChildren();
    this.recentButtons = [];

    for (const hex of recent) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'color-swatch recent-swatch';
      button.dataset.color = hex;
      button.title = `Recent color ${hex}`;
      button.setAttribute('aria-label', `Recent color ${hex}`);
      button.setAttribute('aria-pressed', 'false');
      button.style.setProperty('--swatch-color', hex);
      button.style.backgroundColor = hex;

      this.editor.listen(button, 'click', () => {
        this.editor.ui.guide?.activateAppearance?.();
        if (!this.editor.appearance.canEdit()) return;
        this.pickerOpen = false;
        this.syncPickerVisibility();
        this.hsv = hexToHsv(hex);
        this.editor.appearance.applyColor(hex);
      });

      this.recentContainer.appendChild(button);
      this.recentButtons.push(button);
    }

    for (let i = recent.length; i < MAX_RECENT_COLORS; i++) {
      const empty = document.createElement('span');
      empty.className = 'color-swatch-empty';
      empty.setAttribute('aria-hidden', 'true');
      this.recentContainer.appendChild(empty);
    }
  }

  update = ({ fromPreview = false } = {}) => {
    if (!this.panel || !this.editor.appearance) return;
    const state = this.editor.appearance.getSelectionState();

    if (!state.enabled && this.pickerOpen) {
      this.pickerOpen = false;
      this.svDragging = false;
      this.svPointerId = null;
      this.syncPickerVisibility();
    }

    this.renderRecent();

    // Summary badge
    if (this.summary) {
      if (!state.enabled && state.disabledReason) {
        this.summary.textContent = state.disabledReason.label;
        this.summary.dataset.state = 'disabled';
      } else if (state.status === 'mixed') {
        this.summary.textContent = 'Mixed';
        this.summary.dataset.state = 'mixed';
      } else if (state.status === 'single') {
        this.summary.textContent = state.color;
        this.summary.dataset.state = 'single';
        this.summary.style?.setProperty('--current-color', state.color);
      } else {
        this.summary.textContent = 'No selection';
        this.summary.dataset.state = 'disabled';
      }
    }

    // Swatch button & preview chip
    if (this.swatchButton) {
      this.swatchButton.disabled = !state.enabled;
      this.swatchButton.dataset.state = state.status;
      this.swatchButton.title = !state.enabled
        ? (state.disabledReason?.hint ?? 'Color editing unavailable')
        : state.status === 'mixed'
          ? 'Mixed colors — click to pick a shared color'
          : `Color ${state.color} — click to open color picker`;
    }
    if (this.swatchChip) {
      this.swatchChip.dataset.state = state.status;
      if (state.status === 'single' && state.color) {
        this.swatchChip.style.setProperty('--swatch-color', state.color);
        this.swatchChip.style.backgroundColor = state.color;
      } else {
        this.swatchChip.style.setProperty('--swatch-color', 'transparent');
        this.swatchChip.style.backgroundColor = '';
      }
    }

    // Hex input
    if (this.hexInput) {
      this.hexInput.disabled = !state.enabled;
      if (!this.hexEditing) {
        this.hexInput.setAttribute('aria-invalid', 'false');
        if (state.status === 'single' && state.color) {
          this.hexInput.value = state.color;
          this.hexInput.placeholder = state.defaultColor;
        } else if (state.status === 'mixed') {
          this.hexInput.value = '';
          this.hexInput.placeholder = 'Mixed';
        } else {
          this.hexInput.value = '';
          this.hexInput.placeholder = state.defaultColor;
        }
      }
    }

    // Reset button
    if (this.resetButton) {
      this.resetButton.disabled = !state.enabled;
      this.resetButton.dataset.isDefault = String(state.isDefault);
    }

    // Inline picker controls
    if (this.hueSlider) this.hueSlider.disabled = !state.enabled;
    if (this.applyButton) this.applyButton.disabled = !state.enabled;
    if (this.cancelButton) this.cancelButton.disabled = !state.enabled;
    if (this.svPad) {
      this.svPad.setAttribute('aria-disabled', String(!state.enabled));
      this.svPad.tabIndex = state.enabled ? 0 : -1;
    }

    if (!fromPreview && state.status === 'single' && state.color && !this.svDragging) {
      const next = hexToHsv(state.color);
      // Preserve hue when saturated value is achromatic so hue slider stays steady.
      this.hsv = next.s <= 1e-4 ? { h: this.hsv.h, s: next.s, v: next.v } : next;
      if (this.pickerOpen) this.syncPickerControls();
    }

    // Preset & Recent swatches
    for (const button of [...this.presetButtons, ...this.recentButtons]) {
      button.disabled = !state.enabled;
      const active = state.status === 'single' && button.dataset.color === state.color;
      button.setAttribute('aria-pressed', String(active));
    }

    // Status hint
    if (this.statusEl) {
      let message = '';
      if (!state.enabled && state.disabledReason && state.disabledReason.code !== 'no-selection') {
        message = state.disabledReason.hint;
      } else if (state.enabled && state.status === 'mixed') {
        message = state.skippedCount > 0
          ? 'Mixed colors selected. Locked or hidden items keep their color.'
          : 'Mixed colors selected. Pick a color to apply to all.';
      } else if (state.enabled && state.skippedCount > 0) {
        message = 'Locked or hidden items in this group keep their color.';
      }
      this.statusEl.textContent = message;
      this.statusEl.hidden = !message;
    }
  };
}
