import { requestPreviewPayload, validateMeshResponse } from './CadPreview.js';

const MAX_SOURCE_BYTES = 64 * 1024;

export class ScadPreview {
  constructor(editor, url) {
    this.editor = editor;
    this.url = url;
    this.busy = false;
  }

  bind() {
    this.source = document.querySelector('#scad-source');
    this.file = document.querySelector('#scad-file');
    this.button = document.querySelector('#scad-generate');
    this.status = document.querySelector('#scad-status');
    if (!this.button) return;

    this.editor.listen(this.file, 'change', this.loadFile);
    this.editor.listen(this.button, 'click', this.generate);
    this.updateControls();
  }

  updateControls() {
    this.button.disabled = this.busy || Boolean(this.editor.readOnly);
    this.source.disabled = this.file.disabled = this.button.disabled;
  }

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
    if (!source.trim() || new TextEncoder().encode(source).byteLength > MAX_SOURCE_BYTES) {
      this.status.textContent = 'Enter nonempty OpenSCAD source of at most 64 KiB.';
      return;
    }
    this.busy = true;
    this.updateControls();
    this.status.textContent = 'Running OpenSCAD and validating the geometry…';
    try {
      const signal = AbortSignal.any([editor.events.signal, AbortSignal.timeout(60_000)]);
      const result = await requestPreviewPayload(
        this.url, { source }, signal, 'application/json',
        () => {
          if (!editor.disposed) this.status.textContent = 'Checking the returned mesh…';
        }
      );
      if (editor.disposed) return;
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
  };
}
