
import json

from build123d import (
    Axis,
    Box,
    Cylinder,
    Sphere,
    Cone,
    Rectangle,
    Circle,
    Polygon,
    Pos,
    extrude,
    fillet,
    chamfer,
    export_stl,
    export_step,
)

from ..geometry.operation_registry import OPERATIONS, validate_operation


class GeometryEngine:

    def __init__(self):
        self.objects = {}
        self.sketch_ids = set()

    def check_new_id(self, object_id):
        if object_id in self.objects:
            raise ValueError(
                f"Duplicate object ID: {object_id}"
            )

    # =========================
    # PRIMITIVE SHAPES
    # =========================

    def create_box(self, params):
        object_id = params["id"]
        self.check_new_id(object_id)

        model = Box(
            params["length"],
            params["width"],
            params["height"],
        )

        position = params.get("position", [0, 0, 0])

        self.objects[object_id] = Pos(*position) * model

    def create_cylinder(self, params):
        object_id = params["id"]
        self.check_new_id(object_id)

        model = Cylinder(
            params["radius"],
            params["height"],
        )

        position = params.get("position", [0, 0, 0])

        self.objects[object_id] = Pos(*position) * model

    def create_sphere(self, params):
        object_id = params["id"]
        self.check_new_id(object_id)

        model = Sphere(params["radius"])

        position = params.get("position", [0, 0, 0])

        self.objects[object_id] = Pos(*position) * model

    def create_cone(self, params):
        object_id = params["id"]
        self.check_new_id(object_id)

        bottom_radius = params["bottom_radius"]
        top_radius = params["top_radius"]
        height = params["height"]

        if bottom_radius == top_radius:
            model = Cylinder(bottom_radius, height)

        else:
            model = Cone(
                bottom_radius,
                top_radius,
                height,
            )

        position = params.get("position", [0, 0, 0])

        self.objects[object_id] = Pos(*position) * model

    # =========================
    # TRANSFORMATIONS
    # =========================

    def move(self, params):
        target = params["target"]
        model = self.objects[target]

        self.objects[target] = model.translate(
            tuple(params["offset"])
        )

    def rotate(self, params):
        target = params["target"]
        model = self.objects[target]

        directions = {
            "X": (1, 0, 0),
            "Y": (0, 1, 0),
            "Z": (0, 0, 1),
        }

        center = model.bounding_box().center()

        rotation_axis = Axis(
            (center.X, center.Y, center.Z),
            directions[params["axis"]],
        )

        self.objects[target] = model.rotate(
            rotation_axis,
            params["angle"],
        )

    def scale(self, params):
        target = params["target"]
        model = self.objects[target]

        factor = params["factor"]

        original_center = model.bounding_box().center()

        scaled_model = model.scale(factor)
        scaled_center = scaled_model.bounding_box().center()

        offset = (
            original_center.X - scaled_center.X,
            original_center.Y - scaled_center.Y,
            original_center.Z - scaled_center.Z,
        )

        self.objects[target] = scaled_model.translate(offset)

    # =========================
    # BOOLEAN OPERATIONS
    # =========================

    def union(self, params):
        target = params["target"]
        tool = params["tool"]

        self.objects[target] = (
            self.objects[target] + self.objects[tool]
        )

    def subtract(self, params):
        target = params["target"]
        tool = params["tool"]

        self.objects[target] = (
            self.objects[target] - self.objects[tool]
        )

    def intersect(self, params):
        target = params["target"]
        tool = params["tool"]

        self.objects[target] = (
            self.objects[target] & self.objects[tool]
        )

    # =========================
    # HOLE OPERATIONS
    # =========================

    def through_hole(self, params):
        target = params["target"]
        model = self.objects[target]

        bounds = model.bounding_box()
        center = bounds.center()

        hole = Pos(
            center.X,
            center.Y,
            center.Z,
        ) * Cylinder(
            radius=params["diameter"] / 2,
            height=bounds.size.Z + 2,
        )

        self.objects[target] = model - hole

    def rectangular_hole_pattern(self, params):
        target = params["target"]
        model = self.objects[target]

        bounds = model.bounding_box()

        radius = params["diameter"] / 2

        count_x = params["count_x"]
        count_y = params["count_y"]

        offset_x = params["edge_offset_x"]
        offset_y = params["edge_offset_y"]

        if count_x * count_y > 100:
            raise ValueError("Too many holes")

        if not radius < offset_x < bounds.size.X / 2:
            raise ValueError("Invalid X offset")

        if not radius < offset_y < bounds.size.Y / 2:
            raise ValueError("Invalid Y offset")

        start_x = bounds.min.X + offset_x
        end_x = bounds.max.X - offset_x

        start_y = bounds.min.Y + offset_y
        end_y = bounds.max.Y - offset_y

        step_x = (end_x - start_x) / (count_x - 1)
        step_y = (end_y - start_y) / (count_y - 1)

        if step_x <= 2 * radius or step_y <= 2 * radius:
            raise ValueError(
                "Pattern holes overlap or touch"
            )

        for i in range(count_x):
            for j in range(count_y):

                x = start_x + i * step_x
                y = start_y + j * step_y
                z = bounds.center().Z

                hole = Pos(x, y, z) * Cylinder(
                    radius=radius,
                    height=bounds.size.Z + 2,
                )

                model = model - hole

        self.objects[target] = model

    # =========================
    # HOLLOWING
    # =========================

    def hollow_box(self, params):
        target = params["target"]
        model = self.objects[target]

        bounds = model.bounding_box()

        length = bounds.size.X
        width = bounds.size.Y
        height = bounds.size.Z

        wall = params["wall_thickness"]
        bottom = params["bottom_thickness"]

        if not 0 < wall < min(length, width) / 2:
            raise ValueError("Invalid wall thickness")

        if not 0 < bottom < height:
            raise ValueError("Invalid bottom thickness")

        center = bounds.center()

        cavity_height = height - bottom + 1

        cavity_z = (
            bounds.min.Z + bottom + cavity_height / 2
        )

        cavity = Pos(
            center.X,
            center.Y,
            cavity_z,
        ) * Box(
            length - 2 * wall,
            width - 2 * wall,
            cavity_height,
        )

        self.objects[target] = model - cavity

    # =========================
    # RELATIVE POSITIONING
    # =========================

    def place_on_top(self, params):
        target = params["target"]
        reference = params["reference"]

        if target == reference:
            raise ValueError(
                "Cannot place an object on itself"
            )

        target_model = self.objects[target]
        reference_model = self.objects[reference]

        target_bounds = target_model.bounding_box()
        reference_bounds = reference_model.bounding_box()

        target_center = target_bounds.center()
        reference_center = reference_bounds.center()

        dx = reference_center.X - target_center.X
        dy = reference_center.Y - target_center.Y

        dz = (
            reference_bounds.max.Z
            - target_bounds.min.Z
        )

        self.objects[target] = (
            Pos(dx, dy, dz) * target_model
        )

    # =========================
    # EDGE SELECTION
    # =========================

    def select_edges(self, model, selector):
        edges = model.edges()

        if not edges:
            raise ValueError(
                "Model has no selectable edges"
            )

        if selector == "all":
            selected = edges

        elif selector == "vertical":
            selected = edges.filter_by(Axis.Z)

        elif selector == "top":
            selected = edges.group_by(Axis.Z)[-1]

        elif selector == "bottom":
            selected = edges.group_by(Axis.Z)[0]

        else:
            raise ValueError(
                f"Unsupported edge selector: {selector}"
            )

        if not selected:
            raise ValueError(
                f"No edges found for selector: {selector}"
            )

        return selected

    # =========================
    # FINISHING OPERATIONS
    # =========================

    def fillet(self, params):
        target = params["target"]
        model = self.objects[target]

        selected_edges = self.select_edges(
            model,
            params["edges"],
        )

        try:

            result = fillet(
                selected_edges,
                radius=params["radius"],
            )

        except Exception as error:

            raise ValueError(
                f"Fillet failed: {error}. "
                "Check radius and edge selection."
            ) from error

        if result is None or not result.is_valid:
            raise ValueError(
                "Fillet produced invalid geometry"
            )

        self.objects[target] = result

    def chamfer(self, params):
        target = params["target"]
        model = self.objects[target]

        selected_edges = self.select_edges(
            model,
            params["edges"],
        )

        try:

            result = chamfer(
                selected_edges,
                length=params["distance"],
            )

        except Exception as error:

            raise ValueError(
                f"Chamfer failed: {error}. "
                "Check distance and edge selection."
            ) from error

        if result is None or not result.is_valid:
            raise ValueError(
                "Chamfer produced invalid geometry"
            )

        self.objects[target] = result

    # =========================
    # 2D SKETCHING
    # =========================

    def save_sketch(self, object_id, sketch):

        if sketch is None or not sketch.is_valid:
            raise ValueError(
                "Invalid sketch geometry"
            )

        if sketch.area <= 0:
            raise ValueError(
                "Sketch has no positive area"
            )

        self.objects[object_id] = sketch
        self.sketch_ids.add(object_id)

    def sketch_rectangle(self, params):
        object_id = params["id"]
        self.check_new_id(object_id)

        sketch = Rectangle(
            params["length"],
            params["width"],
        )

        self.save_sketch(object_id, sketch)

    def sketch_circle(self, params):
        object_id = params["id"]
        self.check_new_id(object_id)

        sketch = Circle(params["radius"])

        self.save_sketch(object_id, sketch)

    def sketch_polygon(self, params):
        object_id = params["id"]
        self.check_new_id(object_id)

        points = [
            tuple(point)
            for point in params["points"]
        ]

        if len(set(points)) != len(points):
            raise ValueError(
                "Polygon contains duplicate points"
            )

        # Calculate signed polygon area.

        signed_area = 0

        for i in range(len(points)):

            x1, y1 = points[i]
            x2, y2 = points[(i + 1) % len(points)]

            signed_area += x1 * y2 - x2 * y1

        signed_area /= 2

        if abs(signed_area) < 1e-8:
            raise ValueError(
                "Polygon has zero area"
            )

        # Use counter-clockwise point order.

        if signed_area < 0:
            points.reverse()

        try:

            sketch = Polygon(
                *points,
                align=None,
            )

        except Exception as error:

            raise ValueError(
                f"Polygon creation failed: {error}"
            ) from error

        self.save_sketch(object_id, sketch)

    # =========================
    # EXTRUSION
    # =========================

    def extrude(self, params):
        target = params["target"]

        if target not in self.sketch_ids:
            raise ValueError(
                "Extrude requires a 2D sketch"
            )

        sketch = self.objects[target]
        amount = params["amount"]

        try:

            result = extrude(
                sketch,
                amount=amount,
                dir=(0, 0, 1),
            )

        except Exception as error:

            raise ValueError(
                f"Extrusion failed: {error}"
            ) from error

        if result is None or not result.is_valid:
            raise ValueError(
                "Extrusion produced invalid geometry"
            )

        if result.volume <= 0:
            raise ValueError(
                "Extrusion produced no solid volume"
            )

        # Convert sketch into solid.
        # Keep the original object ID.

        self.objects[target] = result
        self.sketch_ids.remove(target)

    # =========================
    # OPERATION EXECUTION
    # =========================

    def execute(self, plan, observer=None):

        self.objects.clear()
        self.sketch_ids.clear()

        handlers = {
            name: getattr(self, name)
            for name in OPERATIONS
        }

        for operation in plan["operations"]:

            if not isinstance(operation, dict):
                raise ValueError("Invalid operation")

            if len(operation) != 1:
                raise ValueError("Invalid operation")

            name, params = next(iter(operation.items()))

            if name not in handlers:
                raise ValueError(
                    f"Unsupported operation: {name}"
                )

            validate_operation(name, params)

            # Validate references and geometry types.

            for key in ("target", "tool", "reference"):

                if key not in params:
                    continue

                object_id = params[key]

                if object_id not in self.objects:
                    raise ValueError(
                        f"{key.capitalize()} object "
                        f"not found: {object_id}"
                    )

                if name != "extrude":

                    if object_id in self.sketch_ids:
                        raise ValueError(
                            f"{object_id} is a 2D sketch. "
                            "Extrude it into a solid first."
                        )

            # =========================
            # OPTIONAL OPERATION OBSERVER
            # =========================

            if observer is None:

                handlers[name](params)

            else:

                observer.run_operation(
                    self,
                    name,
                    params,
                    handlers[name]
                )

            print(f"Executed: {name}")

        # =========================
        # FINAL RESULT VALIDATION
        # =========================

        result = plan["result"]

        if isinstance(result, dict):
            result = result["id"]

        if result not in self.objects:
            raise ValueError(
                f"Result object not found: {result}"
            )

        if result in self.sketch_ids:
            raise ValueError(
                "Final result is a 2D sketch. "
                "Extrusion is required."
            )

        model = self.objects[result]

        if model is None or not getattr(
            model, "is_valid", False
        ):
            raise ValueError("Invalid geometry")

        if model.volume <= 0:
            raise ValueError(
                "Model has no solid volume"
            )

        return model


# =========================
# MANUAL JSON TESTING
# =========================

if __name__ == "__main__":

    with open(
        "operations.json",
        "r",
        encoding="utf-8",
    ) as file:

        plan = json.load(file)

    engine = GeometryEngine()
    model = engine.execute(plan)

    export_stl(
        model,
        "generated_model.stl"
    )

    export_step(
        model,
        "generated_model.step"
    )

    bounds = model.bounding_box()
    center = bounds.center()

    print("\nModel generated successfully!")
    print("Volume:", model.volume)
    print("Valid geometry:", model.is_valid)
    print("Solid count:", len(model.solids()))
    print("Length:", bounds.size.X)
    print("Width:", bounds.size.Y)
    print("Height:", bounds.size.Z)

    print(
        "Center:",
        (center.X, center.Y, center.Z),
    )
