import { SketchPlane } from './SketchPlane.js';
import { cloneEntity } from './SketchEntity.js';

export const DEFAULT_SKETCH_SETTINGS = {
  gridSize: 5,
  gridExtent: 120,
  snapEnabled: true,
  gridSnap: true,
  geometrySnap: true,
  angleSnapDeg: 15,
  coincidenceTolerance: 0.15,
  showConstraints: true,
  showDimensions: true,
  showProfiles: true
};

/**
 * Self-contained 2D parametric sketch document.
 * Stored in local 2D coordinates (mm) on a SketchPlane.
 */
export class SketchDocument {
  constructor({
    id,
    persistentId = crypto.randomUUID(),
    name = 'Sketch 1',
    plane = SketchPlane.fromPreset('XZ'),
    visible = true,
    locked = false,
    entities = [],
    constraints = [],
    dimensions = [],
    nextEntityId = 1,
    nextConstraintId = 1,
    nextDimensionId = 1,
    settings = {}
  } = {}) {
    this.id = id;
    this.persistentId = persistentId;
    this.name = name;
    this.plane = plane instanceof SketchPlane ? plane : SketchPlane.fromJSON(plane);
    this.visible = visible !== false;
    this.locked = !!locked;
    this.entities = entities.map(cloneEntity);
    this.constraints = constraints.map(c => structuredClone(c));
    this.dimensions = dimensions.map(d => structuredClone(d));
    this.nextEntityId = Math.max(nextEntityId, ...this.entities.map(e => (Number(e.id) || 0) + 1), 1);
    this.nextConstraintId = Math.max(nextConstraintId, ...this.constraints.map(c => (Number(c.id) || 0) + 1), 1);
    this.nextDimensionId = Math.max(nextDimensionId, ...this.dimensions.map(d => (Number(d.id) || 0) + 1), 1);
    this.settings = { ...DEFAULT_SKETCH_SETTINGS, ...settings };
  }

  allocateEntityId() {
    return this.nextEntityId++;
  }

  addEntity(entity) {
    const copy = cloneEntity(entity);
    if (!copy.id) copy.id = this.allocateEntityId();
    else this.nextEntityId = Math.max(this.nextEntityId, Number(copy.id) + 1);
    this.entities.push(copy);
    return copy;
  }

  addEntities(list) {
    return list.map(e => this.addEntity(e));
  }

  getEntity(id) {
    return this.entities.find(e => e.id === id) ?? null;
  }

  removeEntity(id) {
    const idx = this.entities.findIndex(e => e.id === id);
    if (idx < 0) return false;
    this.entities.splice(idx, 1);
    // Clean up constraints & dimensions referencing this entity
    this.constraints = this.constraints.filter(c => !c.entities?.includes(id));
    this.dimensions = this.dimensions.filter(d => !d.entities?.includes(id));
    return true;
  }

  removeEntities(ids) {
    const set = new Set(ids);
    const before = this.entities.length;
    this.entities = this.entities.filter(e => !set.has(e.id));
    this.constraints = this.constraints.filter(c => !c.entities?.some(id => set.has(id)));
    this.dimensions = this.dimensions.filter(d => !d.entities?.some(id => set.has(id)));
    return before - this.entities.length;
  }

  addConstraint(constraint) {
    const c = structuredClone(constraint);
    c.id = c.id ?? this.nextConstraintId++;
    this.nextConstraintId = Math.max(this.nextConstraintId, Number(c.id) + 1);
    this.constraints.push(c);
    return c;
  }

  removeConstraint(id) {
    const idx = this.constraints.findIndex(c => c.id === id);
    if (idx < 0) return false;
    this.constraints.splice(idx, 1);
    return true;
  }

  addDimension(dim) {
    const d = structuredClone(dim);
    d.id = d.id ?? this.nextDimensionId++;
    this.nextDimensionId = Math.max(this.nextDimensionId, Number(d.id) + 1);
    this.dimensions.push(d);
    return d;
  }

  removeDimension(id) {
    const idx = this.dimensions.findIndex(d => d.id === id);
    if (idx < 0) return false;
    this.dimensions.splice(idx, 1);
    return true;
  }

  clone(overrides = {}) {
    return new SketchDocument({
      ...this.toJSON(),
      ...overrides
    });
  }

  toJSON() {
    return {
      id: this.id,
      persistentId: this.persistentId,
      name: this.name,
      plane: this.plane.toJSON(),
      visible: this.visible,
      locked: this.locked,
      entities: this.entities.map(cloneEntity),
      constraints: this.constraints.map(c => structuredClone(c)),
      dimensions: this.dimensions.map(d => structuredClone(d)),
      nextEntityId: this.nextEntityId,
      nextConstraintId: this.nextConstraintId,
      nextDimensionId: this.nextDimensionId,
      settings: { ...this.settings }
    };
  }

  static fromJSON(json) {
    return new SketchDocument(json);
  }
}
