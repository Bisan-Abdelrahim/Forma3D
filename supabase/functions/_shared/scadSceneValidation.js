const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,47}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max) => typeof value === 'string' && value.length <= max && Boolean(value.trim());
const number = value => Number.isFinite(value) && Math.abs(value) <= 1_000_000;
const vector = value => Array.isArray(value) && value.length === 3 && value.every(number);

function validateDesign(design) {
  if (!record(design) || design.schemaVersion !== 1 || !text(design.id, 36) || !uuid.test(design.id)
      || !text(design.name, 240) || design.language !== 'openscad' || !Number.isSafeInteger(design.version)
      || design.version < 1 || typeof design.source !== 'string'
      || !Array.isArray(design.parameters) || design.parameters.length > 32
      || !Array.isArray(design.components) || design.components.length < 1 || design.components.length > 12) {
    throw new Error('Invalid saved OpenSCAD design.');
  }
  const keys = new Set();
  for (const parameter of design.parameters) {
    if (!record(parameter) || !text(parameter.id, 48) || !identifier.test(parameter.id) || keys.has(parameter.id)
        || !text(parameter.name, 160) || (parameter.unit !== undefined && !text(parameter.unit, 40))) {
      throw new Error('Invalid saved OpenSCAD parameter.');
    }
    keys.add(parameter.id);
    const { type, value, min = -1_000_000, max = 1_000_000 } = parameter;
    const numeric = type === 'number' || type === 'number[]';
    const validNumber = item => number(item) && item >= min && item <= max;
    const valid = type === 'number' ? validNumber(value)
      : type === 'number[]' ? Array.isArray(value) && value.length >= 1 && value.length <= 32 && value.every(validNumber)
      : type === 'boolean' ? typeof value === 'boolean'
      : type === 'string' && typeof value === 'string' && value.length <= 512;
    if (!valid || (numeric && (!number(min) || !number(max) || min > max))
        || (!numeric && ('min' in parameter || 'max' in parameter))) {
      throw new Error('Invalid saved OpenSCAD parameter value.');
    }
  }
  const componentIds = new Set();
  let sourceBytes = new TextEncoder().encode(design.source).byteLength;
  for (const component of design.components) {
    if (!record(component) || !text(component.id, 48) || !identifier.test(component.id) || componentIds.has(component.id)
        || !text(component.name, 240) || !vector(component.transform?.translation) || !vector(component.transform?.rotation)
        || ('module' in component) === ('source' in component)) {
      throw new Error('Invalid saved OpenSCAD component.');
    }
    if ('source' in component) {
      if (!text(component.source, 65_536)) throw new Error('Invalid saved component source.');
      sourceBytes += new TextEncoder().encode(component.source).byteLength;
    } else if (!design.source.trim() || !text(component.module, 48) || !identifier.test(component.module)) {
      throw new Error('Invalid saved OpenSCAD module.');
    }
    if (sourceBytes > 65_536) throw new Error('Saved OpenSCAD source exceeds 64 KiB.');
    componentIds.add(component.id);
  }
  return componentIds;
}

export function validateScadScene(extension, objects) {
  if (extension === undefined) return;
  if (extension?.version !== 1 || !Array.isArray(extension.designs) || extension.designs.length > 1000) {
    throw new Error('Unsupported OpenSCAD scene extension.');
  }
  const byId = new Map(objects.map(object => [object.id, object.type]));
  const designIds = new Set();
  const objectIds = new Set();
  for (const entry of extension.designs) {
    const componentIds = validateDesign(entry?.design);
    if (designIds.has(entry.design.id) || !Array.isArray(entry.links) || entry.links.length !== componentIds.size) {
      throw new Error('Invalid or duplicate OpenSCAD design links.');
    }
    designIds.add(entry.design.id);
    for (const link of entry.links) {
      const validation = link?.validation;
      const geometry = link?.geometry;
      if (!componentIds.delete(link?.componentId) || !Number.isSafeInteger(link.objectId)
          || link.objectId < 1 || objectIds.has(link.objectId)
          || (byId.has(link.objectId) && byId.get(link.objectId) !== 'CADSolid')
          || !/^[0-9a-f]{16}$/.test(link.geometryDigest ?? '')
          || geometry?.solid_count !== 1 || !Number.isFinite(geometry.volume_mm3) || geometry.volume_mm3 <= 0
          || !['x', 'y', 'z'].every(axis => Number.isFinite(geometry.dimensions_mm?.[axis]) && geometry.dimensions_mm[axis] > 0)
          || validation?.success !== true || !record(validation.checks)
          || Object.keys(validation.checks).length === 0 || Object.values(validation.checks).some(value => value !== true)) {
        throw new Error('Invalid saved OpenSCAD component link.');
      }
      objectIds.add(link.objectId);
    }
  }
}
