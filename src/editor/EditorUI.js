
import * as THREE from 'three';
import { editorLayout, icon } from './EditorLayout.js';
import { ModeGuide } from './ModeGuide.js';

export class EditorUI {
  constructor(editor) {
    this.editor = editor;
    this.guide = new ModeGuide(editor);
  }

  bindToolbar() {
    this.bindSurface();

    this.editor.listen(document.getElementById('bevel-tool'), 'click', this.editor.bevelTool.toggle);
    this.editor.listen(document.getElementById('inset-tool'), 'click', this.editor.insetTool.toggle);
    this.editor.listen(document.getElementById('bend-tool'), 'click', this.editor.bendTool.toggle);
    this.editor.listen(document.getElementById('twist-tool'), 'click', this.editor.twistTool.toggle);

    const twistAxis = document.getElementById('twist-axis');
    if (twistAxis) {
      this.editor.listen(twistAxis, 'change', event => {
        this.editor.twistTool.setAxis(event.target.value);
      });
    }

    const twistAngleInput = document.getElementById('twist-angle');
    const twistApplyButton = document.getElementById('twist-apply');
    const applyTwistNumericAngle = () => {
      if (!twistAngleInput || !this.editor.twistTool?.active) return;
      const raw = String(twistAngleInput.value ?? '').trim();
      const status = document.getElementById('tool-status');
      if (raw === '') {
        twistAngleInput.value = '0';
        twistAngleInput.setAttribute?.('aria-invalid', 'false');
        this.editor.twistTool.syncAngleDisplay(0);
        return;
      }
      const angle = Number(raw);
      if (!Number.isFinite(angle) || angle < -360 || angle > 360) {
        twistAngleInput.setAttribute?.('aria-invalid', 'true');
        if (status) status.textContent = 'Twist angle must be between -360° and 360°.';
        return;
      }
      twistAngleInput.setAttribute?.('aria-invalid', 'false');
      try {
        this.editor.twistTool.applyAngle(angle);
      } catch (error) {
        if (status) status.textContent = error.message;
      }
    };

    if (twistAngleInput) {
      this.editor.listen(twistAngleInput, 'input', () => {
        const raw = String(twistAngleInput.value ?? '').trim();
        if (raw === '' || raw === '-' || raw === '+') {
          twistAngleInput.setAttribute?.('aria-invalid', 'false');
          return;
        }
        const angle = Number(raw);
        const valid = Number.isFinite(angle) && angle >= -360 && angle <= 360;
        twistAngleInput.setAttribute?.('aria-invalid', String(!valid));
        if (valid) {
          this.editor.twistTool.syncAngleDisplay(angle);
        }
      });

      this.editor.listen(twistAngleInput, 'keydown', event => {
        if (event.key === 'Enter' || event.code === 'Enter') {
          event.preventDefault();
          applyTwistNumericAngle();
        }
      });
    }

    if (twistApplyButton) {
      this.editor.listen(twistApplyButton, 'click', applyTwistNumericAngle);
    }

    for (const field of ['axis', 'direction']) {
      this.editor.listen(document.getElementById(`bend-${field}`), 'change', event => {
        const tool = this.editor.bendTool;
        let axis = field === 'axis' ? event.target.value : tool.axis;
        let direction = field === 'direction' ? event.target.value : tool.direction;

        if (axis === direction) {
          if (field === 'axis') direction = tool.axis;
          else axis = tool.direction;
        }

        tool.setOptions(axis, direction);
      });
    }

    this.editor.listen(document.getElementById('extrude-tool'), 'click', this.editor.extrudeTool.toggle);
    this.editor.listen(document.getElementById('taper-tool'), 'click', this.editor.taperTool.toggle);

    for (const field of ['axis', 'end']) {
      this.editor.listen(document.getElementById(`taper-${field}`), 'change', event => {
        const tool = this.editor.taperTool;

        tool.setOptions(
          field === 'axis' ? event.target.value : tool.axis,
          field === 'end' ? event.target.value : tool.side
        );
      });
    }

    for (const field of ['axis', 'relativeTo']) {
      this.editor.listen(document.getElementById(`skew-${field}`), 'change', event => {
        const tool = this.editor.skewTool;

        let axis = field === 'axis' ? event.target.value : tool.axis;
        let relativeTo = field === 'relativeTo' ? event.target.value : tool.relativeTo;

        if (axis === relativeTo) {
          if (field === 'axis') relativeTo = tool.axis;
          else axis = tool.relativeTo;
        }

        tool.setAxes(axis, relativeTo);
      });
    }

    this.editor.listen(document.querySelector('#skew-tool'), 'click', this.editor.skewTool.toggle);

    for (const type of ['Cube', 'Sphere', 'Cylinder']) {
      this.editor.listen(
        document.getElementById(`add-${type.toLowerCase()}`),
        'click',
        () => this.editor.objects.addObject(type)
      );
    }

    this.editor.listen(
      document.querySelector('#duplicate'),
      'click',
      this.editor.objects.duplicateSelectedObject
    );

    const exportStl = document.querySelector('#export-stl');
    if (exportStl) {
      this.editor.listen(exportStl, 'click', this.editor.exporter.exportSTL);
    }

    this.editor.listen(
      document.querySelector('#delete'),
      'click',
      () => this.editor.objects.deleteObject(this.editor.state.selectedObject)
    );

    this.editor.listen(
      document.querySelector('#vertex-mode'),
      'click',
      () => this.editor.mesh.setMeshSelectionMode('vertex')
    );

    this.editor.listen(
      document.querySelector('#edge-mode'),
      'click',
      () => this.editor.mesh.setMeshSelectionMode('edge')
    );

    this.editor.listen(
      document.querySelector('#face-mode'),
      'click',
      () => this.editor.mesh.setMeshSelectionMode('face')
    );

    this.editor.listen(
      document.querySelector('#edit-mode'),
      'click',
      this.editor.mesh.toggleEditMode
    );
  }

