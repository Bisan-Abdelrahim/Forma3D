"""Build, validate, deduplicate and split the authored pilot."""

import argparse
from collections import Counter
from copy import deepcopy
from hashlib import sha256
from itertools import combinations
from pathlib import Path
import re
import subprocess

from backend.generative_cad.runner import ScadError, discover_executable
from .contract import chat, json_text, normalize, strict_json
from .pilot import CASES
from .verification import RenderCache, verify


SPLITS = ("train", "validation", "test")
DEFAULT_OUTPUT = Path(__file__).parent / "data"


def write_jsonl(path, records):
    with path.open("w", encoding="utf-8", newline="\n") as stream:
        for row in records:
            stream.write(json_text(row) + "\n")


def read_jsonl(path):
    with Path(path).open(encoding="utf-8") as stream:
        for index, line in enumerate(stream, 1):
            try:
                yield strict_json(line)
            except ValueError as error:
                raise ValueError(f"{path}:{index}: {error}") from error


def stable_measurements(value):
    # STL face order can change summation by a few ULPs. Keep serialized
    # measurements stable without changing the full-precision pass/fail checks.
    if isinstance(value, float):
        return round(value, 8)
    if isinstance(value, dict):
        return {key: stable_measurements(item) for key, item in value.items()}
    if isinstance(value, list):
        return [stable_measurements(item) for item in value]
    return value


def split_for(family, seed):
    bucket = int(sha256(f"{seed}:{family}".encode()).hexdigest()[:8], 16) % 100
    return "train" if bucket < 70 else "validation" if bucket < 85 else "test"


def source_signature(design):
    # Geometry-source similarity catches copied programs with renamed
    # parameter IDs or resized numeric literals. Family remains the primary split.
    sources = [design["source"]] + [part.get("source", "") for part in design["components"]]
    text = re.sub(r'//[^\n]*|/\*[\s\S]*?\*/', ' ', '\n'.join(sources))
    tokens = re.findall(r'\$?[A-Za-z_]\w*|\d+(?:\.\d+)?|[^\s]', text)
    normalized = ["PARAM" if item.startswith("$forma_") else "NUM" if item[0].isdigit() else item for item in tokens]
    return tuple(normalized)


def leakage_audit(cases, threshold=0.90):
    signatures = [(case, variant, source_signature(case[variant])) for case in cases
                  for variant in ("before", "after")]
    findings = []
    for (first, first_variant, a), (second, second_variant, b) in combinations(signatures, 2):
        if first["family"] == second["family"]:
            continue
        shingles_a = set(zip(a, a[1:], a[2:], a[3:], a[4:]))
        shingles_b = set(zip(b, b[1:], b[2:], b[3:], b[4:]))
        union = shingles_a | shingles_b
        score = len(shingles_a & shingles_b) / len(union) if union else 1.0
        if a == b or score >= threshold:
            findings.append({
                "families": [first["family"], second["family"]], "exact_structure": a == b,
                "variants": [first_variant, second_variant],
                "similarity": round(score, 4), "cross_split": first["split"] != second["split"],
            })
    return findings


def validate_partitions(cases):
    for key in ("family", "strategy"):
        assignments = {}
        for case in cases:
            previous = assignments.setdefault(case[key], case["split"])
            if previous != case["split"]:
                raise ValueError(f"{key} {case[key]} leaks across splits")
    findings = leakage_audit(cases)
    if any(item["cross_split"] for item in findings):
        raise ValueError(f"Near-duplicate source crosses split: {findings}")
    return findings


def cases_for_build(seed):
    cases = deepcopy(CASES)
    for case in cases:
        case.setdefault("split", split_for(case["family"], seed))
    return cases


def broken_version(design, variant):
    broken = deepcopy(design)
    component = broken["components"][0]
    fault = (
        "difference(){ cube([5,5,5]); cube([6,6,6]); }",
        "cube(2); translate([10,0,0]) cube(2);",
        "cube([5, 4, ;",
    )[variant]
    component.pop("module", None)
    component["source"] = fault
    return broken


