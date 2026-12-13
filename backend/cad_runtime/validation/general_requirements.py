"""Generalized natural-language CAD requirement extraction and independent B-Rep verification.

Strict design invariants:
- Never silently drops unrecognized clauses: if any non-trivial clause in a prompt
  cannot be parsed unambiguously, extraction returns status="unsupported".
- Never silently alters invalid user requirements: if every clause is understood
  but dimensions/coordinates violate geometric feasibility, extraction returns
  status="invalid_requirements" with a clear reason so the agent rejects safely.
- Reference B-Rep geometry is constructed solely from extracted user requirements,
  never from the model's candidate CAD plan.
"""

import math
import re

from build123d import Axis, Box, Cone, Cylinder, Pos, Sphere, chamfer, fillet

from ..geometry.geometry_inspector import GeometryInspector


NUM = r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)"
DIM_SEP = r"(?:\s*[xX×]\s*|\s+by\s+)"

EDGE_MAP = {
    "top": "top",
    "upper": "top",
    "bottom": "bottom",
    "lower": "bottom",
    "vertical": "vertical",
    "side": "vertical",
    "all": "all",
    "every": "all",
}


def _split_sentences(prompt: str):
    clean = " ".join(prompt.strip().split())
    if not clean:
        return []
    parts = re.split(r"(?<!\d)\.(?!\d)|;", clean)
    return [p.strip() for p in parts if p.strip()]


def _parse_edge_selector(raw: str):
    key = raw.strip().lower()
    return EDGE_MAP.get(key)


def _extract_coordinates(text: str):
    """Extract all (x, y) coordinate pairs from a clause, supporting X=a, Y=b and (a, b)."""
    coords = []
    # Match explicit X=..., Y=... (with optional 'and' or comma)
    xy_pattern = re.compile(
        rf"X\s*=\s*({NUM})\s*(?:,|\band\b|\s)+\s*Y\s*=\s*({NUM})",
        re.IGNORECASE,
    )
    for m in xy_pattern.finditer(text):
        coords.append((float(m.group(1)), float(m.group(2))))

    if coords:
        return coords

    # Match parenthesized (x, y) pairs
    paren_pattern = re.compile(
        rf"\(\s*({NUM})\s*,\s*({NUM})\s*\)",
        re.IGNORECASE,
    )
    for m in paren_pattern.finditer(text):
        coords.append((float(m.group(1)), float(m.group(2))))

    if coords:
        return coords

    # Match explicit center wording
    if re.search(
        r"\b(?:at\s+(?:the\s+)?center|centered|in\s+the\s+(?:center|middle)|at\s+the\s+origin)\b",
        text,
        re.IGNORECASE,
    ):
        return [(0.0, 0.0)]

    return []


def _parse_diameter_or_radius(text: str):
    """Return diameter in mm if diameter or radius is specified in text, else None."""
    d_patterns = [
        rf"(?:of\s+)?diameter\s*(?:of\s+)?({NUM})\s*(?:mm)?",
        rf"({NUM})\s*mm\s+diameter",
        rf"(?:Ø|ø)\s*({NUM})\s*(?:mm)?",
        rf"\b({NUM})\s*mm\s+(?:vertical\s+)?(?:through[- ]?hole|hole|drain|opening|bore)",
    ]
    for pat in d_patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            return float(m.group(1))

    r_patterns = [
        rf"(?:of\s+|with\s+)?radius\s*(?:of\s+)?({NUM})\s*(?:mm)?",
        rf"({NUM})\s*mm\s+radius",
    ]
    for pat in r_patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            return 2.0 * float(m.group(1))

    return None


