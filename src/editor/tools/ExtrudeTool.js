import * as THREE from 'three';
import { FaceModifierTool } from './FaceModifierTool.js';

export class ExtrudeTool extends FaceModifierTool {
  constructor(editor) { super(editor, 'extrude'); }

  updateLabel() {
    this.handle.textContent = '↔ Extrude';
    this.handle.title = 'Drag right: outward · left: inward · Esc cancels';
  }

  getOptions(amount) {
    const mesh = this.editor.mesh;
    const topology = mesh.getMeshTopology();
    if (topology?.quadFaceTopology) {
      return { face: mesh.selectedFaceIndex, amount: THREE.MathUtils.clamp(amount, -10, 10) };
    }
    const box = new THREE.Box3().setFromBufferAttribute(topology.positions);
    const diag = box.getSize(new THREE.Vector3()).length();
    const scale = Math.max(1, diag * 0.15);
    return {
      triangles: [...mesh.selectedFaceIndices].sort((a, b) => a - b),
      amount: THREE.MathUtils.clamp(amount * scale, -500, 500)
    };
  }
}
