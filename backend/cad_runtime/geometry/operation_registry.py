
import math


def operation(required, description, optional=()):
    return {
        "required": list(required),
        "optional": list(optional),
        "description": description,
    }


OPERATIONS = {
    # PRIMITIVE SHAPES

    "create_box": operation(
        ["id", "length", "width", "height"],
        "Creates a rectangular solid initially centered at the origin. "
        "Use move or place_on_top to position off-center.",
        ["position"],
    ),

    "create_cylinder": operation(
        ["id", "radius", "height"],
        "Creates a cylinder aligned along Z, initially centered at the origin. "
        "Use move or place_on_top to position off-center.",
        ["position"],
    ),

    "create_sphere": operation(
        ["id", "radius"],
        "Creates a solid sphere initially centered at the origin. "
        "Use move or place_on_top to position off-center.",
        ["position"],
    ),

    "create_cone": operation(
        ["id", "bottom_radius", "top_radius", "height"],
        "Creates a cone aligned along Z, initially centered at the origin. "
        "Top radius may be zero for a pointed cone. "
        "Use move or place_on_top to position off-center.",
        ["position"],
    ),

    # BOOLEAN OPERATIONS

    "union": operation(
        ["target", "tool"],
        "Combines two solids. "
        "The target keeps its original ID.",
    ),

    "subtract": operation(
        ["target", "tool"],
        "Subtracts tool geometry from target. "
        "The target keeps its original ID.",
    ),

    "intersect": operation(
        ["target", "tool"],
        "Keeps overlapping geometry. "
        "The target keeps its original ID.",
    ),

    # HOLE OPERATIONS

    "through_hole": operation(
        ["target", "diameter", "location"],
        "Creates a vertical through hole along Z at the target bounding box center ONLY. "
        "Location must be center. For off-center holes, create a cylinder, move it to [x, y, center_z], and subtract it. "
        "Apply after union for a hole through the entire combined model.",
    ),

    "rectangular_hole_pattern": operation(
        [
            "target",
            "diameter",
            "count_x",
            "count_y",
            "edge_offset_x",
            "edge_offset_y",
        ],
        "Creates a rectangular grid of through holes. "
        "Both count_x and count_y must be integers >= 2 (never use for a single hole or 1D row). "
        "Maximum total is 100 holes. "
        "Offsets measure distances from outer hole centers to bounding box edges.",
    ),

    # HOLLOWING

    "hollow_box": operation(
        ["target", "wall_thickness", "bottom_thickness"],
        "Creates an open-top hollow rectangular box. "
        "Target must be an unmodified rectangular box.",
    ),

    # RELATIVE POSITIONING

    "place_on_top": operation(
        ["target", "reference"],
        "Places target directly on top of reference. "
        "Aligns bounding box centers along X and Y. "
        "Target bottom touches reference top. "
        "Preserves dimensions and IDs. "
        "Does not automatically merge objects. "
        "Use union afterward when required.",
    ),

    # TRANSFORMATIONS

    "move": operation(
        ["target", "offset"],
        "Translates a solid relative to its current position. "
        "Offset is [dx, dy, dz] in millimeters. "
        "Values may be negative, zero or positive.",
    ),

    "rotate": operation(
        ["target", "axis", "angle"],
        "Rotates a solid around its bounding box center. "
        "Axis must be X, Y or Z. "
        "Angle is measured in degrees.",
    ),

    "scale": operation(
        ["target", "factor"],
        "Uniformly scales a solid around its bounding "
        "box center. Factor must be positive.",
    ),

    # FINISHING OPERATIONS

    "fillet": operation(
        ["target", "radius", "edges"],
        "Rounds selected edges using a positive radius. "
        "Edge selector: all, vertical, top or bottom.",
    ),

    "chamfer": operation(
        ["target", "distance", "edges"],
        "Bevels selected edges using a positive distance. "
        "Edge selector: all, vertical, top or bottom.",
    ),

    # 2D SKETCHING

    "sketch_rectangle": operation(
        ["id", "length", "width"],
        "Creates a 2D rectangular profile on the XY plane. "
        "Length is along X and width is along Y. "
        "Centered at the origin. "
        "Must be extruded before becoming a solid.",
    ),

    "sketch_circle": operation(
        ["id", "radius"],
        "Creates a 2D circular profile on the XY plane. "
        "Centered at the origin. "
        "Must be extruded before becoming a solid.",
    ),

    "sketch_polygon": operation(
        ["id", "points"],
        "Creates a custom closed 2D polygon on the XY plane. "
        "Points are ordered pairs [[x1,y1],[x2,y2],...]. "
        "These are local profile coordinates in millimeters. "
        "At least 3 distinct points are required. "
        "Maximum 64 points. "
        "Do not repeat the first point at the end. "
        "Do not use self-intersecting polygons. "
        "Supports concave shapes such as L and T profiles.",
    ),

    # SOLID GENERATION

    "extrude": operation(
        ["target", "amount"],
        "Extrudes an existing 2D sketch along positive Z. "
        "Amount is the extrusion distance in millimeters. "
        "The sketch starts at Z=0. "
        "Converts the sketch into a 3D solid. "
        "The solid keeps the same target ID. "
        "The final result must be a 3D solid.",
    ),
}


