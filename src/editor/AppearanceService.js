export const RECENT_COLORS_STORAGE_KEY = 'forma3d:appearance:recent-colors:v1';
export const MAX_RECENT_COLORS = 6;

export const PRESET_COLORS = Object.freeze([
  Object.freeze({ name: 'Coral Red', hex: '#E63946' }),
  Object.freeze({ name: 'Tangerine', hex: '#F77F00' }),
  Object.freeze({ name: 'Warm Gold', hex: '#FCBF49' }),
  Object.freeze({ name: 'Forma Mint', hex: '#00FF88' }),
  Object.freeze({ name: 'Studio Teal', hex: '#2A9D8F' }),
  Object.freeze({ name: 'Cobalt Blue', hex: '#3A86FF' }),
  Object.freeze({ name: 'Indigo', hex: '#6366F1' }),
  Object.freeze({ name: 'Violet', hex: '#9B5DE5' }),
  Object.freeze({ name: 'Rose Pink', hex: '#F15BB5' }),
  Object.freeze({ name: 'Chalk White', hex: '#F4F1EA' }),
  Object.freeze({ name: 'Cool Gray', hex: '#8D99AE' }),
  Object.freeze({ name: 'Charcoal', hex: '#2B2D42' })
]);

export function normalizeHex(value) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffff) return null;
    return `#${value.toString(16).padStart(6, '0').toUpperCase()}`;
  }
  if (value && typeof value === 'object' && typeof value.getHex === 'function') {
    return normalizeHex(value.getHex());
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    const expanded = raw.split('').map(ch => ch + ch).join('');
    return `#${expanded.toUpperCase()}`;
  }
  return null;
}

export function hexToInt(value) {
  const hex = normalizeHex(value);
  return hex ? Number.parseInt(hex.slice(1), 16) : null;
}

