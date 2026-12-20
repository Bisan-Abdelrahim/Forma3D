# OpenSCAD assemblies and parameters

Phase 2 renders an explicit component manifest through the existing local OpenSCAD developer route. Every component becomes a named, independently selectable CADSolid. The canonical design stores the original source, parameter values, and source-to-component relationships. The mesh is derived from that design.

## Render contract

Send `POST /api/cad/scad/preview` with `{"design": {...}, "overrides": {"span": 21}}`. Omit `overrides` to use the design's current values. The Phase 1 request `{"source":"cube(10);"}` still returns a single preview. A raw program that renders disconnected solids returns `invalid_mesh`. Use a manifest to give each solid a semantic identity.

| Field | Meaning |
| --- | --- |
| `design.schemaVersion` | Manifest schema version, currently `1` |
| `design.id`, `name`, `language`, `version` | UUID, display name, `"openscad"`, and positive design revision |
| `design.source` | Complete shared OpenSCAD source, or an empty string for independent-only layouts |
| `design.parameters[]` | `{id, name, type, value, unit?, min?, max?}` |
| `design.components[]` | `{id, name, module | source, transform?}`, with one unique identifier and exactly one source selector per component |
| `transform` | `{translation?, rotation?}` as XYZ millimeters and degrees in OpenSCAD coordinates. Rotation applies X, then Y, then Z. Each vector defaults to zero. |
| `overrides` | Object keyed by declared parameter ID. Values replace the current values for this render. |

An independent component renders its own complete `source`. A shared component calls a zero-argument top-level `module` from `design.source`. The runner imports only definitions through a server-generated workspace file, so top-level example geometry in the shared program is ignored. Component meshes use local Z-up coordinates. Authored coordinate offsets within the source are retained. The editor applies the manifest's placement once when inserting a design.

Success is `{design, components, execution}`. The returned design contains the applied parameter values and normalized transforms. Each result is `{id, name, transform, mesh, execution}`. Its `mesh` is the existing indexed triangular mesh with dimensions, volume, solid count, and validation results. Each render reports its duration, exit code, STL bytes, and log bytes. The assembly reports aggregate duration, component count, STL bytes, and log bytes. Errors retain `{code, error, execution}`, with `execution.component_id` when a specific component failed. A failed render returns no partial assembly.

## Parameters and regeneration

IDs use ASCII letters, digits, and underscores, start with a letter or underscore, and are at most 48 characters. Refer to an exposed parameter such as `span` in source as `$forma_span`. The runner generates its declaration from a typed literal. Treat the `$forma_` namespace as read-only. Compute derived values in OpenSCAD, for example `panel_width = $forma_span * 2;`. Supported types are `number`, `boolean`, `string`, and `number[]` for flat arrays of 1–32 numbers. Optional inclusive numeric ranges apply to scalars or each array element. Unknown IDs, invalid values, and out-of-range numbers are rejected.

**Generate Preview** creates a design with its own UUID and version 1. Select a member in **Objects** to show its parameters. **Apply Parameters** renders the design at the next version, keeps the existing scene object IDs and transforms, and replaces only meshes whose generated geometry changed. Visibility, hierarchy, materials, manual naming, and unrelated objects remain in place. Insertion, replacement, and detachment each create one history entry.

The panel distinguishes a source-linked mesh from one modified manually. Regeneration stops on manual edits unless **Replace manually edited geometry on apply** is explicitly enabled. Changes made during the render still stop insertion. A locked component must be unlocked before its geometry can be replaced. **Detach Design** keeps the meshes and removes the parametric relationship for the whole design. Deleting a member blocks regeneration until the deletion is undone or the design is detached. Removing the last member removes the design from the active scene. Failed renders leave the previous version and geometry available.

Use **Download** for the original shared or independent SCAD source, or for the complete JSON design with current parameter values. Reimport the JSON in the manifest field to reproduce a parametric design. An original SCAD download omits the runtime's injected parameter declarations. Select a component in **Objects** and use **Object → Export STL (3D Print)** to export it with the existing placement and export rules.

