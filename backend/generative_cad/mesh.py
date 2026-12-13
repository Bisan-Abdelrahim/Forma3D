"""Read and validate a single Z-up solid without repairing its topology."""

import math

import numpy as np
import trimesh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


MAX_TRIANGLES = 200_000
MAX_COORDINATE_MM = 1_000_000


def _manifold_vertices(mesh):
    # With two oppositely wound faces per edge, join their corresponding
    # corners. Every vertex must have exactly one connected fan.
    ordered_edges = np.argsort(mesh.edges_unique_inverse).reshape(-1, 2)
    starts = np.arange(mesh.faces.size).reshape(-1, 3)
    ends = np.roll(starts, -1, axis=1).ravel()
    first, second = ordered_edges.T
    rows = np.concatenate((first, second))
    columns = np.concatenate((ends[second], ends[first]))
    graph = coo_matrix(
        (np.ones(len(rows), dtype=bool), (rows, columns)),
        shape=(mesh.faces.size, mesh.faces.size),
    ).tocsr()
    return connected_components(graph, directed=False, return_labels=False) == len(mesh.vertices)


def read_mesh(path):
    mesh = trimesh.load_mesh(path, file_type="stl", process=False)
    if not isinstance(mesh, trimesh.Trimesh) or not len(mesh.faces):
        raise ValueError("OpenSCAD produced no 3D geometry.")
    if len(mesh.faces) > MAX_TRIANGLES:
        raise ValueError(f"The solid has more than {MAX_TRIANGLES:,} triangles.")
    if not np.isfinite(mesh.vertices).all() or np.max(np.abs(mesh.vertices)) > MAX_COORDINATE_MM:
        raise ValueError("Mesh coordinates must be finite and within ±1,000,000 mm.")

    # STL repeats corners. Weld identical coordinates so adjacency checks
    # can run, without filling holes, reorienting faces, or merging nearby features.
    vertices, indices = np.unique(mesh.vertices, axis=0, return_inverse=True)
    mesh = trimesh.Trimesh(vertices=vertices, faces=indices[mesh.faces], process=False)
    dimensions = mesh.extents
    volume = float(mesh.volume)
    watertight = bool(mesh.is_watertight)
    winding = bool(mesh.is_winding_consistent)
    bodies = int(mesh.body_count)
    checks = {
        "finite_vertices": True,
        "triangular_faces": mesh.faces.shape[1] == 3,
        "watertight": watertight,
        "manifold": watertight and winding and _manifold_vertices(mesh),
        "consistent_winding": winding,
        "positive_volume": math.isfinite(volume) and volume > 0,
        "valid_dimensions": bool(np.isfinite(dimensions).all() and (dimensions > 0).all()),
        "nondegenerate_faces": bool((mesh.area_faces > 0).all()),
        "single_connected_body": bodies == 1,
    }
    failed = [name for name, passed in checks.items() if not passed]
    if failed:
        raise ValueError("Mesh validation failed: " + ", ".join(failed) + ".")

    return {
        "format": "indexed-triangular-mesh",
        "units": "mm",
        "up_axis": "Z",
        "verification_level": "geometry_verified",
        "vertices": mesh.vertices.tolist(),
        "triangles": mesh.faces.tolist(),
        "geometry": {
            "solid_count": bodies,
            "dimensions_mm": dict(zip("xyz", dimensions.tolist())),
            "volume_mm3": volume,
        },
        "mesh_validation": {"success": True, "checks": checks},
    }