export function hexToHsv(value) {
  const int = hexToInt(value);
  if (int === null) return { h: 152, s: 1, v: 1 };
  const r = ((int >> 16) & 255) / 255;
  const g = ((int >> 8) & 255) / 255;
  const b = (int & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  let h = 0;
  if (delta > 1e-8) {
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  if (h < 0) h += 360;

  const s = max <= 1e-8 ? 0 : delta / max;
  return { h, s, v: max };
}

export function hsvToHex(h, s, v) {
  const hue = ((Number.isFinite(h) ? h : 0) % 360 + 360) % 360;
  const sat = Math.max(0, Math.min(1, Number.isFinite(s) ? s : 0));
  const val = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;

  let r = 0, g = 0, b = 0;
  if (hue < 60) { r = c; g = x; b = 0; }
  else if (hue < 120) { r = x; g = c; b = 0; }
  else if (hue < 180) { r = 0; g = c; b = x; }
  else if (hue < 240) { r = 0; g = x; b = c; }
  else if (hue < 300) { r = x; g = 0; b = c; }
  else { r = c; g = 0; b = x; }

  const toByte = n => Math.max(0, Math.min(255, Math.round((n + m) * 255)));
  const int = (toByte(r) << 16) | (toByte(g) << 8) | toByte(b);
  return normalizeHex(int);
}

function readStoredRecentColors(storage) {
  try {
    const raw = storage?.getItem?.(RECENT_COLORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique = [];
    for (const item of parsed) {
      const hex = normalizeHex(item);
      if (hex && !unique.includes(hex)) unique.push(hex);
      if (unique.length >= MAX_RECENT_COLORS) break;
    }
    return unique;
  } catch {
    return [];
  }
}

export class AppearanceService {
  constructor(editor, { storage } = {}) {
    this.editor = editor;
    this.transaction = null;
    try {
      this.storage = storage === undefined ? globalThis.window?.localStorage ?? null : storage;
    } catch {
      this.storage = null;
    }
    this.recentColors = readStoredRecentColors(this.storage);
  }

  getDefaultColorHex() {
    return normalizeHex(this.editor.state?.originalColor ?? 0x00ff88) ?? '#00FF88';
  }

  getRecentColors() {
    return [...this.recentColors];
  }

  addRecentColor(value) {
    const hex = normalizeHex(value);
    if (!hex) return false;
    this.recentColors = [hex, ...this.recentColors.filter(item => item !== hex)].slice(0, MAX_RECENT_COLORS);
    try {
      this.storage?.setItem?.(RECENT_COLORS_STORAGE_KEY, JSON.stringify(this.recentColors));
    } catch {
      // Keep session-only recent colors when storage is restricted.
    }
    return true;
  }

  isMaterialColorable(material) {
    return !!(
      material &&
      material.color &&
      typeof material.color.setHex === 'function' &&
      typeof material.color.getHex === 'function'
    );
  }

  meshMaterials(mesh) {
    return [mesh?.material].flat().filter(material => this.isMaterialColorable(material));
  }

  collectMeshesFrom(targets, { editableOnly = true } = {}) {
    const e = this.editor;
    const eligible = new Set();
    let skippedCount = 0;

    const visit = object => {
      if (!object) return;
      if (object.isGroup) {
        for (const child of object.children) visit(child);
        return;
      }
      if (!object.isMesh) return;
      if (!this.meshMaterials(object).length) return;
      const isEditable = !e.workflow || e.workflow.editable(object);
      if (editableOnly) {
        if (isEditable) eligible.add(object);
        else skippedCount++;
      } else {
        const isVisible = !e.workflow || e.workflow.visible(object);
        if (isVisible) eligible.add(object);
      }
    };

    for (const target of targets ?? []) visit(target);
    return { meshes: [...eligible], skippedCount };
  }

  getEligibleMeshes(targets = this.editor.state?.selectedObjects ?? []) {
    return this.collectMeshesFrom(targets, { editableOnly: true }).meshes;
  }

  getDisabledReason() {
    const e = this.editor;
    if (e.readOnly) {
      return { code: 'readonly', label: 'Read-only', hint: 'This project is read-only.' };
    }
    if (e.mesh?.editMode) {
      return { code: 'edit-mode', label: 'Object Mode only', hint: 'Switch to Object Mode to customize object colors.' };
    }
    if (e.sketch?.sketchMode || e.sketch?.planeSelectionMode || e.sketch?.modelingSession) {
      return { code: 'sketch-mode', label: 'Unavailable', hint: 'Finish sketching to customize object colors.' };
    }
    if (e.viewport?.transformControls?.dragging || !!e.modifiers?.transaction) {
      return { code: 'busy', label: 'Busy', hint: 'Finish the active modeling operation first.' };
    }
    if (e.ai?.aiBusy || e.cadPreview?.busy) {
      return { code: 'busy', label: 'Busy', hint: 'Wait for the current operation to finish.' };
    }
    const selected = e.state?.selectedObjects ?? [];
    if (!selected.length) {
      return { code: 'no-selection', label: 'No selection', hint: 'Select an object to customize its color.' };
    }
    const { meshes } = this.collectMeshesFrom(selected, { editableOnly: true });
    if (!meshes.length) {
      return { code: 'ineligible', label: 'Locked', hint: 'Selected objects are hidden or locked.' };
    }
    return null;
  }

  canEdit() {
    return this.getDisabledReason() === null;
  }

  getSelectionState() {
    const selected = this.editor.state?.selectedObjects ?? [];
    const disabledReason = this.getDisabledReason();
    const enabled = disabledReason === null;
    const { meshes: eligibleMeshes, skippedCount } = this.collectMeshesFrom(selected, { editableOnly: true });
    const inspectedMeshes = eligibleMeshes.length
      ? eligibleMeshes
      : this.collectMeshesFrom(selected, { editableOnly: false }).meshes;

    const uniqueColors = [];
    for (const mesh of inspectedMeshes) {
      for (const material of this.meshMaterials(mesh)) {
        const hex = normalizeHex(material.color.getHex());
        if (hex && !uniqueColors.includes(hex)) uniqueColors.push(hex);
      }
    }

    const defaultColor = this.getDefaultColorHex();
    const status = uniqueColors.length === 0
      ? 'none'
      : uniqueColors.length === 1
        ? 'single'
        : 'mixed';
    const color = status === 'single' ? uniqueColors[0] : null;

    return {
      enabled,
      disabledReason,
      eligibleMeshes,
      skippedCount,
      status,
      color,
      colors: uniqueColors,
      isDefault: status === 'single' && color === defaultColor,
      defaultColor,
      previewing: !!this.transaction
    };
  }

  ensureIndependentMaterials(entries) {
    const materialUsage = new Map();
    for (const object of this.editor.state?.objects ?? []) {
      if (!object?.isMesh) continue;
      const seenOnObject = new Set();
      for (const material of [object.material].flat()) {
        if (!material || seenOnObject.has(material)) continue;
        seenOnObject.add(material);
        materialUsage.set(material, (materialUsage.get(material) ?? 0) + 1);
      }
    }

    const viewDefaults = this.editor.views?.materialDefaults;

    for (const entry of entries) {
      const rawMaterials = [entry.mesh.material].flat();
      let replaced = false;
      const cloneMap = new Map();

      const nextMaterials = rawMaterials.map(material => {
        if (!this.isMaterialColorable(material)) return material;
        const count = materialUsage.get(material) ?? 0;
        if (count <= 1) return material;

        replaced = true;
        if (!cloneMap.has(material)) {
          const cloned = material.clone();
          cloned.uuid = crypto.randomUUID();
          if (viewDefaults?.has(material)) {
            viewDefaults.set(cloned, { ...viewDefaults.get(material) });
          }
          cloneMap.set(material, cloned);
          entry.clonedMaterials.push(cloned);
          materialUsage.set(material, count - 1);
          materialUsage.set(cloned, 1);
        }
        return cloneMap.get(material);
      });

      if (replaced) {
        entry.mesh.material = entry.originalWasArray ? nextMaterials : nextMaterials[0];
      }
    }
  }

  beginPreview() {
    if (!this.canEdit()) return false;
    if (this.transaction) return true;

    const targets = this.getEligibleMeshes();
    if (!targets.length) return false;

    const before = this.editor.history.takeSnapshot();
    const entries = targets.map(mesh => {
      const list = [mesh.material].flat();
      return {
        mesh,
        originalMaterial: mesh.material,
        originalWasArray: Array.isArray(mesh.material),
        clonedMaterials: [],
        initialColors: list.map(material =>
          this.isMaterialColorable(material) ? material.color.clone() : null
        )
      };
    });

    this.ensureIndependentMaterials(entries);
    this.transaction = { before, entries, lastAppliedHex: null };
    return true;
  }

  previewColor(value) {
    const hex = normalizeHex(value);
    if (!hex) return false;
    if (!this.transaction && !this.beginPreview()) return false;

    const int = hexToInt(hex);
    for (const entry of this.transaction.entries) {
      for (const material of this.meshMaterials(entry.mesh)) {
        material.color.setHex(int);
        material.needsUpdate = true;
      }
    }

    this.transaction.lastAppliedHex = hex;
    this.editor.selection?.syncHighlightColors?.();
    this.editor.appearanceUI?.update?.({ fromPreview: true });
    return true;
  }

  hasTransactionChanged(tx) {
    for (const entry of tx.entries) {
      const current = [entry.mesh.material].flat();
      for (let i = 0; i < entry.initialColors.length; i++) {
        const before = entry.initialColors[i];
        const mat = current[i];
        if (before && this.isMaterialColorable(mat) && mat.color.getHex() !== before.getHex()) {
          return true;
        }
      }
    }
    return false;
  }

  restoreEntries(entries) {
    for (const entry of entries) {
      if (entry.clonedMaterials.length) {
        entry.mesh.material = entry.originalMaterial;
        for (const cloned of entry.clonedMaterials) cloned.dispose();
        entry.clonedMaterials.length = 0;
      }
      const list = [entry.mesh.material].flat();
      for (let i = 0; i < entry.initialColors.length; i++) {
        const saved = entry.initialColors[i];
        const material = list[i];
        if (saved && this.isMaterialColorable(material)) {
          material.color.copy(saved);
          material.needsUpdate = true;
        }
      }
    }
  }

  commitPreview(value = null, { recordRecent = true } = {}) {
    if (value !== null) {
      const hex = normalizeHex(value);
      if (!hex) {
        if (this.transaction) this.cancelPreview();
        return false;
      }
      if (!this.transaction && !this.beginPreview()) return false;
      this.previewColor(hex);
    }

    const tx = this.transaction;
    if (!tx) return false;
    this.transaction = null;

    if (!this.hasTransactionChanged(tx)) {
      this.restoreEntries(tx.entries);
      this.editor.selection?.syncHighlightColors?.();
      this.editor.appearanceUI?.update?.();
      return false;
    }

    this.editor.history.recordAction(tx.before);
    if (recordRecent && tx.lastAppliedHex) {
      this.addRecentColor(tx.lastAppliedHex);
    }
    this.editor.selection?.syncHighlightColors?.();
    this.editor.appearanceUI?.update?.();
    return true;
  }

  cancelPreview() {
    const tx = this.transaction;
    if (!tx) return false;
    this.transaction = null;

    this.restoreEntries(tx.entries);
    this.editor.selection?.syncHighlightColors?.();
    this.editor.appearanceUI?.update?.();
    return true;
  }

  applyColor(value, { recordRecent = true } = {}) {
    const hex = normalizeHex(value);
    if (!hex) return false;
    if (!this.transaction && !this.beginPreview()) return false;
    this.previewColor(hex);
    return this.commitPreview(null, { recordRecent });
  }

  resetToDefault() {
    return this.applyColor(this.getDefaultColorHex(), { recordRecent: false });
  }

  dispose() {
    if (this.transaction) this.cancelPreview();
  }
}
