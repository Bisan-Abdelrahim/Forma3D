"""Small authoring helpers for original offline CAD lessons."""

from dataclasses import dataclass
from typing import Callable

from ..pilot import dim, part, probe


@dataclass(frozen=True)
class Family:
    key: str
    strategy: str
    complexity: str
    name: str
    parameter: str
    initial: float
    edited: float
    description: str
    option_description: str
    edit_description: str
    design: Callable
    rules: Callable
    failure: str
    extra_edit: str | None = None


def parametric(name, parameter, value, initial, edited, source, components, option, optional_text):
    return {
        "name": name, "source": source,
        "parameters": [
            {"id": parameter, "name": parameter.replace("_", " ").capitalize(), "type": "number",
             "value": value, "unit": "mm", "min": min(initial, edited), "max": max(initial, edited)},
            {"id": "include_feature", "name": optional_text, "type": "boolean", "value": option},
        ],
        "components": components,
    }


def solid(key, strategy, complexity, name, parameter, initial, edited, description,
          option_description, edit_description, body, subtract, dimensions, witnesses,
          option_witness, *, failure="missing_feature"):
    """Describe one solid and an explicitly authored functional cutout variant."""
    code = f"difference() {{\n  union() {{\n{body}\n  }}\n  if ($forma_include_feature) {{\n{subtract}\n  }}\n}}"

    def design(value, option):
        return parametric(name, parameter, value, initial, edited, "",
                          [part(key, name, source=code)], option, "Include functional cutout")

    def rules(value, option):
        checks = [dim(key, *dimensions(value))]
        for start, end, occupied in (witnesses(value) if callable(witnesses) else witnesses):
            checks.append(probe(key, start, end, occupied))
        checks.append(probe(key, *option_witness, not option))
        return checks

    return Family(key, strategy, complexity, name, parameter, initial, edited, description,
                  option_description, edit_description, design, rules, failure)


def member(key, name, program, size, *, at=(0, 0, 0), rotation=(0, 0, 0), witnesses=()):
    return {"id": key, "name": name, "program": program, "size": size,
            "at": list(at), "rotation": list(rotation), "witnesses": witnesses}


def assembly(key, strategy, complexity, name, parameter, initial, edited, description,
             option_description, edit_description, pieces, accessory, relations,
             *, prelude="", failure="bad_placement"):
    """Build separate components from authored modules and an optional accessory."""
    declarations = prelude + "\n".join(f"module make_{p['id']}() {{\n{p['program']}\n}}\n"
                                      for p in [*pieces, accessory])

    def design(value, option):
        selected = [*pieces, accessory] if option else pieces
        components = [part(p["id"], p["name"], module=f"make_{p['id']}",
                           translation=p["at"], rotation=p["rotation"]) for p in selected]
        manifest = parametric(name, parameter, value, initial, edited, declarations, components, option,
                              f"Include {accessory['name'].lower()}")
        # Membership lives in the complete manifest. A scalar switch cannot add or remove a component.
        manifest["parameters"].pop()
        return manifest

    def rules(value, option):
        selected = [*pieces, accessory] if option else pieces
        checks = []
        for p in selected:
            size = p["size"](value) if callable(p["size"]) else p["size"]
            checks.extend([dim(p["id"], *size),
                           {"kind": "placement", "id": p["id"], "translation": p["at"], "rotation": p["rotation"]}])
            for start, end, expected in p["witnesses"]:
                checks.append(probe(p["id"], start, end, expected))
        checks.extend(rule for rule in relations if option or accessory["id"] not in (rule["id"], rule.get("other")))
        return checks

    return Family(key, strategy, complexity, name, parameter, initial, edited, description,
                  option_description, edit_description, design, rules, failure, accessory["name"])