  bindSurface() {
    this.menus = ['add-menu', 'object-menu', 'view-menu', 'snap-menu', 'profile-3d-menu']
      .map(id => document.getElementById(id))
      .filter(Boolean);

    for (const menu of this.menus) {
      this.editor.listen(menu, 'toggle', () => {
        if (menu.open) this.closeMenus(menu);
      });

      this.editor.listen(menu, 'click', event => {
        const button = event.target.closest('button');

        if (button && !button.disabled) {
          menu.open = false;
          document.querySelector(`#${menu.id} > summary`).focus();
        }
      });

      this.editor.listen(menu, 'keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();

          menu.open = false;
          document.querySelector(`#${menu.id} > summary`).focus();

        } else if (
          (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
          event.target?.tagName !== 'SELECT'
        ) {
          event.preventDefault();
          menu.open = true;

          const items = [
            ...menu.querySelectorAll('button:not(:disabled), select:not(:disabled)')
          ];

          if (!items.length) return;

          const index = items.indexOf(document.activeElement);

          const next = index < 0
            ? (event.key === 'ArrowDown' ? 0 : items.length - 1)
            : (
                index +
                (event.key === 'ArrowDown' ? 1 : -1) +
                items.length
              ) % items.length;

          items[next].focus();
        }
      });

      this.editor.listen(menu, 'focusout', event => {
        if (event.relatedTarget && !menu.contains(event.relatedTarget)) {
          menu.open = false;
        }
      });
    }

    this.editor.listen(window, 'pointerdown', event => {
      if (!event.target.closest('.dropdown')) this.closeMenus();
    });

    this.editor.listen(
      document.querySelector('#object-search'),
      'input',
      this.updateOutliner
    );

    for (const [id, mode] of [
      ['move-mode', 'translate'],
      ['rotate-mode', 'rotate'],
      ['scale-mode', 'scale']
    ]) {
      this.editor.listen(
        document.getElementById(id),
        'click',
        () => this.editor.input.setTransformMode(mode)
      );
    }

