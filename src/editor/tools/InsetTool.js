import * as THREE from 'three';
import { FaceModifierTool } from './FaceModifierTool.js';

export class InsetTool extends FaceModifierTool {
  constructor(editor) { super(editor, 'inset'); }

  updateLabel() {
    this.handle.textContent = '↔ Inset';
    this.handle.title = 'Drag right to shrink the inner face · left to reduce the inset · Esc cancels';
  }

  getOptions(amount) {
    const mesh = this.editor.mesh;
    const topology = mesh.getMeshTopology();
    if (topology?.quadFaceTopology) {
      return { face: mesh.selectedFaceIndex, amount: THREE.MathUtils.clamp(amount, 0, 0.95) };
    }
    return {
      triangles: [...mesh.selectedFaceIndices].sort((a, b) => a - b),
      amount: THREE.MathUtils.clamp(amount, 0, 0.95)
    };
  }
}
