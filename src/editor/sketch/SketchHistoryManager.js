import * as THREE from 'three';
import {
  applyProfileBoolean,
  buildExtrudeSolid,
  buildLoftSolid,
  buildRevolveSolid,
  buildSweepSolid
} from './ProfileModelingEngine.js';
import { sampleEntity } from './SketchMath.js';

/**
 * Manages parametric associations between Sketches and their dependent 3D modeling features
 * (Extrude, Revolve, Sweep, Loft).
 *
 * When a user reopens an existing sketch, changes its geometry/dimensions, and finishes
 * the sketch, `regenerateDependentFeatures(sketchId)` automatically regenerates every
 * dependent 3D solid while preserving the object's persistentId, editorId, name, and material!
 */
export class SketchHistoryManager {
  constructor(editor) {
    this.editor = editor;
  }

  get features() {
    return this.editor.state.sketchFeatures;
  }

  registerFeature(feature) {
    const record = {
      id: feature.id ?? `feat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      operation: feature.operation,
      sketchId: feature.sketchId,
      sketchIds: feature.sketchIds ?? [feature.sketchId],
      profileIndices: feature.profileIndices ?? [0],
      resultObjectPersistentId: feature.resultObjectPersistentId,
      booleanOp: feature.booleanOp ?? 'new_body',
      basePivot: feature.basePivot ? [...feature.basePivot] : null,
      params: structuredClone(feature.params ?? {})
    };
    this.features.push(record);
    return record;
  }

  getFeaturesForSketch(sketchId) {
    return this.features.filter(f => f.sketchId === sketchId || f.sketchIds?.includes(sketchId));
  }

  removeFeaturesForObject(persistentId) {
    const list = this.features;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].resultObjectPersistentId === persistentId) list.splice(i, 1);
    }
  }

  /**
   * Re-evaluate and regenerate every 3D object linked to `sketchId` when that sketch changes.
   * Returns `{ regenerated: number, warnings: string[] }`.
   */
  regenerateDependentFeatures(sketchId) {
    const manager = this.editor.sketch;
    if (!manager) return { regenerated: 0, warnings: [] };

    const dependent = this.getFeaturesForSketch(sketchId);
    if (!dependent.length) return { regenerated: 0, warnings: [] };

    let regenerated = 0;
    const warnings = [];

    for (const feature of dependent) {
      const targetMesh = this.editor.state.objects.find(
        o => o.userData?.persistentId === feature.resultObjectPersistentId && o.isMesh
      );
      if (!targetMesh) continue;

      // Only non-boolean standalone sketch solids regenerate directly in-place;
      // destructive boolean results document the dependency cleanly without corrupting the target mesh.
      if (feature.booleanOp && feature.booleanOp !== 'new_body') {
        warnings.push(`Feature "${targetMesh.name}" used a boolean (${feature.booleanOp}); re-apply boolean to update target.`);
        continue;
      }

      try {
        let solid = null;
        if (feature.operation === 'extrude') {
          const sketch = manager.getSketchById(feature.sketchId);
          if (!sketch) continue;
          const { profiles } = manager.profileDetector.detect(sketch);
          if (!profiles.length) {
            warnings.push(`Cannot regenerate "${targetMesh.name}": ${sketch.name} no longer has a closed profile.`);
            continue;
          }
          const picked = (feature.profileIndices ?? [0])
            .map(idx => profiles[idx])
            .filter(Boolean);
          const selected = picked.length ? picked : [profiles[0]];
          solid = buildExtrudeSolid(sketch.plane, selected, feature.params);
        } else if (feature.operation === 'revolve') {
          const sketch = manager.getSketchById(feature.sketchId);
          if (!sketch) continue;
          const { profiles } = manager.profileDetector.detect(sketch);
          const prof = profiles[feature.profileIndices?.[0] ?? 0] ?? profiles[0];
          if (!prof) {
            warnings.push(`Cannot regenerate "${targetMesh.name}": ${sketch.name} has no closed profile.`);
            continue;
          }
          solid = buildRevolveSolid(sketch.plane, prof, feature.params.axis, feature.params);
        } else if (feature.operation === 'sweep') {
          const profileSketch = manager.getSketchById(feature.sketchId);
          const pathSketch = manager.getSketchById(feature.params.pathSketchId ?? feature.sketchId);
          if (!profileSketch || !pathSketch) continue;
          const { profiles } = manager.profileDetector.detect(profileSketch);
          const prof = profiles[feature.profileIndices?.[0] ?? 0] ?? profiles[0];
          const pathEntity = pathSketch.getEntity(feature.params.pathEntityId);
          if (!prof || !pathEntity) {
            warnings.push(`Cannot regenerate "${targetMesh.name}": missing profile or path entity.`);
            continue;
          }
          const path2D = sampleEntity(pathEntity, 48);
          const path3D = path2D.map(p => pathSketch.plane.localToWorld(p.x, p.y, 0));
          solid = buildSweepSolid(profileSketch.plane, prof, path3D, feature.params);
        } else if (feature.operation === 'loft') {
          const sections = [];
          for (let i = 0; i < (feature.sketchIds?.length ?? 0); i++) {
            const sk = manager.getSketchById(feature.sketchIds[i]);
            if (!sk) continue;
            const { profiles } = manager.profileDetector.detect(sk);
            const prof = profiles[feature.profileIndices?.[i] ?? 0] ?? profiles[0];
            if (prof) sections.push({ plane: sk.plane, profile: prof });
          }
          if (sections.length < 2) {
            warnings.push(`Cannot regenerate "${targetMesh.name}": Loft needs at least 2 valid closed profiles.`);
            continue;
          }
          solid = buildLoftSolid(sections, feature.params);
        }

        if (solid?.geometry) {
          targetMesh.geometry.dispose();
          targetMesh.geometry = solid.geometry;
          targetMesh.geometry.computeBoundingBox();
          targetMesh.geometry.computeBoundingSphere();

          // Preserve any manual Move/Rotate/Scale applied to the solid while shifting by
          // ONLY the incremental change in the regenerated solid's natural sketch pivot.
          if (Array.isArray(solid.pivot)) {
            if (Array.isArray(feature.basePivot)) {
              const delta = new THREE.Vector3(
                solid.pivot[0] - feature.basePivot[0],
                solid.pivot[1] - feature.basePivot[1],
                solid.pivot[2] - feature.basePivot[2]
              );
              // Apply the mesh's rotation & scale to the local pivot shift so rotated/scaled solids stay anchored cleanly
              delta.multiply(targetMesh.scale).applyQuaternion(targetMesh.quaternion);
              targetMesh.position.add(delta);
            } else {
              // Legacy feature saved before pivot normalization: place cleanly at solid.pivot
              targetMesh.position.set(solid.pivot[0], solid.pivot[1], solid.pivot[2]);
            }
            feature.basePivot = [...solid.pivot];
          }

          targetMesh.updateMatrixWorld(true);
          targetMesh.userData.sketchFeatureId = feature.id;
          regenerated++;
        }
      } catch (err) {
        warnings.push(`Regeneration warning for "${targetMesh.name}": ${err.message}`);
      }
    }

    if (regenerated > 0) {
      this.editor.viewport.scene.updateMatrixWorld(true);
      this.editor.views?.applyMaterials();
      this.editor.selection?.syncHighlights?.({ forceRebuild: true });
    }
    return { regenerated, warnings };
  }
}