    this.guide.bind();
  }

  closeMenus(except = null) {
    for (const menu of this.menus ?? []) {
      if (menu !== except) menu.open = false;
    }
  }

  bindProperties() {
    this.propertyInputs = [];
    this.propertyLegends = new Map();

    for (const property of ['position', 'rotation', 'scale']) {
      const fieldset = document.createElement('fieldset');
      const legend = document.createElement('legend');

      legend.textContent = property === 'rotation' ? 'Rotation °' : property;

      this.propertyLegends.set(property, legend);
      fieldset.appendChild(legend);

      for (const axis of ['x', 'y', 'z']) {
        const label = document.createElement('label');

        label.className = `axis-field axis-${axis}`;

        const axisLabel = document.createElement('span');
        axisLabel.textContent = axis.toUpperCase();

        label.appendChild(axisLabel);

        const input = document.createElement('input');

        input.type = 'number';
        input.step = property === 'rotation' ? '1' : '0.1';

        input.setAttribute(
          'aria-label',
          `${property} ${axis.toUpperCase()}`
        );

        label.appendChild(input);
        fieldset.appendChild(label);

        this.propertyInputs.push({
          input,
          property,
          axis
        });

        this.editor.listen(input, 'input', () => {
          if (
            this.editor.readOnly ||
            !this.editor.state.selectedObject ||
            this.editor.state.selectedObjects.length !== 1 ||
            !this.editor.workflow.transformable(this.editor.state.selectedObject) ||
            this.editor.mesh.editMode ||
            this.editor.viewport.transformControls.dragging ||
            !!this.editor.modifiers?.transaction ||
            input.value === '' ||
            !input.validity.valid
          ) {
            return;
          }

          const value = input.valueAsNumber;

          if (!Number.isFinite(value)) return;

          const before = this.editor.history.takeSnapshot();
          const selected = this.editor.state.selectedObject;

          if (property === 'scale' && this.uniformScaleInput?.checked) {
            const prev = selected.scale[axis];
            if (Math.abs(prev) > 1e-8) {
              const ratio = value / prev;
              selected.scale.multiplyScalar(ratio);
            } else {
              selected.scale.setScalar(value);
            }
            selected.scale[axis] = value;
            for (const other of this.propertyInputs) {
              if (other.property === 'scale' && other.axis !== axis) {
                other.input.value = String(Number(selected.scale[other.axis].toFixed(4)));
              }
            }
          } else {
            selected[property][axis] =
              property === 'rotation'
                ? THREE.MathUtils.degToRad(value)
                : value;
          }

          selected.updateMatrixWorld();
          this.editor.selection?.updateHighlightTransforms?.();
          this.editor.alignment?.invalidateCache?.();

          this.editor.history.recordAction(before);
        });

        this.editor.listen(input, 'blur', this.updateProperties);

        this.editor.listen(input, 'change', () => {
          if (!this.editor.mesh.editMode) return;

          if (input.value !== '' && input.validity.valid) {
            this.editor.mesh.setComponentTransformValue(
              property,
              axis,
              input.valueAsNumber
            );
          }

          this.updateProperties();
        });

        this.editor.listen(input, 'keydown', event => {
          if (this.editor.mesh.editMode && event.key === 'Enter') {
            event.preventDefault();
            input.blur();
          }
        });
      }

      if (property === 'scale') {
        const uniformLabel = document.createElement('label');
        uniformLabel.className = 'uniform-scale-toggle';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.id = 'uniform-scale';
        checkbox.setAttribute('aria-label', 'Uniform scale');
        const text = document.createElement('span');
        text.textContent = 'Uniform';
        uniformLabel.appendChild(checkbox);
        uniformLabel.appendChild(text);
        fieldset.appendChild(uniformLabel);
        this.uniformScaleInput = checkbox;
      }

      this.properties.appendChild(fieldset);
    }
  }

  mount() {
    document.querySelector('#app').innerHTML =
      editorLayout(!!this.editor.cadPreview, !!this.editor.scadPreview);

    this.viewport = document.querySelector('#viewport');
    this.outliner = document.querySelector('#outliner');
    this.properties = document.querySelector('#properties');
  }

  updateOutliner = () => {
    this.outliner.replaceChildren();
    this.objectRows = [];

    const e = this.editor;

    const search = document.querySelector('#object-search')
      .value.trim().toLowerCase();

    const matches = object =>
      object.name.toLowerCase().includes(search);

    const addRow = (object, child = false, parentMatches = false) => {
      const row = document.createElement('div');

      if (
        search &&
        !parentMatches &&
        !matches(object) &&
        !(object.isGroup && object.children.some(matches))
      ) {
        return;
      }

      row.className = `object-row${child ? ' child-row' : ''}`;

      const button = document.createElement('button');

      button.innerHTML = icon(
        object.isGroup ? 'group' : object.userData.type.toLowerCase()
      );

      const name = document.createElement('span');
      name.textContent = object.name;

      button.appendChild(name);
      button.title = object.name;
      button.className = 'object-name';

      button.classList.toggle(
        'selected',
        e.state.selectedObjects.includes(object)
      );

      row.classList.toggle(
        'inherited-selection',
        e.state.selectedObjects.includes(object.parent)
      );

      row.classList.toggle(
        'unavailable',
        !e.workflow.editable(object)
      );

      button.setAttribute(
        'aria-pressed',
        String(e.state.selectedObjects.includes(object))
      );

      button.disabled =
        e.mesh.editMode ||
        e.viewport.transformControls.dragging ||
        !!e.modifiers.transaction ||
        !e.workflow.editable(object);

      this.editor.listen(button, 'click', event => {
        e.selection.selectObject(
          object,
          !!(event?.ctrlKey || event?.metaKey || event?.shiftKey)
        );
      });

      row.appendChild(button);

      const controls = [];

      this.objectRows.push({
        object,
        button,
        controls
      });

      for (const property of ['visible', 'locked']) {
        const control = document.createElement('button');

        const action = property === 'visible'
          ? (object.visible ? 'Hide' : 'Show')
          : (object.userData.locked ? 'Unlock' : 'Lock');

        control.innerHTML = icon(
          property === 'visible'
            ? (object.visible ? 'eye' : 'hidden')
            : (object.userData.locked ? 'lock' : 'unlock')
        );

        control.className = 'row-control';
        control.title = `${action} ${object.name}`;

        control.setAttribute(
          'aria-label',
          `${action} ${object.name}`
        );

        control.setAttribute(
          'aria-pressed',
          String(
            property === 'visible'
              ? !object.visible
              : !!object.userData.locked
          )
        );

        control.disabled = e.workflow.busy();

        this.editor.listen(control, 'click', () => {
          e.workflow.toggle(object, property);
        });

        row.appendChild(control);
        controls.push(control);
      }

      this.outliner.appendChild(row);

      if (object.isGroup) {
        object.children.forEach(child => {
          if (!search || matches(object) || matches(child)) {
            addRow(child, true, matches(object));
          }
        });
      }
    };

    e.workflow.roots().forEach(object => addRow(object));

    // Render Sketches in Outliner when present
    const sketches = e.state.sketches ?? [];
    const matchingSketches = sketches.filter(s => !search || s.name.toLowerCase().includes(search));
    if (matchingSketches.length > 0 && e.sketch) {
      const heading = document.createElement('p');
      heading.className = 'outliner-section-heading';
      heading.textContent = `Sketches (${matchingSketches.length})`;
      this.outliner.appendChild(heading);

      for (const sketch of matchingSketches) {
        const row = document.createElement('div');
        row.className = 'object-row sketch-outliner-row';

        const btn = document.createElement('button');
        btn.innerHTML = icon('sketch');
        const label = document.createElement('span');
        label.textContent = `${sketch.name} (${sketch.plane.kind})`;
        btn.appendChild(label);
        btn.className = 'object-name';
        btn.title = `${sketch.name} · Double-click or click Edit to open in Sketch Mode`;
        const isSelected = e.sketch.selectedSketchId === sketch.id || (e.sketch.sketchMode && e.sketch.activeSketchId === sketch.id);
        btn.classList.toggle('selected', isSelected);
        btn.setAttribute('aria-pressed', String(isSelected));
        this.editor.listen(btn, 'click', () => e.sketch.selectSketch(sketch.id));
        this.editor.listen(btn, 'dblclick', () => e.sketch.enterSketchMode(sketch.id));
        row.appendChild(btn);

        const addCtrl = (text, title, onClick, pressed = false) => {
          const ctrl = document.createElement('button');
          ctrl.className = 'row-control';
          ctrl.innerHTML = text;
          ctrl.title = title;
          ctrl.setAttribute('aria-label', title);
          ctrl.setAttribute('aria-pressed', String(pressed));
          ctrl.disabled = !!e.readOnly;
          this.editor.listen(ctrl, 'click', onClick);
          row.appendChild(ctrl);
        };

        addCtrl('✎', `Edit ${sketch.name}`, () => e.sketch.enterSketchMode(sketch.id), e.sketch.sketchMode && e.sketch.activeSketchId === sketch.id);
        addCtrl(icon(sketch.visible ? 'eye' : 'hidden'), `${sketch.visible ? 'Hide' : 'Show'} ${sketch.name}`, () => e.sketch.toggleSketchVisibility(sketch.id), !sketch.visible);

        this.outliner.appendChild(row);

        // Show Rename / Duplicate / Delete neatly in a compact action strip for the selected sketch
        // so the sketch name always remains fully readable in the Outliner sidebar.
        if (isSelected) {
          const actions = document.createElement('div');
          actions.className = 'sketch-outliner-actions';
          const addMini = (lbl, title, onClick, danger = false) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = danger ? 'sketch-mini-btn danger' : 'sketch-mini-btn';
            b.textContent = lbl;
            b.title = title;
            b.disabled = !!e.readOnly;
            this.editor.listen(b, 'click', onClick);
            actions.appendChild(b);
          };
          addMini('Rename', `Rename ${sketch.name}`, () => {
            const next = typeof window !== 'undefined' && typeof window.prompt === 'function'
              ? window.prompt('Rename sketch', sketch.name)
              : null;
            if (next) e.sketch.renameSketch(sketch.id, next);
          });
          addMini('Duplicate', `Duplicate ${sketch.name}`, () => e.sketch.duplicateSketch(sketch.id));
          addMini('Delete', `Delete ${sketch.name}`, () => e.sketch.deleteSketch(sketch.id), true);
          this.outliner.appendChild(actions);
        }
      }
    }

    document.querySelector('#object-count').textContent =
      String(e.state.objects.length);

    document.querySelector('#outliner-empty').hidden =
      this.outliner.children.length > 0;

    const count = e.state.selectedObjects.length;

    document.querySelector('#selection-count').textContent =
      count
        ? `${count} object${count === 1 ? '' : 's'} selected`
        : 'No objects selected';
  };

  updateProperties = () => {
    const e = this.editor;
    const mesh = e.mesh;
    const object = e.state.selectedObject;

    const editing = mesh.editMode;
    const count = e.state.selectedObjects.length;

    const componentCount =
      mesh.meshSelectionMode === 'edge'
        ? mesh.selectedEdgeMarkers.size
        : mesh.meshSelectionMode === 'face'
          ? mesh.selectedFaceIndices.size
          : mesh.selectedVertexMarkers.size;

    const componentName = componentCount === 1
      ? mesh.meshSelectionMode
      : {
          vertex: 'vertices',
          edge: 'edges',
          face: 'faces'
        }[mesh.meshSelectionMode];

    const selectionName = document.querySelector('#selection-name');
    selectionName.dataset.empty = String(!object);
    selectionName.textContent =
      !object
        ? 'No selection'
        : editing
          ? `${object.name} · ${componentCount} ${componentName} selected`
          : count > 1
            ? `${count} objects selected`
            : object.name;

    document.getElementById('transform-title').textContent =
      editing ? 'Selection transform' : 'Object transform';

    document.getElementById('transform-context').textContent =
      editing ? 'Last edit' : 'XYZ';

    const shapingToolActive =
      e.extrudeTool?.active ||
      e.insetTool?.active ||
      e.bevelTool?.active;

    const space =
      e.viewport.transformControls.space === 'local'
        ? 'Local'
        : 'World';

    document.querySelector('#property-hint').textContent =
      editing
        ? !componentCount
          ? 'Select vertices, edges or faces to edit their transform.'
          : shapingToolActive
            ? 'Exit the shape tool to edit selection transform values.'
            : `Last edit · ${space} axes. Enter or leave a field to apply. A new selection or drag starts a new edit.`
        : count > 1
          ? 'Use the gizmo to transform together, or Object → Group Selection.'
          : count
            ? ''
            : 'Select an object in the scene or Objects list.';

    for (const [property, legend] of this.propertyLegends) {
      legend.textContent =
        property === 'rotation'
          ? 'Rotation °'
          : editing
            ? (property === 'position' ? 'Move offset' : 'Scale factor')
            : property;
    }

    const values = editing
      ? (componentCount ? mesh.componentTransformValues : null)
      : count === 1
        ? object
        : null;

    if (this.uniformScaleInput) {
      this.uniformScaleInput.disabled =
        e.readOnly ||
        editing ||
        !object ||
        count !== 1 ||
        !e.workflow.transformable(object) ||
        e.viewport.transformControls.dragging ||
        !!e.modifiers?.transaction;
    }

    for (const { input, property, axis } of this.propertyInputs) {
      input.disabled =
        e.readOnly ||
        (
          editing
            ? !mesh.canEditComponentTransform()
            : (
                !object ||
                count !== 1 ||
                !e.workflow.transformable(object) ||
                e.viewport.transformControls.dragging ||
                !!e.modifiers?.transaction
              )
        );

      input.setAttribute(
        'aria-label',
        `${editing ? 'Selection ' : ''}${property} ${axis.toUpperCase()}`
      );

      if (!values) {
        input.value = '';
        continue;
      }

      let value = values[property][axis];

      if (property === 'rotation') {
        value = THREE.MathUtils.radToDeg(value);
      }

      input.value = String(Number(value.toFixed(4)));
    }
    this.editor.appearanceUI?.update?.();
    this.editor.alignmentUI?.update?.();
  };

  updateButtons = () => {
    const dragging =
      this.editor.viewport.transformControls.dragging ||
      !!this.editor.modifiers?.transaction;

    for (const row of this.objectRows ?? []) {
      row.button.disabled =
        this.editor.mesh.editMode ||
        this.editor.viewport.transformControls.dragging ||
        !!this.editor.modifiers.transaction ||
        !this.editor.workflow.editable(row.object);

      for (const control of row.controls) {
        control.disabled = this.editor.workflow.busy();
      }
    }

    document.getElementById('object-tools').hidden =
      this.editor.mesh.editMode;

    document.getElementById('mesh-tools').hidden =
      !this.editor.mesh.editMode;

    document.getElementById('face-tools').hidden =
      !this.editor.mesh.editMode;

    document.getElementById('bevel-tools').hidden =
      this.editor.mesh.editMode &&
      this.editor.mesh.meshSelectionMode !== 'edge';

    const tools = [
      this.editor.skewTool,
      this.editor.taperTool,
      this.editor.bendTool,
      this.editor.twistTool,
      this.editor.bevelTool,
      this.editor.insetTool,
      this.editor.extrudeTool
    ];

    const active = tools.find(tool => tool?.active);
    const alignActive = !!this.editor.alignmentTool?.active;

    document.getElementById('active-shape-tool').textContent =
      active ? active.name : 'Choose a tool';

    if (active) {
      document.getElementById('shape-tools-panel').open = true;
    }

    const hint = document.getElementById('tool-status');

    hint.textContent = alignActive
      ? 'ALIGN · Hover a handle to preview, click to align · Esc exits'
      : active
        ? active === this.editor.twistTool && active.dragging
          ? `TWIST · ${active.axis.toUpperCase()} axis · ${active.formatAngle(active.currentAngle)} · Release to apply · Esc cancels`
          : active === this.editor.twistTool
            ? 'TWIST · Drag the yellow handle or enter an angle (-360° to +360°) · Esc cancels · Click Twist again to exit'
            : `${active.name.toUpperCase()} · Drag the yellow handle · Esc cancels · Click the tool again to exit`
        : this.editor.mesh.editMode
          ? 'Ctrl/Shift + click: toggle selection · M: move · R: rotate · S: scale · Select one face for Inset or Extrude.'
          : 'Drag to orbit · Scroll to zoom';

    const bevel = document.getElementById('bevel-tool');

    bevel.disabled =
      dragging ||
      !this.editor.bevelTool?.canActivate();

    bevel.title = this.editor.mesh.editMode
      ? 'Chamfer selected edges'
      : 'Chamfer edges of the selected mesh';

    bevel.setAttribute(
      'aria-pressed',
      String(this.editor.bevelTool?.active ?? false)
    );

    const bend = document.getElementById('bend-tool');
    const singleEditableMesh = (
      this.editor.state.selectedObjects.length === 1 &&
      this.editor.workflow.transformable(this.editor.state.selectedObject) &&
      this.editor.mesh.isEditableMesh(this.editor.state.selectedObject)
    );

    bend.disabled =
      dragging ||
      this.editor.mesh.editMode ||
      !singleEditableMesh;

    bend.setAttribute(
      'aria-pressed',
      String(this.editor.bendTool?.active ?? false)
    );

    document.getElementById('bend-options').hidden =
      !this.editor.bendTool?.active;

    for (const field of ['axis', 'direction']) {
      const select = document.getElementById(`bend-${field}`);

      select.disabled = dragging;

      select.value =
        this.editor.bendTool?.[field] ??
        (field === 'axis' ? 'y' : 'x');
    }

    const twist = document.getElementById('twist-tool');
    if (twist) {
      twist.disabled =
        dragging ||
        !this.editor.twistTool?.canActivate();

      twist.setAttribute(
        'aria-pressed',
        String(this.editor.twistTool?.active ?? false)
      );
    }

    const twistOptions = document.getElementById('twist-options');
    if (twistOptions) {
      twistOptions.hidden = !this.editor.twistTool?.active;
    }

    const twistAxis = document.getElementById('twist-axis');
    if (twistAxis) {
      twistAxis.disabled = dragging || !this.editor.twistTool?.active;
      twistAxis.value = this.editor.twistTool?.axis ?? 'y';
    }

    const twistAngle = document.getElementById('twist-angle');
    if (twistAngle) {
      twistAngle.disabled = dragging || !this.editor.twistTool?.active;
    }

    const twistApply = document.getElementById('twist-apply');
    if (twistApply) {
      twistApply.disabled = dragging || !this.editor.twistTool?.active;
    }

    const twistLive = document.getElementById('twist-live-angle');
    if (twistLive && !this.editor.twistTool?.dragging) {
      if (!this.editor.twistTool?.active) {
        twistLive.textContent = '0°';
        twistLive.dataset.dragging = 'false';
      }
    }

    const inset = document.getElementById('inset-tool');

    inset.disabled =
      dragging ||
      !this.editor.insetTool?.canActivate();

    inset.setAttribute(
      'aria-pressed',
      String(this.editor.insetTool?.active ?? false)
    );

    const extrude = document.getElementById('extrude-tool');

    extrude.disabled =
      dragging ||
      !this.editor.extrudeTool?.canActivate();

    extrude.setAttribute(
      'aria-pressed',
      String(this.editor.extrudeTool?.active ?? false)
    );

    const taper = document.getElementById('taper-tool');

    taper.disabled =
      dragging ||
      this.editor.mesh.editMode ||
      !singleEditableMesh;

    taper.setAttribute(
      'aria-pressed',
      String(this.editor.taperTool?.active ?? false)
    );

    document.getElementById('taper-options').hidden =
      !this.editor.taperTool?.active;

    for (const field of ['axis', 'end']) {
      const select = document.getElementById(`taper-${field}`);

      select.disabled = dragging;

      select.value =
        this.editor.taperTool?.[field === 'end' ? 'side' : field] ??
        (field === 'axis' ? 'y' : 'positive');
    }

    const skew = document.querySelector('#skew-tool');

    skew.disabled =
      dragging ||
      this.editor.mesh.editMode ||
      !singleEditableMesh;

    skew.setAttribute(
      'aria-pressed',
      String(this.editor.skewTool?.active ?? false)
    );

    document.getElementById('skew-axes').hidden =
      !this.editor.skewTool?.active;

    for (const field of ['axis', 'relativeTo']) {
      const select = document.getElementById(`skew-${field}`);

      select.disabled = dragging;

      select.value =
        this.editor.skewTool?.[field] ??
        (field === 'axis' ? 'x' : 'y');
    }

    for (const id of [
      'add-cube',
      'add-sphere',
      'add-cylinder',
      'snap'
    ]) {
      document.getElementById(id).disabled = dragging;
    }

    document.querySelector('#delete').disabled =
      dragging ||
      this.editor.mesh.editMode ||
      this.editor.state.selectedObjects.length !== 1 ||
      !this.editor.workflow.transformable(this.editor.state.selectedObject);

    const exportStl = document.querySelector('#export-stl');
    if (exportStl) {
      exportStl.disabled = dragging || this.editor.state.objects.length === 0;
    }

    document.querySelector('#duplicate').disabled =
      dragging ||
      this.editor.mesh.editMode ||
      this.editor.state.selectedObjects.length !== 1 ||
      !this.editor.workflow.transformable(this.editor.state.selectedObject);

    document.querySelector('#undo').disabled =
      dragging ||
      this.editor.history.undoHistory.length === 0;

    document.querySelector('#redo').disabled =
      dragging ||
      this.editor.history.redoHistory.length === 0;

    const workflow = this.editor.workflow;
    const selected = this.editor.state.selectedObjects;

    document.getElementById('group').disabled =
      workflow.busy() ||
      selected.length < 2 ||
      selected.some(o =>
        o.isGroup ||
        o.parent !== this.editor.viewport.scene ||
        !workflow.editable(o)
      );

    document.getElementById('ungroup').disabled =
      workflow.busy() ||
      selected.length !== 1 ||
      !selected[0]?.isGroup ||
      !workflow.transformable(selected[0]);

    document.getElementById('frame-selected').disabled =
      dragging || !selected.length;

    for (const id of [
      'transform-space',
      'translation-snap',
      'rotation-snap',
      'scale-snap',
      'view-projection',
      'view-mode'
    ]) {
      const control = document.getElementById(id);
      if (control) control.disabled = dragging;
    }

    const projectionControl = document.getElementById('view-projection');
    if (projectionControl) {
      projectionControl.value = this.editor.viewport?.camera?.isOrthographicCamera
        ? 'orthographic'
        : 'perspective';
    }

    const editButton = document.querySelector('#edit-mode');

    // CADSolid and other valid triangle meshes are now editable.
    editButton.disabled =
      dragging ||
      (
        !this.editor.mesh.editMode &&
        (
          this.editor.state.selectedObjects.length !== 1 ||
          !this.editor.workflow.transformable(this.editor.state.selectedObject) ||
          !this.editor.mesh.isEditableMesh(this.editor.state.selectedObject)
        )
      );

    editButton.textContent =
      this.editor.mesh.editMode
        ? 'Edit Mode'
        : 'Object Mode';

    editButton.setAttribute(
      'aria-pressed',
      String(this.editor.mesh.editMode)
    );

    for (const [id, mode] of [
      ['move-mode', 'translate'],
      ['rotate-mode', 'rotate'],
      ['scale-mode', 'scale']
    ]) {
      const button = document.getElementById(id);

      button.disabled = dragging;

      button.setAttribute(
        'aria-pressed',
        String(
          !active &&
          !alignActive &&
          this.editor.viewport.transformControls.getMode() === mode
        )
      );
    }

    for (const mode of ['vertex', 'edge', 'face']) {
      const button = document.querySelector(`#${mode}-mode`);

      button.disabled =
        !this.editor.mesh.editMode ||
        dragging;

      button.setAttribute(
        'aria-pressed',
        String(
          this.editor.mesh.editMode &&
          this.editor.mesh.meshSelectionMode === mode
        )
      );
    }

    const sketchActive = !!this.editor.sketch?.sketchMode;
    const sketchBtn = document.getElementById('create-sketch-btn');
    if (sketchBtn) {
      sketchBtn.disabled = dragging || !!this.editor.readOnly;
      sketchBtn.setAttribute('aria-pressed', String(sketchActive));
    }
    const hasSketches = (this.editor.state.sketches?.length ?? 0) > 0;
    for (const id of ['sketch-extrude-btn', 'sketch-revolve-btn', 'sketch-sweep-btn', 'sketch-loft-btn']) {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = dragging || !!this.editor.readOnly || !hasSketches || (id === 'sketch-loft-btn' && (this.editor.state.sketches?.length ?? 0) < 2);
      }
    }

    if (this.editor.readOnly) {
      for (const id of [
        'add-cube',
        'add-sphere',
        'add-cylinder',
        'group',
        'ungroup',
        'duplicate',
        'delete',
        'undo',
        'redo',
        'edit-mode',
        'move-mode',
        'rotate-mode',
        'scale-mode',
        'skew-tool',
        'taper-tool',
        'bend-tool',
        'twist-tool',
        'bevel-tool',
        'inset-tool',
        'extrude-tool'
      ]) {
        const el = document.getElementById(id);
        if (el) el.disabled = true;
      }
    }

    if (this.editor.readOnly) {
      document.querySelector('#ai-send').disabled = true;
    }

    this.editor.cadPreview?.updateButton();
    this.editor.scadPreview?.refreshDesign();
    this.editor.appearanceUI?.update?.();
    this.editor.alignmentUI?.update?.();
    this.guide.update();
  };
}