## Scene persistence

The existing `forma3d-scene` version 1 snapshot can carry `scad: {version: 1, designs: [...]}`. Each entry is `{design, links}`. A link contains `componentId`, the scene-local `objectId`, a geometry fingerprint, generated geometry measurements, and validation results. Source and parameter values also participate in undo and redo. Geometry and transforms continue to use ordinary scene object records. Older snapshots omit `scad` and load normally.

The optional field lives inside the existing JSON snapshot, so Phase 2 uses the existing object types, storage bucket, and commit RPC. No SQL migration is needed for this extension. Upgrade the client and shared snapshot validator together when deploying. Future server-side indexing, querying, or private storage of source independent from the mesh would require a reviewed migration. Public scene snapshots include linked source and parameter values. Detach the design before saving a public scene if the original source should stay private.

## Manual verification on Windows

Use the two PowerShell terminals in the [local setup](../README.md#openscad-developer-preview). In the demo editor expand **OpenSCAD developer preview**, leave **OpenSCAD source** empty, and paste this manifest into **Design manifest**:

```json
{
  "schemaVersion": 1,
  "name": "Panel and pin",
  "language": "openscad",
  "source": "panel_width = $forma_span * 2;\nmodule panel() { difference() { cube([panel_width, 16, 4]); translate([panel_width/2, 8, -1]) cylinder(h=6, r=2, $fn=24); } }\nmodule pin() { cylinder(h=10, r=1.8, $fn=24); }",
  "parameters": [{"id":"span","name":"Half span","type":"number","unit":"mm","value":15,"min":8,"max":45}],
  "components": [
    {"id":"panel","name":"Perforated panel","module":"panel"},
    {"id":"pin","name":"Locator pin","module":"pin","transform":{"translation":[40,5,2],"rotation":[90,0,0]}}
  ]
}
```

Alternatively, paste this exact SCAD into **OpenSCAD source** and omit the JSON `source` field. A nonempty source box supplies the manifest's shared source. The panel assigns the UUID and version when creating a new design.

```openscad
panel_width = $forma_span * 2;
module panel() {
    difference() {
        cube([panel_width, 16, 4]);
        translate([panel_width/2, 8, -1]) cylinder(h=6, r=2, $fn=24);
    }
}
module pin() {
    cylinder(h=10, r=1.8, $fn=24);
}
```

1. Generate the preview and select **Perforated panel** and **Locator pin** separately. The original demo cube should remain in the Objects list.
2. Set **Half span** to `21` and apply. The panel's source width grows from 30 mm to 42 mm. The pin keeps its geometry and placement, and the original cube remains untouched.
3. Undo and redo. The old and new parameter values and component geometry should return together.
4. Try an out-of-range value or make a mesh edit and apply with replacement disabled. The previous valid geometry stays in place.

Additional executable fixture manifests cover [shared modules](../tests/fixtures/scad/shared.json), [independent programs](../tests/fixtures/scad/independent.json), and [mixed sources](../tests/fixtures/scad/mixed.json).

## Limits and deployment

The local route remains opt-in and loopback-only. One assembly uses at most 12 components, 32 parameters, 64 KiB of combined source, 30 seconds of render and mesh work, 12 MiB of STL output, 64 KiB of CLI diagnostics, 200,000 triangles, and 16 MiB of serialized response. The runner checks aggregate limits across components and uses a unique temporary workspace per render. File-loading built-ins and directives in submitted source are disabled. Only the server-generated shared-module import is allowed.

These are development controls. Execution still has the local account's privileges. File monitoring and deadlines are cooperative, memory and CPU quotas require OS enforcement, and the mesh checks do not prove absence of self-intersections. Public service requires isolated workers with a restricted filesystem and network, enforceable resource limits, reliable process supervision, authentication, and per-user quotas.
