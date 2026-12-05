
import math
import os
import numpy as np
import trimesh

from pathlib import Path
from tempfile import TemporaryDirectory
from copy import deepcopy

from build123d import export_stl

from ..tools.cad_tool_registry import CADToolRegistry
from ..geometry.geometry_inspector import GeometryInspector


class STLExporter:

    def __init__(
        self,
        linear_tolerance=0.001,
        angular_tolerance=0.1,
        dimension_tolerance=0.05,
        volume_relative_tolerance=0.01
    ):

        self.registry = CADToolRegistry()
        self.inspector = GeometryInspector()

        self.linear_tolerance = linear_tolerance
        self.angular_tolerance = angular_tolerance

        self.dimension_tolerance = dimension_tolerance

        self.volume_relative_tolerance = (
            volume_relative_tolerance
        )

    def validate_mesh(self, path, geometry):

        mesh = trimesh.load_mesh(
            str(path),
            process=True
        )

        return self.validate_mesh_object(
            mesh,
            geometry
        )

    def validate_mesh_object(self, mesh, geometry):

        if not isinstance(mesh, trimesh.Trimesh):
            raise ValueError("Expected triangular mesh")

        if len(mesh.faces) == 0:
            raise ValueError("Empty STL mesh")

        expected_dimensions = np.array([
            geometry["dimensions"]["x"],
            geometry["dimensions"]["y"],
            geometry["dimensions"]["z"]
        ])

        actual_dimensions = np.asarray(
            mesh.extents
        )

        cad_volume = float(geometry["volume"])

        if not math.isfinite(cad_volume) or cad_volume <= 0:
            raise ValueError("Invalid CAD volume")

        mesh_volume = float(mesh.volume)

        volume_error = (
            abs(mesh_volume - cad_volume)
            / cad_volume
        )

        checks = {
            "finite_vertices": bool(
                np.isfinite(mesh.vertices).all()
            ),

            "triangular_faces": (
                mesh.faces.shape[1] == 3
            ),

            "watertight": bool(
                mesh.is_watertight
            ),

            "consistent_winding": bool(
                mesh.is_winding_consistent
            ),

            "valid_volume": bool(mesh.is_volume),

            "positive_volume": (
                math.isfinite(mesh_volume)
                and mesh_volume > 0
            ),

            "single_connected_body": (
                int(mesh.body_count) == 1
            ),

            "nondegenerate_faces": bool(
                np.all(mesh.area_faces > 0)
            ),

            "dimensions_preserved": bool(
                np.all(
                    np.abs(
                        actual_dimensions
                        - expected_dimensions
                    ) <= self.dimension_tolerance
                )
            ),

            "volume_preserved": (
                volume_error
                <= self.volume_relative_tolerance
            )
        }

        return {
            "success": all(checks.values()),

            "checks": checks,

            "vertex_count": int(len(mesh.vertices)),

            "triangle_count": int(len(mesh.faces)),

            "body_count": int(mesh.body_count),

            "dimensions_mm": {
                axis: float(value)
                for axis, value in zip(
                    ["x", "y", "z"],
                    actual_dimensions
                )
            },

            "cad_volume_mm3": cad_volume,

            "mesh_volume_mm3": mesh_volume,

            "volume_error_percent": (
                volume_error * 100
            )
        }

    def mesh_from_shape(self, shape):

        if shape is None:
            raise ValueError("CAD shape is missing")

        # Inspect original CAD geometry.

        geometry = self.inspector.inspect(shape)

        if not geometry["is_valid"]:
            raise ValueError("Invalid CAD geometry")

        if geometry["solid_count"] != 1:
            raise ValueError("Expected one solid")

        cad_volume = float(geometry["volume"])

        if not math.isfinite(cad_volume) or cad_volume <= 0:
            raise ValueError("Invalid CAD volume")

        # Tessellate directly from Build123d.
        # No temporary STL file is required.

        vertices, faces = shape.tessellate(
            self.linear_tolerance,
            self.angular_tolerance
        )

        if not vertices or not faces:
            raise ValueError("CAD tessellation is empty")

        # Convert Build123d vectors to NumPy coordinates.

        vertex_data = np.asarray(
            [
                [vertex.X, vertex.Y, vertex.Z]
                for vertex in vertices
            ],
            dtype=np.float64
        )

        face_data = np.asarray(
            faces,
            dtype=np.int64
        )

        if (
            vertex_data.ndim != 2
            or vertex_data.shape[1] != 3
        ):
            raise ValueError("Invalid vertex array")

        if (
            face_data.ndim != 2
            or face_data.shape[1] != 3
        ):
            raise ValueError("Invalid triangular faces")

        if (
            not np.isfinite(vertex_data).all()
            or np.any(face_data < 0)
            or np.any(face_data >= len(vertex_data))
        ):
            raise ValueError("Invalid mesh coordinates or indices")

        # Create indexed triangular mesh.
        # process=True merges duplicated vertices.

        mesh = trimesh.Trimesh(
            vertices=vertex_data,
            faces=face_data,
            process=True
        )

        # Reuse all existing mesh validation checks.

        validation = self.validate_mesh_object(
            mesh,
            geometry
        )

        if not validation["success"]:

            failed_checks = [
                name
                for name, passed in validation["checks"].items()
                if not passed
            ]

            raise ValueError(
                "CAD mesh validation failed: "
                + ", ".join(failed_checks)
            )

        return mesh, geometry, validation

    def export_verified(self, report, output_path):

        if (
            report.get("success") is not True
            or report.get("status") != "verified"
            or report.get("final_plan") is None
        ):
            raise ValueError(
                "Only verified CAD reports can be exported"
            )

        plan = deepcopy(report["final_plan"])

        execution = self.registry.call(
            "execute_plan",
            {"plan": plan}
        )

        if (
            not execution["success"]
            or not execution["result"]["success"]
        ):
            raise ValueError("CAD execution failed")

        shape = self.registry.build_shape(plan)

        geometry = self.inspector.inspect(shape)

        if not geometry["is_valid"]:
            raise ValueError("Invalid CAD geometry")

        if geometry["solid_count"] != 1:
            raise ValueError("Expected one solid")

        if (
            not math.isfinite(geometry["volume"])
            or geometry["volume"] <= 0
        ):
            raise ValueError("Invalid CAD volume")

        output = Path(output_path)

        if output.suffix.lower() != ".stl":
            raise ValueError("Expected .stl extension")

        output.parent.mkdir(
            parents=True,
            exist_ok=True
        )

        # Export to a temporary file first.
        # Publish the STL only after validation.

        with TemporaryDirectory(
            dir=str(output.parent)
        ) as temp_dir:

            temporary = Path(temp_dir) / "model.stl"

            exported = export_stl(
                shape,
                str(temporary),
                tolerance=self.linear_tolerance,
                angular_tolerance=self.angular_tolerance,
                ascii_format=False
            )

            if exported is False:
                raise RuntimeError("STL export failed")

            if (
                not temporary.is_file()
                or temporary.stat().st_size == 0
            ):
                raise RuntimeError("STL file not created")

            validation = self.validate_mesh(
                temporary,
                geometry
            )

            if validation["success"]:

                os.replace(temporary, output)

        return {
            "success": validation["success"],

            "status": (
                "exported"
                if validation["success"]
                else "mesh_validation_failed"
            ),

            "format": "STL",

            "assumed_units": "mm",

            "file_path": (
                str(output)
                if validation["success"]
                else None
            ),

            "file_size_bytes": (
                output.stat().st_size
                if validation["success"]
                else None
            ),

            "geometry": geometry,

            "mesh_validation": validation
        }
