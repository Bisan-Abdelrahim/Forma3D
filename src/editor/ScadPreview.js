import { requestPreviewPayload, validateMeshResponse } from './CadPreview.js';
import { geometryDigest, ScadDesignService } from './ScadDesignService.js';

const MAX_SOURCE_BYTES = 64 * 1024;

export class ScadPreview {
  constructor(editor, url) {
    this.editor = editor;
    this.url = url;
    this.busy = false;
    this.designs = new ScadDesignService(editor);
  }

  bind() {
    this.source = document.querySelector('#scad-source');
    this.file = document.querySelector('#scad-file');
    this.button = document.querySelector('#scad-generate');
    this.status = document.querySelector('#scad-status');
    this.manifest = document.querySelector('#scad-manifest');
    this.controls = document.querySelector('#scad-design-controls');
    this.linkStatus = document.querySelector('#scad-link-status');
    this.parameters = document.querySelector('#scad-parameters');
    this.replaceEdits = document.querySelector('#scad-replace-edits');
    this.applyButton = document.querySelector('#scad-apply');
    this.detachButton = document.querySelector('#scad-detach');
    this.exportFile = document.querySelector('#scad-export-file');
    this.downloadButton = document.querySelector('#scad-download');
    if (!this.button) return;

    this.editor.listen(this.file, 'change', this.loadFile);
    this.editor.listen(this.button, 'click', this.generate);
    this.editor.listen(this.applyButton, 'click', this.regenerate);
    this.editor.listen(this.detachButton, 'click', this.detach);
    this.editor.listen(this.downloadButton, 'click', this.download);
    this.refreshDesign();
    this.updateControls();
  }

  updateControls() {
    this.button.disabled = this.busy || Boolean(this.editor.readOnly);
    this.source.disabled = this.file.disabled = this.manifest.disabled = this.button.disabled;
    this.detachButton.disabled = this.replaceEdits.disabled = this.button.disabled;
    this.applyButton.disabled = this.button.disabled || !this.activeDesign;
    for (const { input } of this.parameterInputs ?? []) input.disabled = this.button.disabled;
  }

  refreshDesign() {
    if (!this.controls) return;
    const entry = this.designs.selectedDesign();
    this.controls.hidden = !entry;
    if (entry !== this.activeDesign) {
      this.activeDesign = entry;
      this.parameterInputs = [];
      this.replaceEdits.checked = false;
      this.parameters.replaceChildren();
      this.exportFile.replaceChildren();
      if (entry) this.showDesignControls(entry.design);
      this.updateControls();
    }
    if (!entry) return;
    const selected = this.editor.state.selectedObject;
    const link = entry.links.find(item => item.objectId === selected.userData.editorId);
    const modified = geometryDigest(selected.geometry) !== link.geometryDigest;
    const size = ['x', 'y', 'z'].map(axis => Number(link.geometry.dimensions_mm[axis].toPrecision(5))).join(' × ');
    this.linkStatus.textContent =
      `${entry.design.name} · version ${entry.design.version} · ${modified ? 'Manually modified mesh' : 'Source-linked mesh'} · Source size ${size} mm`;
  }

  showDesignControls(design) {
    for (const parameter of design.parameters) {
      const label = document.createElement('label');
      label.textContent = parameter.unit ? `${parameter.name} (${parameter.unit})` : parameter.name;
      const input = document.createElement('input');
      if (parameter.type === 'boolean') {
        input.type = 'checkbox';
        input.checked = parameter.value;
      } else if (parameter.type === 'number') {
        input.type = 'number';
        input.step = 'any';
        if (parameter.min !== undefined) input.min = parameter.min;
        if (parameter.max !== undefined) input.max = parameter.max;
        input.value = parameter.value;
      } else {
        input.type = 'text';
        input.maxLength = parameter.type === 'number[]' ? 768 : 512;
        input.value = parameter.type === 'number[]' ? JSON.stringify(parameter.value) : parameter.value;
      }
      label.appendChild(input);
      this.parameters.appendChild(label);
      this.parameterInputs.push({ parameter, input });
    }
    const option = (value, label) => {
      const item = document.createElement('option');
      item.value = value;
      item.textContent = label;
      this.exportFile.appendChild(item);
    };
    option('manifest', 'Full design (.json)');
    if (design.source) option('shared', 'Shared source (.scad)');
    for (const component of design.components) {
      if (component.source) option(`component:${component.id}`, `${component.name} (.scad)`);
    }
  }

  detach = () => {
    if (this.busy || !this.activeDesign || this.editor.workflow.busy()) return;
    const entry = this.activeDesign;
    this.designs.detach(entry);
    this.status.textContent = 'Design detached. Existing meshes were kept.';
  };