def describe_operations():
    descriptions = []

    for name, spec in OPERATIONS.items():
        descriptions.append(
            f"Operation: {name}\n"
            f"Required parameters: "
            f"{', '.join(spec['required'])}\n"
            f"Optional parameters: "
            f"{', '.join(spec['optional']) or 'None'}\n"
            f"Description: {spec['description']}"
        )

    return "\n\n".join(descriptions)


# =========================
# PARAMETER SCHEMAS
# =========================

def parameter_schema(param):
    if param in ("id", "target", "tool", "reference"):
        return {
            "type": "string",
            "minLength": 1,
        }

    if param == "location":
        return {
            "type": "string",
            "enum": ["center"],
        }

    if param == "axis":
        return {
            "type": "string",
            "enum": ["X", "Y", "Z"],
        }

    if param == "edges":
        return {
            "type": "string",
            "enum": ["all", "vertical", "top", "bottom"],
        }

    if param in ("position", "offset"):
        return {
            "type": "array",
            "items": {"type": "number"},
            "minItems": 3,
            "maxItems": 3,
        }

    if param == "points":
        return {
            "type": "array",
            "minItems": 3,
            "maxItems": 64,
            "items": {
                "type": "array",
                "items": {"type": "number"},
                "minItems": 2,
                "maxItems": 2,
            },
        }

    if param in ("count_x", "count_y"):
        return {
            "type": "integer",
            "minimum": 2,
        }

    if param == "angle":
        return {"type": "number"}

    if param == "top_radius":
        return {
            "type": "number",
            "minimum": 0,
        }

    return {
        "type": "number",
        "exclusiveMinimum": 0,
    }


# =========================
# RUNTIME VALIDATION
# =========================

def is_number(value):
    return (
        type(value) in (int, float)
        and math.isfinite(value)
    )


def validate_parameter(name, value, schema):
    expected_type = schema["type"]

    if expected_type == "string":
        if not isinstance(value, str) or not value.strip():
            raise ValueError(
                f"{name} must be a non-empty string"
            )

        if "enum" in schema and value not in schema["enum"]:
            raise ValueError(
                f"{name} must be one of {schema['enum']}"
            )

    elif expected_type == "number":
        if not is_number(value):
            raise ValueError(
                f"{name} must be a finite number"
            )

        if "exclusiveMinimum" in schema:
            if value <= schema["exclusiveMinimum"]:
                raise ValueError(f"{name} must be positive")

        if "minimum" in schema:
            if value < schema["minimum"]:
                raise ValueError(
                    f"{name} must be at least "
                    f"{schema['minimum']}"
                )

    elif expected_type == "integer":
        if type(value) is not int:
            raise ValueError(f"{name} must be an integer")

        if value < schema.get("minimum", value):
            raise ValueError(f"{name} is below its minimum")

    elif expected_type == "array":
        if not isinstance(value, list):
            raise ValueError(f"{name} must be an array")

        if len(value) < schema.get("minItems", 0):
            raise ValueError(f"{name} has too few items")

        if len(value) > schema.get("maxItems", len(value)):
            raise ValueError(f"{name} has too many items")

        for index, item in enumerate(value):
            validate_parameter(
                f"{name}[{index}]",
                item,
                schema["items"],
            )


def validate_operation(name, params):
    if name not in OPERATIONS:
        raise ValueError(f"Unsupported operation: {name}")

    if not isinstance(params, dict):
        raise ValueError(f"Invalid parameters for {name}")

    spec = OPERATIONS[name]

    required = set(spec["required"])
    optional = set(spec["optional"])
    provided = set(params)

    missing = required - provided
    unexpected = provided - required - optional

    if missing:
        raise ValueError(
            f"{name}: Missing parameters {sorted(missing)}"
        )

    if unexpected:
        raise ValueError(
            f"{name}: Unexpected parameters "
            f"{sorted(unexpected)}"
        )

    for param, value in params.items():
        validate_parameter(
            param,
            value,
            parameter_schema(param),
        )