class GeneralRequirementExtractor:
    """Composable parser for natural-language CAD prompts across supported operations."""

    @staticmethod
    def unsupported(message: str):
        return {
            "status": "unsupported",
            "requirements": [],
            "features": [],
            "ready_for_existing_checker": False,
            "message": message,
        }

    @staticmethod
    def invalid(message: str, spec=None):
        return {
            "status": "invalid_requirements",
            "design_type": "general_spec",
            "spec": spec,
            "requirements": [],
            "features": [],
            "ready_for_existing_checker": False,
            "message": message,
        }

    def _try_parse_explicit_boolean(self, sentences):
        """Parse explicit step-by-step boolean construction prompts (e.g. box + cylinder + move + subtract/union)."""
        if len(sentences) < 3:
            return None

        objects = {}
        moves = []
        bool_ops = []
        result_id = None

        box_re = re.compile(
            rf"^(?:create|make|build)\s+a\s+(?:rectangular\s+(?:solid|block|box)|box|plate)\s+"
            rf"named\s+([A-Za-z_]\w*)\s+(?:measuring\s+|of\s+|with\s+dimensions\s+)?"
            rf"({NUM}){DIM_SEP}({NUM}){DIM_SEP}({NUM})\s*mm"
            rf"(?:\s*,?\s*centered\s+at\s+the\s+origin)?$",
            re.IGNORECASE,
        )
        cyl_re = re.compile(
            rf"^(?:create|make|build)\s+a\s+cylinder\s+named\s+([A-Za-z_]\w*)\s+"
            rf"(?:with\s+)?(?:radius\s+({NUM})\s*mm|diameter\s+({NUM})\s*mm)\s+"
            rf"and\s+height\s+({NUM})\s*mm(?:\s*,?\s*centered\s+at\s+the\s+origin)?$",
            re.IGNORECASE,
        )
        move_re = re.compile(
            rf"^(?:move|translate)\s+(?:the\s+)?([A-Za-z_]\w*)\s+by\s+"
            rf"\[\s*({NUM})\s*,\s*({NUM})\s*,\s*({NUM})\s*\]\s*(?:mm)?$",
            re.IGNORECASE,
        )
        sub_re = re.compile(
            r"^subtract\s+(?:the\s+)?([A-Za-z_]\w*)\s+from\s+(?:the\s+)?([A-Za-z_]\w*)$",
            re.IGNORECASE,
        )
        union_re = re.compile(
            r"^(?:union|merge|join|combine)\s+(?:the\s+)?([A-Za-z_]\w*)\s+(?:and|with|into)\s+(?:the\s+)?([A-Za-z_]\w*)"
            r"(?:\s+into\s+one\s+solid)?$",
            re.IGNORECASE,
        )
        ret_re = re.compile(
            r"^return\s+(?:the\s+)?([A-Za-z_]\w*)\s+as\s+the\s+final\s+(?:solid|result|model|object)$",
            re.IGNORECASE,
        )

        for sentence in sentences:
            m = box_re.fullmatch(sentence)
            if m:
                obj_id = m.group(1)
                if obj_id in objects:
                    return self.invalid(f"Duplicate object ID in request: {obj_id}")
                objects[obj_id] = {
                    "kind": "box",
                    "length": float(m.group(2)),
                    "width": float(m.group(3)),
                    "height": float(m.group(4)),
                }
                continue

            m = cyl_re.fullmatch(sentence)
            if m:
                obj_id = m.group(1)
                if obj_id in objects:
                    return self.invalid(f"Duplicate object ID in request: {obj_id}")
                radius = float(m.group(2)) if m.group(2) is not None else float(m.group(3)) / 2.0
                objects[obj_id] = {
                    "kind": "cylinder",
                    "radius": radius,
                    "height": float(m.group(4)),
                }
                continue

            m = move_re.fullmatch(sentence)
            if m:
                moves.append({
                    "target": m.group(1),
                    "offset": [float(m.group(2)), float(m.group(3)), float(m.group(4))],
                })
                continue

            m = sub_re.fullmatch(sentence)
            if m:
                bool_ops.append({"op": "subtract", "tool": m.group(1), "target": m.group(2)})
                continue

            m = union_re.fullmatch(sentence)
            if m:
                bool_ops.append({"op": "union", "target": m.group(1), "tool": m.group(2)})
                continue

            m = ret_re.fullmatch(sentence)
            if m:
                result_id = m.group(1)
                continue

            return None

        if not objects or not bool_ops:
            return None

        if result_id is None:
            result_id = bool_ops[-1]["target"]

        if result_id not in objects:
            return self.invalid(f"Final result object '{result_id}' was not defined.")

        for obj_id, obj in objects.items():
            for key, val in obj.items():
                if key == "kind":
                    continue
                if not math.isfinite(val) or val <= 0:
                    return self.invalid(f"Object '{obj_id}' has invalid {key}: {val}")

        for mv in moves:
            if mv["target"] not in objects:
                return self.invalid(f"Moved object '{mv['target']}' was not defined.")
            if not all(math.isfinite(v) for v in mv["offset"]):
                return self.invalid(f"Invalid move offset for '{mv['target']}'.")

        for op in bool_ops:
            if op["target"] not in objects or op["tool"] not in objects:
                return self.invalid(f"Boolean references unknown object: {op}")

        spec = {
            "kind": "explicit_boolean",
            "objects": objects,
            "moves": moves,
            "booleans": bool_ops,
            "result": result_id,
        }
        return {
            "status": "extracted",
            "design_type": "general_spec",
            "units": "mm",
            "spec": spec,
            "requirements": [],
            "features": [{"type": "explicit_boolean"}],
            "ready_for_existing_checker": False,
        }

    def _parse_base_sentence(self, sentence: str):
        """Parse the first sentence describing the primary solid (and optional inline feature)."""
        # 1. Open-top hollow container / tray / box
        container_re = re.compile(
            rf"^(?:create|make|build|construct)\s+(?:a|an)\s+(?:centered\s+)?"
            rf"(?:open[- ]top\s+)?(?:hollow\s+)?(?:rectangular\s+)?"
            rf"(?:container|tray|box|enclosure)\s+"
            rf"(?:with\s+outside\s+dimensions\s+|measuring\s+|of\s+|with\s+dimensions\s+)?"
            rf"({NUM}){DIM_SEP}({NUM}){DIM_SEP}({NUM})\s*mm"
            rf"(?:\s+with\s+({NUM})\s*mm\s+(?:side\s+)?walls?\s+and\s+(?:a\s+)?({NUM})\s*mm\s+(?:floor|bottom|base))?$",
            re.IGNORECASE,
        )
        m = container_re.fullmatch(sentence)
        if m and (m.group(4) is not None or re.search(r"\b(?:container|tray|enclosure|open[- ]top|hollow)\b", sentence, re.IGNORECASE)):
            L, W, H = float(m.group(1)), float(m.group(2)), float(m.group(3))
            base = {"kind": "box", "length": L, "width": W, "height": H}
            features = []
            if m.group(4) is not None:
                features.append({
                    "type": "hollow_box",
                    "wall_thickness": float(m.group(4)),
                    "bottom_thickness": float(m.group(5)),
                })
            return base, features, None

        # 2. Rectangular box / plate / block / base, possibly followed by "with <feature>"
        box_axis_re = re.compile(
            rf"^(?:create|make|build|construct)\s+a\s+(?:solid\s+)?(?:centered\s+)?"
            rf"(?:rectangular\s+)?(?:plate|box|block|base|slab|mounting\s+plate)"
            rf"(?:\s+centered\s+at\s+the\s+origin)?\s*,?\s*"
            rf"({NUM})\s*mm\s+along\s+X\s*,?\s*"
            rf"({NUM})\s*mm\s+along\s+Y\s*(?:,|and)\s*"
            rf"({NUM})\s*mm\s+along\s+Z$",
            re.IGNORECASE,
        )
        m = box_axis_re.fullmatch(sentence)
        if m:
            return (
                {
                    "kind": "box",
                    "length": float(m.group(1)),
                    "width": float(m.group(2)),
                    "height": float(m.group(3)),
                },
                [],
                None,
            )

        cube_re = re.compile(
            rf"^(?:create|make|build|construct)\s+a\s+(?:solid\s+)?(?:centered\s+)?"
            rf"(?:({NUM})\s*mm\s+cube|cube\s+(?:of\s+side|with\s+side(?:\s+length)?|measuring)\s+({NUM})\s*mm)"
            rf"(?:\s+with\s+(.+))?$",
            re.IGNORECASE,
        )
        m = cube_re.fullmatch(sentence)
        if m:
            side = float(m.group(1) if m.group(1) is not None else m.group(2))
            trailing = m.group(3).strip() if m.group(3) else None
            return {"kind": "box", "length": side, "width": side, "height": side}, [], trailing

        box_re = re.compile(
            rf"^(?:create|make|build|construct)\s+(?:a|an)\s+(?:solid\s+)?(?:centered\s+)?"
            rf"(?:rectangular\s+)?(?:mounting\s+)?(?:plate|box|block|base|slab)"
            rf"(?:\s+centered\s+at\s+the\s+origin)?\s*,?\s*"
            rf"(?:measuring\s+|of\s+|with\s+dimensions\s+|dimensions\s+)?"
            rf"({NUM}){DIM_SEP}({NUM}){DIM_SEP}({NUM})\s*mm"
            rf"(?:\s*,?\s*centered\s+at\s+the\s+origin)?"
            rf"(?:\s*,?\s*(?:with|and)\s+(.+))?$",
            re.IGNORECASE,
        )
        m = box_re.fullmatch(sentence)
        if m:
            trailing = m.group(4).strip() if m.group(4) else None
            return (
                {
                    "kind": "box",
                    "length": float(m.group(1)),
                    "width": float(m.group(2)),
                    "height": float(m.group(3)),
                },
                [],
                trailing,
            )

        # Prefix-dimension box: "Make a 80 x 50 x 10 mm plate [with ...]"
        box_prefix_re = re.compile(
            rf"^(?:create|make|build|construct)\s+(?:a|an)\s+(?:solid\s+)?(?:centered\s+)?"
            rf"({NUM}){DIM_SEP}({NUM}){DIM_SEP}({NUM})\s*mm\s+"
            rf"(?:rectangular\s+)?(?:mounting\s+)?(?:plate|box|block|base|slab)"
            rf"(?:\s*,?\s*centered\s+at\s+the\s+origin)?"
            rf"(?:\s*,?\s*(?:with|and)\s+(.+))?$",
            re.IGNORECASE,
        )
        m = box_prefix_re.fullmatch(sentence)
        if m:
            trailing = m.group(4).strip() if m.group(4) else None
            return (
                {
                    "kind": "box",
                    "length": float(m.group(1)),
                    "width": float(m.group(2)),
                    "height": float(m.group(3)),
                },
                [],
                trailing,
            )

        # 3. Cylinder primitive
        cyl_re = re.compile(
            rf"^(?:create|make|build|construct)\s+a\s+(?:solid\s+)?(?:centered\s+)?(?:vertical\s+)?cylinder\s+"
            rf"(?:with\s+|of\s+)?"
            rf"(?:radius\s+({NUM})\s*mm|diameter\s+({NUM})\s*mm)\s+"
            rf"and\s+height\s+({NUM})\s*mm"
            rf"(?:\s*,?\s*(?:with|and)\s+(.+))?$",
            re.IGNORECASE,
        )
        m = cyl_re.fullmatch(sentence)
        if m:
            radius = float(m.group(1)) if m.group(1) is not None else float(m.group(2)) / 2.0
            trailing = m.group(4).strip() if m.group(4) else None
            return (
                {"kind": "cylinder", "radius": radius, "height": float(m.group(3))},
                [],
                trailing,
            )

        # 4. Sphere primitive
        sphere_re = re.compile(
            rf"^(?:create|make|build|construct)\s+a\s+(?:solid\s+)?(?:centered\s+)?sphere\s+"
            rf"(?:with\s+|of\s+)?"
            rf"(?:radius\s+({NUM})\s*mm|diameter\s+({NUM})\s*mm)$",
            re.IGNORECASE,
        )
        m = sphere_re.fullmatch(sentence)
        if m:
            radius = float(m.group(1)) if m.group(1) is not None else float(m.group(2)) / 2.0
            return {"kind": "sphere", "radius": radius}, [], None

        # 5. Cone / frustum primitive
        cone_re = re.compile(
            rf"^(?:create|make|build|construct)\s+a\s+(?:solid\s+)?(?:centered\s+)?"
            rf"(?:pointed\s+|truncated\s+)?cone\s+"
            rf"(?:with\s+|of\s+)?bottom\s+radius\s+({NUM})\s*mm\s*,?\s*"
            rf"(?:top\s+radius\s+({NUM})\s*mm\s*,?\s*)?"
            rf"and\s+height\s+({NUM})\s*mm$",
            re.IGNORECASE,
        )
        m = cone_re.fullmatch(sentence)
        if m:
            top_r = float(m.group(2)) if m.group(2) is not None else 0.0
            return (
                {
                    "kind": "cone",
                    "bottom_radius": float(m.group(1)),
                    "top_radius": top_r,
                    "height": float(m.group(3)),
                },
                [],
                None,
            )

        return None, [], None

    def _parse_feature_clause(self, clause: str):
        """Parse one feature/modification clause into a list of feature dicts, or None if unrecognized."""
        c = clause.strip()
        if not c:
            return []

        # Ignore explicit standalone merge confirmation sentence when previous feature is a boss/block
        if re.fullmatch(
            r"(?:then\s+)?(?:join|merge|combine|union)\s+(?:both\s+objects|them|the\s+parts|both\s+solids)\s+into\s+one\s+solid",
            c,
            re.IGNORECASE,
        ):
            return [{"type": "merge_marker"}]

        # Hollowing clause
        hollow_re = re.compile(
            rf"^(?:leave\s+the\s+top\s+open\s*,?\s*(?:use|with)\s+|hollow\s+(?:it\s+)?(?:from\s+the\s+top\s+)?with\s+)?"
            rf"(?:side\s+)?walls?\s*(?:of\s+)?({NUM})\s*mm(?:\s+thick)?\s+and\s+(?:a\s+)?"
            rf"(?:base|floor|bottom)\s*(?:of\s+)?({NUM})\s*mm(?:\s+thick)?$",
            re.IGNORECASE,
        )
        m = hollow_re.fullmatch(c)
        if m:
            return [{
                "type": "hollow_box",
                "wall_thickness": float(m.group(1)),
                "bottom_thickness": float(m.group(2)),
            }]

        hollow_re2 = re.compile(
            rf"^(?:hollow\s+(?:it\s+)?with\s+)?({NUM})\s*mm\s+(?:side\s+)?walls?\s+and\s+(?:a\s+)?({NUM})\s*mm\s+(?:floor|bottom|base)$",
            re.IGNORECASE,
        )
        m = hollow_re2.fullmatch(c)
        if m:
            return [{
                "type": "hollow_box",
                "wall_thickness": float(m.group(1)),
                "bottom_thickness": float(m.group(2)),
            }]

        # Rectangular hole pattern
        pattern_re = re.compile(
            rf"^(?:(?:add|drill|cut|create|make)\s+)?(?:a\s+)?"
            rf"({NUM})\s*[xX×]\s*({NUM})\s+(?:rectangular\s+)?(?:hole\s+pattern|grid\s+of\s+(?:vertical\s+)?(?:through[- ]?)?holes)"
            rf".*$",
            re.IGNORECASE,
        )
        m = pattern_re.fullmatch(c)
        if m:
            cx_f, cy_f = float(m.group(1)), float(m.group(2))
            diameter = _parse_diameter_or_radius(c)
            ox_m = re.search(rf"edge_offset_x\s*(?:=|of\s+)?\s*({NUM})\s*(?:mm)?", c, re.IGNORECASE)
            oy_m = re.search(rf"edge_offset_y\s*(?:=|of\s+)?\s*({NUM})\s*(?:mm)?", c, re.IGNORECASE)
            if not (ox_m and oy_m):
                xy_off = re.search(
                    rf"edge\s+offsets?\s+(?:of\s+)?({NUM})\s*mm\s+(?:in|along)\s+X\s+and\s+({NUM})\s*mm\s+(?:in|along)\s+Y",
                    c,
                    re.IGNORECASE,
                )
                if xy_off:
                    ox, oy = float(xy_off.group(1)), float(xy_off.group(2))
                else:
                    uni = re.search(rf"edge\s+offset\s+(?:of\s+)?({NUM})\s*mm", c, re.IGNORECASE)
                    if uni:
                        ox = oy = float(uni.group(1))
                    else:
                        return None
            else:
                ox, oy = float(ox_m.group(1)), float(oy_m.group(1))

            if diameter is None:
                return None

            return [{
                "type": "rectangular_hole_pattern",
                "count_x": cx_f,
                "count_y": cy_f,
                "diameter": diameter,
                "edge_offset_x": ox,
                "edge_offset_y": oy,
            }]

        # Chamfer / bevel
        chamfer_re = re.compile(
            rf"^(?:(?:first|then|also|next)\s+)?(?:chamfer|bevel)\s+"
            rf"(?:its\s+|the\s+)?(?:four\s+)?"
            rf"(top|upper|bottom|lower|vertical|side|all|every)\s+"
            rf"(?:perimeter\s+|outer\s+)?edges?\s+(?:by\s+|with\s+distance\s+|of\s+)({NUM})\s*mm$",
            re.IGNORECASE,
        )
        m = chamfer_re.fullmatch(c)
        if m:
            edges = _parse_edge_selector(m.group(1))
            if edges:
                return [{"type": "chamfer", "distance": float(m.group(2)), "edges": edges}]

        chamfer_noun_re = re.compile(
            rf"^(?:a\s+)?({NUM})\s*mm\s+(top|upper|bottom|lower|vertical|side|all)\s+"
            rf"(?:perimeter\s+)?(?:chamfer|bevel)$",
            re.IGNORECASE,
        )
        m = chamfer_noun_re.fullmatch(c)
        if m:
            edges = _parse_edge_selector(m.group(2))
            if edges:
                return [{"type": "chamfer", "distance": float(m.group(1)), "edges": edges}]

        # Fillet / round
        fillet_re = re.compile(
            rf"^(?:(?:first|then|also|next)\s+)?(?:fillet|round)\s+"
            rf"(?:its\s+|the\s+)?(?:four\s+)?"
            rf"(top|upper|bottom|lower|vertical|side|all|every)\s+"
            rf"(?:perimeter\s+|outer\s+)?edges?\s+(?:by\s+|with\s+(?:a\s+)?radius\s+(?:of\s+)?|of\s+)({NUM})\s*mm$",
            re.IGNORECASE,
        )
        m = fillet_re.fullmatch(c)
        if m:
            edges = _parse_edge_selector(m.group(1))
            if edges:
                return [{"type": "fillet", "radius": float(m.group(2)), "edges": edges}]

        fillet_noun_re = re.compile(
            rf"^(?:a\s+)?({NUM})\s*mm\s+(top|upper|bottom|lower|vertical|side|all)\s+"
            rf"(?:perimeter\s+)?(?:fillet|round(?:ing)?)$",
            re.IGNORECASE,
        )
        m = fillet_noun_re.fullmatch(c)
        if m:
            edges = _parse_edge_selector(m.group(2))
            if edges:
                return [{"type": "fillet", "radius": float(m.group(1)), "edges": edges}]

        # Combined slot + hole in a single sentence (like VARIANTS #4):
        # "Make a rectangular opening 20 x 8 mm through the full thickness at X=-15, Y=0, and a circular through-hole of diameter 10 mm at X=20, Y=0"
        combo_split = re.split(
            r",\s+and\s+(?=(?:a\s+)?(?:circular|vertical|through[- ]?hole|hole|rectangular))",
            c,
            flags=re.IGNORECASE,
        )
        if len(combo_split) > 1:
            combined = []
            for part in combo_split:
                parsed = self._parse_feature_clause(part)
                if parsed is None:
                    return None
                combined.extend(parsed)
            return combined

        # Cylindrical boss on top
        boss_cyl_re = re.compile(
            rf"^(?:(?:then|also|next)\s+)?(?:add\s+|place\s+)?(?:a\s+)?cylindrical\s+boss\s+"
            rf"(?:with\s+|of\s+)?(?:radius\s+({NUM})\s*mm|diameter\s+({NUM})\s*mm)\s+"
            rf"and\s+height\s+({NUM})\s*mm\s+"
            rf"(?:centered\s+)?on\s+top(?:\s+of\s+the\s+(?:plate|base|box|block))?"
            rf"(.*)$",
            re.IGNORECASE,
        )
        m = boss_cyl_re.fullmatch(c)
        if m:
            radius = float(m.group(1)) if m.group(1) is not None else float(m.group(2)) / 2.0
            bh = float(m.group(3))
            tail = m.group(4) or ""
            coords = _extract_coordinates(tail)
            if not coords:
                if "centered" in c.lower() or not re.search(r"[XY]\s*=|\(", tail, re.IGNORECASE):
                    coords = [(0.0, 0.0)]
                else:
                    return None
            if len(coords) != 1:
                return None
            ov_m = re.search(rf"(?:with\s+)?({NUM})\s*mm\s+overlap", tail, re.IGNORECASE)
            overlap = float(ov_m.group(1)) if ov_m else 0.0
            return [{
                "type": "boss_cylinder",
                "radius": radius,
                "height": bh,
                "x": coords[0][0],
                "y": coords[0][1],
                "overlap": overlap,
            }]

        # Also support "a cylinder of radius R mm and height H mm placed on top [and merged into one solid]"
        cyl_on_top_re = re.compile(
            rf"^(?:a\s+)?cylinder\s+(?:of\s+|with\s+)?(?:radius\s+({NUM})\s*mm|diameter\s+({NUM})\s*mm)\s+"
            rf"and\s+height\s+({NUM})\s*mm\s+(?:centered\s+)?(?:placed\s+)?on\s+top"
            rf"(?:\s+of\s+the\s+(?:plate|base|box|block))?(.*)$",
            re.IGNORECASE,
        )
        m = cyl_on_top_re.fullmatch(c)
        if m:
            radius = float(m.group(1)) if m.group(1) is not None else float(m.group(2)) / 2.0
            bh = float(m.group(3))
            tail = m.group(4) or ""
            coords = _extract_coordinates(tail)
            if not coords:
                coords = [(0.0, 0.0)]
            ov_m = re.search(rf"(?:with\s+)?({NUM})\s*mm\s+overlap", tail, re.IGNORECASE)
            overlap = float(ov_m.group(1)) if ov_m else 0.0
            return [{
                "type": "boss_cylinder",
                "radius": radius,
                "height": bh,
                "x": coords[0][0],
                "y": coords[0][1],
                "overlap": overlap,
            }]

        # Rectangular block / box on top
        boss_box_re = re.compile(
            rf"^(?:(?:then|also|next)\s+)?(?:add\s+|place\s+)?(?:a\s+)?(?:smaller\s+)?"
            rf"(?:rectangular\s+)?(?:block|box|boss)\s+(?:measuring\s+|of\s+)?"
            rf"({NUM}){DIM_SEP}({NUM}){DIM_SEP}({NUM})\s*mm\s+"
            rf"(?:centered\s+)?(?:placed\s+)?on\s+top(?:\s+of\s+the\s+(?:plate|base|box|block))?(.*)$",
            re.IGNORECASE,
        )
        m = boss_box_re.fullmatch(c)
        if m:
            tail = m.group(4) or ""
            coords = _extract_coordinates(tail)
            if not coords:
                coords = [(0.0, 0.0)]
            ov_m = re.search(rf"(?:with\s+)?({NUM})\s*mm\s+overlap", tail, re.IGNORECASE)
            overlap = float(ov_m.group(1)) if ov_m else 0.0
            return [{
                "type": "boss_box",
                "length": float(m.group(1)),
                "width": float(m.group(2)),
                "height": float(m.group(3)),
                "x": coords[0][0],
                "y": coords[0][1],
                "overlap": overlap,
            }]

        # Rectangular through-slot / opening / cutout
        if re.search(r"\b(?:rectangular\s+)?(?:through[- ]?slot|slot|rectangular\s+opening|rectangular\s+cutout|rectangular\s+cut)\b", c, re.IGNORECASE):
            dim_m = re.search(rf"({NUM}){DIM_SEP}({NUM})\s*mm", c, re.IGNORECASE)
            coords = _extract_coordinates(c)
            if dim_m and coords:
                sl, sw = float(dim_m.group(1)), float(dim_m.group(2))
                return [
                    {
                        "type": "rectangular_through_slot",
                        "length": sl,
                        "width": sw,
                        "x": x,
                        "y": y,
                    }
                    for x, y in coords
                ]
            return None

        # Cylindrical through-hole(s) or floor drain(s)
        if re.search(r"\b(?:through[- ]?hole|hole|holes|drain|drainage\s+hole|circular\s+opening|bore)\b", c, re.IGNORECASE):
            # Reject blind / partial-depth / horizontal / counterbored holes as unsupported
            if re.search(r"\b(?:blind|partial|depth|deep|horizontal|counterbore|countersink|threaded|along\s+[XY])\b", c, re.IGNORECASE):
                return None

            diameter = _parse_diameter_or_radius(c)
            coords = _extract_coordinates(c)
            if diameter is not None and coords:
                is_drain = bool(re.search(r"\b(?:drain|drainage|floor|bottom)\b", c, re.IGNORECASE))
                return [
                    {
                        "type": "floor_drain" if is_drain else "cylindrical_through_hole",
                        "diameter": diameter,
                        "x": x,
                        "y": y,
                    }
                    for x, y in coords
                ]
            return None

        return None

    def _validate_spec(self, base, features):
        """Strictly validate geometric feasibility. Returns error string or None."""
        kind = base["kind"]

        # Positive finite dimensions on base
        for key, val in base.items():
            if key == "kind":
                continue
            if not math.isfinite(val):
                return f"Base {key} must be finite."
            if kind == "cone" and key == "top_radius":
                if val < 0:
                    return "Cone top_radius cannot be negative."
            elif val <= 0:
                return f"Base {key} must be positive (got {val})."

        if kind != "box" and features:
            # Allow centered through-hole in cylinder, otherwise keep conservative
            for feat in features:
                if not (
                    kind == "cylinder"
                    and feat["type"] == "cylindrical_through_hole"
                ):
                    return None  # treat as unsupported rather than invalid unless clearly invalid

        if kind == "cylinder":
            for feat in features:
                if feat["type"] == "cylindrical_through_hole":
                    d = feat["diameter"]
                    if not math.isfinite(d) or d <= 0:
                        return "Hole diameter must be positive."
                    r = d / 2.0
                    dist = math.hypot(feat["x"], feat["y"])
                    if dist + r >= base["radius"]:
                        return (
                            f"Hole of diameter {d} mm at ({feat['x']}, {feat['y']}) "
                            f"does not fit inside cylinder radius {base['radius']} mm."
                        )
            return None

        if kind != "box":
            return None

        L, W, H = base["length"], base["width"], base["height"]
        hollow = None
        top_margin_x = 0.0
        top_margin_y = 0.0
        cuts = []

        for feat in features:
            ftype = feat["type"]

            if ftype == "hollow_box":
                if hollow is not None:
                    return "Multiple hollow_box operations on the same body are invalid."
                wall = feat["wall_thickness"]
                bottom = feat["bottom_thickness"]
                if not (math.isfinite(wall) and math.isfinite(bottom)):
                    return "Wall and bottom thickness must be finite."
                if wall <= 0 or bottom <= 0:
                    return "Wall and bottom thickness must be positive."
                if wall * 2 >= min(L, W):
                    return (
                        f"Wall thickness {wall} mm is too large for {L} x {W} mm container."
                    )
                if bottom >= H:
                    return (
                        f"Floor thickness {bottom} mm must be smaller than height {H} mm."
                    )
                hollow = feat

            elif ftype in ("chamfer", "fillet"):
                amount = feat["distance"] if ftype == "chamfer" else feat["radius"]
                if not math.isfinite(amount) or amount <= 0:
                    return f"{ftype.capitalize()} amount must be positive."
                edges = feat["edges"]
                limit = min(H, L / 2.0, W / 2.0) if edges in ("top", "bottom") else min(L / 2.0, W / 2.0, H / 2.0)
                if amount >= limit:
                    return (
                        f"{ftype.capitalize()} of {amount} mm is too large for {L} x {W} x {H} mm solid."
                    )
                if edges in ("top", "bottom", "all"):
                    top_margin_x = max(top_margin_x, amount)
                    top_margin_y = max(top_margin_y, amount)

            elif ftype in ("cylindrical_through_hole", "floor_drain"):
                d = feat["diameter"]
                x, y = feat["x"], feat["y"]
                if not all(math.isfinite(v) for v in (d, x, y)) or d <= 0:
                    return f"Invalid hole parameters: diameter={d}, x={x}, y={y}."
                r = d / 2.0
                margin_x = hollow["wall_thickness"] if hollow else top_margin_x
                margin_y = hollow["wall_thickness"] if hollow else top_margin_y
                if abs(x) + r >= L / 2.0 - margin_x or abs(y) + r >= W / 2.0 - margin_y:
                    return (
                        f"Hole of diameter {d} mm at ({x}, {y}) exceeds valid interior bounds "
                        f"of {L} x {W} mm body."
                    )
                cuts.append(("circle", x, y, r))

            elif ftype == "rectangular_through_slot":
                sl, sw, x, y = feat["length"], feat["width"], feat["x"], feat["y"]
                if not all(math.isfinite(v) for v in (sl, sw, x, y)) or min(sl, sw) <= 0:
                    return f"Invalid slot parameters: {sl} x {sw} at ({x}, {y})."
                margin_x = hollow["wall_thickness"] if hollow else top_margin_x
                margin_y = hollow["wall_thickness"] if hollow else top_margin_y
                if abs(x) + sl / 2.0 >= L / 2.0 - margin_x or abs(y) + sw / 2.0 >= W / 2.0 - margin_y:
                    return (
                        f"Slot {sl} x {sw} mm at ({x}, {y}) exceeds valid interior bounds "
                        f"of {L} x {W} mm body."
                    )
                cuts.append(("rect", x, y, sl / 2.0, sw / 2.0))

            elif ftype == "rectangular_hole_pattern":
                cx, cy = feat["count_x"], feat["count_y"]
                d, ox, oy = feat["diameter"], feat["edge_offset_x"], feat["edge_offset_y"]
                if not all(math.isfinite(v) for v in (cx, cy, d, ox, oy)):
                    return "Invalid hole pattern parameters."
                if cx != int(cx) or cy != int(cy):
                    return "Pattern counts count_x and count_y must be integers."
                cx, cy = int(cx), int(cy)
                feat["count_x"], feat["count_y"] = cx, cy
                if cx < 2 or cy < 2:
                    return f"rectangular_hole_pattern requires count_x >= 2 and count_y >= 2 (got {cx}x{cy})."
                if cx * cy > 100:
                    return f"Pattern hole count {cx * cy} exceeds maximum of 100."
                if d <= 0:
                    return "Hole pattern diameter must be positive."
                r = d / 2.0
                if not (r < ox < L / 2.0):
                    return f"edge_offset_x={ox} mm invalid for diameter {d} mm and length {L} mm."
                if not (r < oy < W / 2.0):
                    return f"edge_offset_y={oy} mm invalid for diameter {d} mm and width {W} mm."
                step_x = (L - 2.0 * ox) / (cx - 1)
                step_y = (W - 2.0 * oy) / (cy - 1)
                if step_x <= 2.0 * r or step_y <= 2.0 * r:
                    return "Pattern holes overlap or touch."

            elif ftype == "boss_cylinder":
                r, bh, x, y, ov = feat["radius"], feat["height"], feat["x"], feat["y"], feat["overlap"]
                if not all(math.isfinite(v) for v in (r, bh, x, y, ov)):
                    return "Invalid boss parameters."
                if r <= 0 or bh <= 0:
                    return "Boss radius and height must be positive."
                if ov < 0 or ov >= min(H, bh):
                    return f"Boss overlap {ov} mm must satisfy 0 <= overlap < min({H}, {bh})."
                if abs(x) + r > L / 2.0 or abs(y) + r > W / 2.0:
                    return f"Cylindrical boss at ({x}, {y}) radius {r} mm extends outside {L} x {W} mm base."

            elif ftype == "boss_box":
                bl, bw, bh, x, y, ov = (
                    feat["length"],
                    feat["width"],
                    feat["height"],
                    feat["x"],
                    feat["y"],
                    feat["overlap"],
                )
                if not all(math.isfinite(v) for v in (bl, bw, bh, x, y, ov)):
                    return "Invalid stacked block parameters."
                if min(bl, bw, bh) <= 0:
                    return "Stacked block dimensions must be positive."
                if ov < 0 or ov >= min(H, bh):
                    return f"Block overlap {ov} mm must satisfy 0 <= overlap < min({H}, {bh})."
                if abs(x) + bl / 2.0 > L / 2.0 or abs(y) + bw / 2.0 > W / 2.0:
                    return f"Stacked block at ({x}, {y}) extends outside {L} x {W} mm base."

        # Check pairwise non-overlap among explicit holes & slots
        for i in range(len(cuts)):
            for j in range(i + 1, len(cuts)):
                a, b = cuts[i], cuts[j]
                if a[0] == "circle" and b[0] == "circle":
                    if math.hypot(a[1] - b[1], a[2] - b[2]) <= a[3] + b[3]:
                        return "Requested circular holes overlap or touch."
                elif a[0] == "rect" and b[0] == "rect":
                    if abs(a[1] - b[1]) <= a[3] + b[3] and abs(a[2] - b[2]) <= a[4] + b[4]:
                        return "Requested rectangular slots overlap or touch."
                else:
                    circ = a if a[0] == "circle" else b
                    rect = b if a[0] == "circle" else a
                    dx = max(abs(circ[1] - rect[1]) - rect[3], 0.0)
                    dy = max(abs(circ[2] - rect[2]) - rect[4], 0.0)
                    if math.hypot(dx, dy) <= circ[3]:
                        return "Requested slot and hole overlap or touch."

        return None

    def extract(self, prompt: str):
        if not isinstance(prompt, str) or not prompt.strip():
            return self.unsupported("Empty prompt")

        sentences = _split_sentences(prompt)
        if not sentences:
            return self.unsupported("Empty prompt")

        # Explicit step-by-step boolean construction (e.g. Test 4)
        explicit = self._try_parse_explicit_boolean(sentences)
        if explicit is not None:
            return explicit

        base, features, trailing = self._parse_base_sentence(sentences[0])
        if base is None:
            return self.unsupported("Unrecognized base geometry description")

        remaining_clauses = []
        if trailing:
            remaining_clauses.append(trailing)
        remaining_clauses.extend(sentences[1:])

        has_boss = False
        for clause in remaining_clauses:
            parsed = self._parse_feature_clause(clause)
            if parsed is None:
                return self.unsupported(f"Unsupported or ambiguous clause: {clause}")
            for feat in parsed:
                if feat["type"] == "merge_marker":
                    if not has_boss:
                        return self.unsupported("Merge clause without a stacked solid")
                    continue
                if feat["type"] in ("boss_cylinder", "boss_box"):
                    has_boss = True
                features.append(feat)

        # Conservative check: non-box primitives with complex unsupported modifiers stay unsupported
        if base["kind"] != "box" and features:
            if not (
                base["kind"] == "cylinder"
                and all(f["type"] == "cylindrical_through_hole" for f in features)
            ):
                return self.unsupported("Unsupported feature combination on non-box primitive")

        invalid_reason = self._validate_spec(base, features)
        if invalid_reason is not None:
            return self.invalid(invalid_reason, spec={"base": base, "features": features})

        spec = {"kind": "parametric", "base": base, "features": features}
        return {
            "status": "extracted",
            "design_type": "general_spec",
            "units": "mm",
            "spec": spec,
            "requirements": [],
            "features": [{"type": f["type"]} for f in features],
            "ready_for_existing_checker": False,
        }