  download = () => {
    const design = this.activeDesign?.design;
    if (!design) return;
    const file = this.exportFile.value;
    const name = design.name.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || 'design';
    let content;
    let filename;
    if (file === 'shared') {
      content = design.source;
      filename = `${name}.scad`;
    } else if (file.startsWith('component:')) {
      const component = design.components.find(item => item.id === file.slice(10));
      content = component?.source;
      filename = `${component?.id}.scad`;
    } else {
      content = JSON.stringify(design, null, 2);
      filename = `${name}.json`;
    }
    if (typeof content !== 'string') return;
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  regenerate = async () => {
    if (this.busy || !this.activeDesign || this.editor.disposed || this.editor.readOnly) return;
    const entry = this.activeDesign;
    try {
      const expected = this.designs.regenerationState(entry, this.replaceEdits.checked);
      const overrides = Object.fromEntries(this.parameterInputs.map(({ parameter, input }) => {
        let value = input.value;
        if (parameter.type === 'number') {
          if (!String(value).trim() || !Number.isFinite(Number(value))) {
            throw new Error(`Enter a number for ${parameter.name}.`);
          }
          value = Number(value);
        } else if (parameter.type === 'boolean') {
          value = input.checked;
        } else if (parameter.type === 'number[]') {
          try {
            value = JSON.parse(value);
          } catch {
            throw new Error(`Enter a JSON numeric array for ${parameter.name}.`);
          }
        }
        return [parameter.id, value];
      }));
      this.replaceEdits.checked = false;
      await this.preview({ design: { ...entry.design, version: entry.design.version + 1 }, overrides }, entry, expected);
    } catch (error) {
      this.status.textContent = `OpenSCAD preview failed: ${error.message}`;
    }
  };

  loadFile = async () => {
    const file = this.file.files?.[0];
    if (!file || this.busy || this.editor.readOnly || this.editor.disposed) return;
    this.file.value = '';
    if (!file.name.toLowerCase().endsWith('.scad') || file.size > MAX_SOURCE_BYTES) {
      this.status.textContent = 'Choose a .scad file of at most 64 KiB.';
      return;
    }
    this.busy = true;
    this.updateControls();
    try {
      const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (this.editor.disposed) return;
      this.source.value = source;
      this.status.textContent = 'SCAD source loaded.';
    } catch {
      if (!this.editor.disposed) this.status.textContent = 'Could not read the file as UTF-8.';
    } finally {
      this.busy = false;
      if (!this.editor.disposed) this.updateControls();
    }
  };

  generate = async () => {
    const editor = this.editor;
    if (this.busy || editor.disposed || editor.readOnly) return;
    if (editor.mesh?.editMode || editor.workflow.busy()) {
      this.status.textContent = 'Finish the active edit before generating a preview.';
      return;
    }
    const source = this.source.value;
    const manifest = this.manifest.value.trim();
    if (manifest) {
      try {
        const input = JSON.parse(manifest);
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Enter a JSON design object.');
        const design = { ...input, id: crypto.randomUUID(), version: 1, source: source.trim() ? source : input.source ?? '' };
        await this.preview({ design });
      } catch (error) {
        this.status.textContent = `OpenSCAD preview failed: ${error.message}`;
      }
      return;
    }
    if (!source.trim() || new TextEncoder().encode(source).byteLength > MAX_SOURCE_BYTES) {
      this.status.textContent = 'Enter nonempty OpenSCAD source of at most 64 KiB.';
      return;
    }
    await this.preview({ source });
  };

  async preview(payload, previous, expected) {
    const editor = this.editor;
    this.busy = true;
    this.updateControls();
    this.status.textContent = 'Running OpenSCAD and validating the geometry…';
    try {
      const signal = AbortSignal.any([editor.events.signal, AbortSignal.timeout(60_000)]);
      const result = await requestPreviewPayload(
        this.url, payload, signal, 'application/json',
        () => {
          if (!editor.disposed) this.status.textContent = 'Checking the returned mesh…';
        }
      );
      if (editor.disposed) return;
      if (payload.design) {
        const entry = this.designs.apply(result, payload.design, previous, expected);
        this.status.textContent = previous ? `${entry.design.name} regenerated.`
          : `${entry.design.name} added · ${entry.links.length} components.`;
        return;
      }
      if (!Array.isArray(result?.components) || result.components.length !== 1) {
        throw new Error('The preview must contain exactly one solid.');
      }
      const mesh = validateMeshResponse(result.components[0]?.mesh);
      if (editor.readOnly || editor.mesh?.editMode || editor.workflow.busy()) {
        throw new Error('Finish the active edit before inserting the preview.');
      }
      const object = editor.objects.addCADSolid(mesh);
      if (!object) throw new Error('Could not add the preview to the scene.');
      this.status.textContent = `${object.name} added to the scene.`;
    } catch (error) {
      if (!editor.disposed) this.status.textContent = `OpenSCAD preview failed: ${error.message}`;
    } finally {
      this.busy = false;
      if (!editor.disposed) this.updateControls();
    }
  }
}
