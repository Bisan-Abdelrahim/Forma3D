export class EditorState {
  constructor() {
    this.objects = [];
    this.scadDesigns = [];
    this.selectedObject = null;
    this.selectedObjects = [];
    this.sketches = [];
    this.sketchFeatures = [];
    this.nameCounts = {
      Group: 0,
      Cube: 0,
      Sphere: 0,
      Cylinder: 0,
      CADSolid: 0,
      Sketch: 0
    };
    this.nextObjectId = 1;
    this.nextSketchId = 1;
    this.originalColor = 0x00ff88;
    this.selectedColor = 0xff9f1c;
  }
}