class GeneralGeometryVerifier:
    """Independently constructs expected B-Rep from general_spec and verifies actual shape."""

    def __init__(self, tolerance=0.001):
        self.tolerance = float(tolerance)
        self.inspector = GeometryInspector()

    @staticmethod
    def _volume_of(shape):
        if shape is None:
            return 0.0
        if isinstance(shape, (list, tuple)):
            return sum(GeneralGeometryVerifier._volume_of(s) for s in shape)
        return float(shape.volume)

    @staticmethod
    def _select_edges(model, selector):
        edges = model.edges()
        if selector == "all":
            return edges
        if selector == "vertical":
            return edges.filter_by(Axis.Z)
        if selector == "top":
            return edges.group_by(Axis.Z)[-1]
        if selector == "bottom":
            return edges.group_by(Axis.Z)[0]
        raise ValueError(f"Unsupported edge selector: {selector}")

    def build_reference_and_probes(self, spec):
        """Construct the independent reference solid and feature void probes from spec."""
        probes = []

        if spec["kind"] == "explicit_boolean":
            shapes = {}
            for obj_id, obj in spec["objects"].items():
                if obj["kind"] == "box":
                    shapes[obj_id] = Box(obj["length"], obj["width"], obj["height"])
                elif obj["kind"] == "cylinder":
                    shapes[obj_id] = Cylinder(obj["radius"], obj["height"])
            for mv in spec["moves"]:
                dx, dy, dz = mv["offset"]
                shapes[mv["target"]] = shapes[mv["target"]].translate((dx, dy, dz))
            for op in spec["booleans"]:
                if op["op"] == "subtract":
                    before = shapes[op["target"]]
                    tool = shapes[op["tool"]]
                    probes.append({
                        "type": "subtract_void",
                        "label": f"subtract({op['target']}, {op['tool']})",
                        "void": before & tool,
                    })
                    shapes[op["target"]] = before - tool
                elif op["op"] == "union":
                    shapes[op["target"]] = shapes[op["target"]] + shapes[op["tool"]]
            return shapes[spec["result"]], probes

        base = spec["base"]
        kind = base["kind"]
        if kind == "box":
            expected = Box(base["length"], base["width"], base["height"])
        elif kind == "cylinder":
            expected = Cylinder(base["radius"], base["height"])
        elif kind == "sphere":
            expected = Sphere(base["radius"])
        elif kind == "cone":
            if base["bottom_radius"] == base["top_radius"]:
                expected = Cylinder(base["bottom_radius"], base["height"])
            else:
                expected = Cone(base["bottom_radius"], base["top_radius"], base["height"])
        else:
            raise ValueError(f"Unsupported base kind: {kind}")

        for idx, feat in enumerate(spec["features"], start=1):
            ftype = feat["type"]
            bbox = expected.bounding_box()
            cut_h = bbox.size.Z + 2.0
            center_z = bbox.center().Z

            if ftype == "hollow_box":
                L, W, H = base["length"], base["width"], base["height"]
                wall, bottom = feat["wall_thickness"], feat["bottom_thickness"]
                cavity_h = H - bottom + 1.0
                cavity_z = bbox.min.Z + bottom + cavity_h / 2.0
                cavity = Pos(bbox.center().X, bbox.center().Y, cavity_z) * Box(
                    L - 2.0 * wall, W - 2.0 * wall, cavity_h
                )
                void = expected & cavity
                probes.append({"type": "open_top_container", "label": "inner cavity", "void": void})
                expected = expected - cavity

            elif ftype == "chamfer":
                selected = self._select_edges(expected, feat["edges"])
                expected = chamfer(selected, length=feat["distance"])

            elif ftype == "fillet":
                selected = self._select_edges(expected, feat["edges"])
                expected = fillet(selected, radius=feat["radius"])

            elif ftype in ("cylindrical_through_hole", "floor_drain"):
                r = feat["diameter"] / 2.0
                cutter = Pos(feat["x"], feat["y"], center_z) * Cylinder(r, cut_h)
                void = expected & cutter
                probes.append({
                    "type": ftype,
                    "label": f"{ftype} #{idx} (d={feat['diameter']} at X={feat['x']}, Y={feat['y']})",
                    "diameter": feat["diameter"],
                    "center": {"x": feat["x"], "y": feat["y"]},
                    "void": void,
                })
                expected = expected - cutter

            elif ftype == "rectangular_through_slot":
                cutter = Pos(feat["x"], feat["y"], center_z) * Box(
                    feat["length"], feat["width"], cut_h
                )
                void = expected & cutter
                probes.append({
                    "type": ftype,
                    "label": f"slot #{idx} ({feat['length']}x{feat['width']} at X={feat['x']}, Y={feat['y']})",
                    "length": feat["length"],
                    "width": feat["width"],
                    "center": {"x": feat["x"], "y": feat["y"]},
                    "void": void,
                })
                expected = expected - cutter

            elif ftype == "rectangular_hole_pattern":
                r = feat["diameter"] / 2.0
                cx, cy = int(feat["count_x"]), int(feat["count_y"])
                ox, oy = feat["edge_offset_x"], feat["edge_offset_y"]
                start_x, end_x = bbox.min.X + ox, bbox.max.X - ox
                start_y, end_y = bbox.min.Y + oy, bbox.max.Y - oy
                step_x = (end_x - start_x) / (cx - 1)
                step_y = (end_y - start_y) / (cy - 1)
                for i in range(cx):
                    for j in range(cy):
                        hx = start_x + i * step_x
                        hy = start_y + j * step_y
                        cutter = Pos(hx, hy, center_z) * Cylinder(r, cut_h)
                        void = expected & cutter
                        probes.append({
                            "type": "pattern_hole",
                            "label": f"pattern hole ({i},{j}) d={feat['diameter']} at ({hx:.2f}, {hy:.2f})",
                            "center": {"x": hx, "y": hy},
                            "void": void,
                        })
                        expected = expected - cutter

            elif ftype == "boss_cylinder":
                z = bbox.max.Z - feat["overlap"] + feat["height"] / 2.0
                boss = Pos(feat["x"], feat["y"], z) * Cylinder(feat["radius"], feat["height"])
                expected = expected + boss

            elif ftype == "boss_box":
                z = bbox.max.Z - feat["overlap"] + feat["height"] / 2.0
                boss = Pos(feat["x"], feat["y"], z) * Box(
                    feat["length"], feat["width"], feat["height"]
                )
                expected = expected + boss

        return expected, probes

    def verify(self, shape, extracted):
        expected, probes = self.build_reference_and_probes(extracted["spec"])

        actual_info = self.inspector.inspect(shape)
        expected_info = self.inspector.inspect(expected)

        actual_volume = self._volume_of(shape)
        expected_volume = self._volume_of(expected)

        shared = self._volume_of(shape & expected)
        missing = max(0.0, expected_volume - shared)
        extra = max(0.0, actual_volume - shared)
        union = actual_volume + expected_volume - shared
        iou = min(1.0, max(0.0, shared / union)) if union > 0 else 0.0

        feature_reports = []
        all_probes_clear = True
        for probe in probes:
            remaining = self._volume_of(shape & probe["void"])
            passed = remaining <= self.tolerance
            if not passed:
                all_probes_clear = False
            entry = {
                "type": probe["type"],
                "label": probe["label"],
                "remaining_material_volume": round(remaining, 4),
                "passed": passed,
            }
            if "center" in probe:
                entry["center"] = probe["center"]
            if "diameter" in probe:
                entry["diameter"] = probe["diameter"]
            feature_reports.append(entry)

        checks = {
            "valid_geometry": actual_info["is_valid"],
            "single_solid": actual_info["solid_count"] == 1,
            "correct_dimensions": all(
                abs(actual_info["dimensions"][axis] - expected_info["dimensions"][axis])
                <= self.tolerance
                for axis in ("x", "y", "z")
            ),
            "correct_volume": abs(actual_volume - expected_volume) <= self.tolerance,
            "features_clear": all_probes_clear,
            "geometry_match": missing <= self.tolerance and extra <= self.tolerance,
        }

        errors = [
            f"Geometry check failed: {name}"
            for name, passed in checks.items()
            if not passed
        ]
        for frow in feature_reports:
            if not frow["passed"]:
                errors.append(
                    f"Feature not clear: {frow['label']} "
                    f"(remaining material {frow['remaining_material_volume']} mm3)"
                )

        if not checks["correct_dimensions"]:
            errors.append(
                f"Expected dimensions ({expected_info['dimensions']['x']:.2f}, "
                f"{expected_info['dimensions']['y']:.2f}, {expected_info['dimensions']['z']:.2f}) mm, "
                f"got ({actual_info['dimensions']['x']:.2f}, "
                f"{actual_info['dimensions']['y']:.2f}, {actual_info['dimensions']['z']:.2f}) mm."
            )

        success = all(checks.values())
        return {
            "success": success,
            "status": "passed" if success else "failed",
            "requirements": checks,
            "features": feature_reports,
            "geometry": actual_info,
            "expected_dimensions": expected_info["dimensions"],
            "material_comparison": {
                "strict_iou": iou,
                "actual_volume": actual_volume,
                "expected_volume": expected_volume,
                "missing_material": missing,
                "extra_material": extra,
            },
            "errors": errors,
        }