def measure_sample(render, case, task, target, assertions, previous=None, feedback=None):
    family = case["family"]
    revision = 2 if task == "modify" else 1
    manifest = normalize(target, family, revision)
    outcome = render.render(manifest)
    prior = None
    if task == "modify":
        prior = {part["id"]: part for part in render.render(normalize(previous, family))["components"]}
    checks = verify(outcome, assertions, prior)
    if not all(check["passed"] for check in checks):
        failures = [check for check in checks if not check["passed"]]
        raise ValueError(f"Engineering assertions failed: {json_text(failures)}")
    instruction = case["instructions"][task == "modify"]
    language = "ar" if re.search(r"[\u0600-\u06ff]", instruction) else "en"
    messages = chat(task, instruction, previous=previous, feedback=feedback, target=target,
                    component_ids=[part["id"] for part in target["components"]] if task == "generate" else None)
    return {
        "sample_id": f"{family}.{task}", "family": family, "strategy": case["strategy"],
        "category": case["category"], "language": language, "task": task, "split": case["split"],
        "provenance": case["provenance"], "requirements": {"assertions": assertions, "manual_review": case["manual_review"]},
        "validation": {
            "json_valid": True, "manifest_valid": True, "openscad_syntax_valid": True,
            "rendered": True, "geometry_valid": True,
            "component_count": len(outcome["components"]), "checks": stable_measurements(checks),
            "components": [{"id": component["id"], "geometry": stable_measurements(component["mesh"]["geometry"]),
                            "mesh_checks": component["mesh"]["mesh_validation"]["checks"]}
                           for component in outcome["components"]],
        },
        "messages": messages,
    }


def build(output, seed=309):
    executable = discover_executable()
    version = subprocess.run([str(executable), "--version"], capture_output=True, check=True,
                             timeout=10, encoding="utf-8", errors="replace")
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    cases = cases_for_build(seed)
    duplicates = validate_partitions(cases)
    records = {split: [] for split in SPLITS}
    rejected = []
    unique = set()
    render = RenderCache()
    for index, case in enumerate(cases):
        before, after = case["before"], case["after"]
        for task in ("generate", "modify", "repair"):
            identity = f"{case['family']}.{task}"
            try:
                feedback = None
                previous = before if task == "modify" else None
                if task == "repair":
                    previous = broken_version(before, index % 3)
                    try:
                        render.render(normalize(previous, case["family"]))
                    except ScadError as error:
                        if error.code not in {"render_failed", "invalid_mesh", "empty_geometry"}:
                            raise
                        feedback = {"code": error.code, "error": str(error).replace("input.scad", "component source"),
                                    "component_id": (error.execution or {}).get("component_id")}
                    else:
                        raise ValueError("The negative fixture unexpectedly rendered.")
                target = after if task == "modify" else before
                assertions = case["modified_checks"] if task == "modify" else case["checks"]
                record = measure_sample(render, case, task, target, assertions, previous, feedback)
                fingerprint = json_text(record["messages"])
                if fingerprint in unique:
                    raise ValueError("Duplicate chat sample.")
                unique.add(fingerprint)
                records[case["split"]].append(record)
            except (ScadError, ValueError) as error:
                rejected.append({"sample_id": identity, "code": getattr(error, "code", "quality_check"),
                                 "reason": str(error)})
    for split, rows in records.items():
        write_jsonl(output / f"{split}.jsonl", rows)
    write_jsonl(output / "rejected.jsonl", rejected)
    all_rows = [row for rows in records.values() for row in rows]
    counts = {key: dict(Counter(row[key] for row in all_rows)) for key in ("task", "language", "category")}
    report = {
        "schema_version": 1, "seed": seed, "attempted": len(cases) * 3,
        "openscad": (version.stdout + version.stderr).strip(),
        "accepted": len(all_rows), "rejected": len(rejected),
        "splits": {split: len(rows) for split, rows in records.items()},
        "families": {split: sorted({row["family"] for row in rows}) for split, rows in records.items()},
        "coverage": counts,
        "parameter_types": dict(Counter(parameter["type"] for row in all_rows
                                        for parameter in strict_json(row["messages"][-1]["content"])["parameters"])),
        "multi_component": sum(row["validation"]["component_count"] > 1 for row in all_rows),
        "automatic_assertions": sum(len(row["validation"]["checks"]) for row in all_rows),
        "manual_review_samples": sum(bool(row["requirements"]["manual_review"]) for row in all_rows),
        "near_duplicates": duplicates,
    }
    (output / "report.json").write_text(json_text(report) + "\n", encoding="utf-8")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--seed", type=int, default=309)
    args = parser.parse_args()
    report = build(args.output, args.seed)
    print(json_text(report))
    return int(report["rejected"] > 0)


if __name__ == "__main__":
    raise SystemExit(main())