# =========================
# JSON SCHEMA GENERATION
# =========================

def build_plan_schema(allow_position=False):
    operation_schemas = []

    for name, spec in OPERATIONS.items():
        optional_params = [
            param
            for param in spec["optional"]
            if allow_position or param != "position"
        ]
        properties = {
            param: parameter_schema(param)
            for param in spec["required"] + optional_params
        }

        operation_schemas.append({
            "type": "object",
            "properties": {
                name: {
                    "type": "object",
                    "properties": properties,
                    "required": spec["required"],
                    "additionalProperties": False,
                }
            },
            "required": [name],
            "additionalProperties": False,
        })

    return {
        "anyOf": [
            {
                "type": "object",
                "properties": {
                    "operations": {
                        "type": "array",
                        "items": {
                            "anyOf": operation_schemas,
                        },
                        "minItems": 1,
                    },
                    "result": {
                        "type": "string",
                        "minLength": 1,
                    },
                },
                "required": ["operations", "result"],
                "additionalProperties": False,
            },
            {
                "type": "object",
                "properties": {
                    "error": {
                        "type": "string",
                        "minLength": 1,
                    },
                },
                "required": ["error"],
                "additionalProperties": False,
            },
        ]
    }


def build_tool_plan_schema():
    numeric_or_ref = {
        "anyOf": [
            {"type": "number"},
            {
                "type": "object",
                "properties": {
                    "ref": {
                        "type": "integer",
                        "minimum": 1,
                    }
                },
                "required": ["ref"],
                "additionalProperties": False,
            },
        ]
    }

    return {
        "type": "object",
        "properties": {
            "steps": {
                "type": "array",
                "minItems": 1,
                "maxItems": 6,
                "items": {
                    "anyOf": [
                        {
                            "type": "object",
                            "properties": {
                                "tool": {"const": "calculate"},
                                "arguments": {
                                    "type": "object",
                                    "properties": {
                                        "operation": {
                                            "type": "string",
                                            "enum": [
                                                "diameter_to_radius",
                                                "radius_to_diameter",
                                                "percentage_to_scale",
                                                "add",
                                                "subtract",
                                                "multiply",
                                                "divide",
                                            ],
                                        },
                                        "values": {
                                            "type": "array",
                                            "items": numeric_or_ref,
                                            "minItems": 1,
                                            "maxItems": 2,
                                        },
                                    },
                                    "required": ["operation", "values"],
                                    "additionalProperties": False,
                                },
                            },
                            "required": ["tool", "arguments"],
                            "additionalProperties": False,
                        },
                        {
                            "type": "object",
                            "properties": {
                                "tool": {"const": "cylindrical_cut"},
                                "arguments": {
                                    "type": "object",
                                    "properties": {
                                        "diameter": numeric_or_ref,
                                        "x": numeric_or_ref,
                                        "y": numeric_or_ref,
                                        "margin": numeric_or_ref,
                                    },
                                    "required": ["diameter", "x", "y"],
                                    "additionalProperties": False,
                                },
                            },
                            "required": ["tool", "arguments"],
                            "additionalProperties": False,
                        },
                        {
                            "type": "object",
                            "properties": {
                                "tool": {"const": "rectangular_cut"},
                                "arguments": {
                                    "type": "object",
                                    "properties": {
                                        "length": numeric_or_ref,
                                        "width": numeric_or_ref,
                                        "x": numeric_or_ref,
                                        "y": numeric_or_ref,
                                        "margin": numeric_or_ref,
                                    },
                                    "required": ["length", "width", "x", "y"],
                                    "additionalProperties": False,
                                },
                            },
                            "required": ["tool", "arguments"],
                            "additionalProperties": False,
                        },
                        {
                            "type": "object",
                            "properties": {
                                "tool": {"const": "place_on_top"},
                                "arguments": {
                                    "type": "object",
                                    "properties": {
                                        "x": numeric_or_ref,
                                        "y": numeric_or_ref,
                                        "overlap": numeric_or_ref,
                                    },
                                    "required": ["x", "y", "overlap"],
                                    "additionalProperties": False,
                                },
                            },
                            "required": ["tool", "arguments"],
                            "additionalProperties": False,
                        },
                    ]
                },
            }
        },
        "required": ["steps"],
        "additionalProperties": False,
    }
