
const MAX_MESH_BYTES = 16 * 1024 * 1024;

const dimensionFormat = new Intl.NumberFormat(undefined, {
  maximumSignificantDigits: 5
});

export async function requestCADMesh(url, instruction, signal) {
  return validateMeshResponse(await requestPreviewPayload(url, { instruction }, signal));
}

export async function requestPreviewPayload(url, payload, signal, contentType = 'application/vnd.forma3d.mesh+json', onValidation) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: contentType
    },
    credentials: 'omit',
    body: JSON.stringify(payload),
    signal
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);

    throw new Error(
      typeof body?.error === 'string'
        ? body.error
        : `CAD service returned HTTP ${response.status}.`
    );
  }

  onValidation?.();
  const receivedType = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();

  if (receivedType !== contentType) {
    throw new Error('CAD service returned an unexpected mesh format.');
  }

  const contentLength = Number(
    response.headers.get('content-length')
  );

  if (Number.isFinite(contentLength) && contentLength > MAX_MESH_BYTES) {
    throw new Error('CAD mesh exceeds 16 MiB.');
  }

  const text = await response.text();

  if (new TextEncoder().encode(text).byteLength > MAX_MESH_BYTES) {
    throw new Error('CAD mesh exceeds 16 MiB.');
  }

  let mesh;

  try {
    mesh = JSON.parse(text);
  } catch {
    throw new Error('CAD service returned invalid JSON.');
  }

  return mesh;
}

export function validateMeshResponse(mesh) {
  if (
    !mesh ||
    mesh.format !== 'indexed-triangular-mesh' ||
    mesh.units !== 'mm' ||
    mesh.up_axis !== 'Z'
  ) {
    throw new Error('Unsupported CAD mesh format.');
  }

  if (
    mesh.mesh_validation?.success !== true ||
    mesh.geometry?.solid_count !== 1 ||
    !Number.isFinite(mesh.geometry?.volume_mm3) ||
    mesh.geometry.volume_mm3 <= 0
  ) {
    throw new Error('CAD mesh did not pass geometry verification.');
  }

  const checks = mesh.mesh_validation.checks;

  if (
    !checks ||
    Object.values(checks).some(value => value !== true)
  ) {
    throw new Error('One or more CAD mesh validation checks failed.');
  }

  if (
    !Array.isArray(mesh.vertices) ||
    !Array.isArray(mesh.triangles) ||
    mesh.vertices.length === 0 ||
    mesh.triangles.length === 0
  ) {
    throw new Error('CAD mesh contains no geometry.');
  }

  for (const vertex of mesh.vertices) {
    if (
      !Array.isArray(vertex) ||
      vertex.length !== 3 ||
      !vertex.every(Number.isFinite)
    ) {
      throw new Error('CAD mesh contains invalid vertices.');
    }
  }

  for (const triangle of mesh.triangles) {
    if (
      !Array.isArray(triangle) ||
      triangle.length !== 3 ||
      !triangle.every(
        index =>
          Number.isInteger(index) &&
          index >= 0 &&
          index < mesh.vertices.length
      )
    ) {
      throw new Error('CAD mesh contains invalid triangle indices.');
    }
  }

  return mesh;
}

export class CadPreview {
  constructor(editor, url) {
    this.editor = editor;
    this.url = url;
    this.busy = false;
  }

  bind({ bindTrigger = false } = {}) {
    this.send = document.querySelector('#ai-send');
    this.input = document.querySelector('#ai-instruction');
    this.status = document.querySelector('#ai-status');

    this.updateButton();

    if (bindTrigger && this.send) {
      this.editor.listen(this.send, 'click', this.generate);
    }
  }

  updateButton() {
    if (this.send) {
      this.send.disabled = Boolean(
        this.busy || this.editor.readOnly || this.editor.ai?.aiBusy
      );
    }
  }

  generate = async () => {
    if (
      this.disposed ||
      this.editor.disposed ||
      this.busy
    ) return;

    if (this.editor.readOnly) {
      if (this.status) this.status.textContent = 'This project is read-only.';
      return;
    }

    if (this.editor.mesh?.editMode) {
      if (this.status) this.status.textContent = 'Exit Edit Mode before generating CAD geometry.';
      return;
    }

    if (this.editor.viewport?.transformControls?.dragging || this.editor.modifiers?.transaction) {
      if (this.status) this.status.textContent = 'Finish dragging first.';
      return;
    }

    const instruction = this.input?.value.trim() ?? '';

    if (
      !instruction ||
      Array.from(instruction).length > 2000
    ) {
      if (this.status) {
        this.status.textContent =
          'Enter an instruction of 1–2000 characters.';
      }
      return;
    }

    this.busy = true;
    this.updateButton();
    if (this.input) this.input.disabled = true;

    if (this.status) {
      this.status.textContent =
        'Generating and verifying Stage 3 CAD geometry...';
    }

    const companion = this.editor.companion;
    const token = companion?.beginGeneration();
    // Early returns during navigation dispose this request without a result.
    let outcome = 'cancelled';
    try {
      if (this.editor.projectId && this.editor.conversations) {
        try {
          const context = this.editor.commands?.getSceneContext?.() ?? null;
          const message = await this.editor.conversations.appendUser(
            this.editor.projectId,
            instruction,
            context
          );
          this.editor.ai?.renderMessage?.(message);
        } catch (error) {
          const note = document.querySelector('#ai-history-note');
          if (!this.disposed && note) {
            note.textContent = `Your message was not stored: ${error.message}. CAD generation can still run.`;
          }
        }
      }

      if (this.disposed || this.editor.disposed) return;

      const signal = AbortSignal.any([
        this.editor.events.signal,
        AbortSignal.timeout(10 * 60 * 1000)
      ]);

      const meshData = await requestCADMesh(
        this.url,
        instruction,
        signal
      );

      if (this.disposed || this.editor.disposed) return;

      if (this.editor.readOnly) {
        throw new Error('This project is read-only.');
      }

      if (this.editor.mesh?.editMode || this.editor.viewport?.transformControls?.dragging || this.editor.modifiers?.transaction) {
        throw new Error('Finish the active editor operation before inserting generated CAD geometry.');
      }

      const object = this.editor.objects.addCADSolid(meshData);

      if (!object) {
        throw new Error('Could not add CAD geometry to the editor.');
      }
      outcome = 'applied';

      const dimensions = meshData.geometry.dimensions_mm;

      const dimensionText = ['x', 'y', 'z']
        .map(axis =>
          `${axis.toUpperCase()} ${dimensionFormat.format(
            dimensions[axis]
          )} mm`
        )
        .join(' · ');

      this.editor.ai?.renderMessage?.({
        role: 'assistant',
        content: `Generated ${object.name} (${dimensionText}).`,
        local: true
      });

      if (this.status) {
        this.status.textContent =
          `${object.name} added to the scene · ${dimensionText}`;
      }
    } catch (error) {
      if (this.disposed || this.editor.disposed) return;
      if (error.name === 'AbortError') {
        if (this.status) this.status.textContent = 'CAD generation cancelled.';
        return;
      }
      outcome = 'failed';
      if (this.status) {
        this.status.textContent =
          `CAD generation failed: ${error.message}`;
      }
    } finally {
      this.busy = false;

      if (!this.disposed && !this.editor.disposed) {
        this.updateButton();
        if (this.input) this.input.disabled = false;
      }
      companion?.finishGeneration(token, outcome);
    }
  };

  dispose() {
    this.disposed = true;
  }
}
