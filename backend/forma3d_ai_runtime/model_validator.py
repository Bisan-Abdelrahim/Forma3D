
import math


class ModelValidator:

    def validate(
        self,
        model,
        expected_size=None,
        expected_volume=None,
        expected_solids=None,
    ):
        errors = []

        if model is None or not model.is_valid:
            raise ValueError("Invalid geometry")

        bounds = model.bounding_box()

        actual_size = (
            bounds.size.X,
            bounds.size.Y,
            bounds.size.Z,
        )

        # Check dimensions

        if expected_size is not None:
            for axis, actual, expected in zip(
                ("X", "Y", "Z"),
                actual_size,
                expected_size,
            ):
                if not math.isclose(
                    actual,
                    expected,
                    rel_tol=0,
                    abs_tol=0.001,
                ):
                    errors.append(
                        f"{axis} dimension must be "
                        f"{expected} mm, "
                        f"but actual dimension is "
                        f"{actual:.4f} mm"
                    )

        # Check volume

        if expected_volume is not None:
            if not math.isclose(
                model.volume,
                expected_volume,
                rel_tol=1e-6,
                abs_tol=0.01,
            ):
                errors.append(
                    f"Volume must be "
                    f"{expected_volume} mm3, "
                    f"but actual volume is "
                    f"{model.volume:.4f} mm3"
                )

        # Check connected solids

        solid_count = len(model.solids())

        if expected_solids is not None:
            if solid_count != expected_solids:
                errors.append(
                    f"Expected {expected_solids} solids, "
                    f"but found {solid_count}"
                )

        if errors:
            raise ValueError(
                "Model requirements not satisfied:\n"
                + "\n".join(errors)
            )

        return True
