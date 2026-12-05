
class GeometryInspector:

    @staticmethod
    def _vector_to_dict(vector):

        return {
            "x": float(vector.X),
            "y": float(vector.Y),
            "z": float(vector.Z)
        }

    def inspect(self, shape):

        if shape is None:
            raise ValueError("No geometry to inspect")

        bbox = shape.bounding_box()

        valid = shape.is_valid

        if callable(valid):
            valid = valid()

        volume = float(shape.volume)

        solid_count = len(shape.solids())

        return {
            "is_valid": bool(valid),

            "units": {
                "length": "mm",
                "volume": "mm3",
                "area": "mm2"
            },

            "dimensions": self._vector_to_dict(
                bbox.size
            ),

            "bounding_box": {
                "min": self._vector_to_dict(
                    bbox.min
                ),

                "max": self._vector_to_dict(
                    bbox.max
                ),

                "center": self._vector_to_dict(
                    bbox.center()
                )
            },

            "volume": volume,

            "surface_area": float(shape.area),

            "solid_count": solid_count,

            "face_count": len(shape.faces()),

            "edge_count": len(shape.edges()),

            "vertex_count": len(shape.vertices()),

            "has_positive_volume": volume > 0
        }
